/*!
 * SKIPPER live production checks.
 *
 * Verifies the deployed app (not a local server) does real work:
 *   1. The page is served with the SKIPPER app shell.
 *   2. The server advertises a real AI provider from Settings.
 *   3. POST /api/ai/chat reaches the provider and returns a real answer.
 *   4. Sync store survives a POST -> GET round trip.
 *   5. Video link previews resolve through oEmbed.
 *   6. Audio transcription answers honestly when no key is configured.
 *   7. A learner can upload a document, keep it after reload, and the
 *      page raises no uncaught errors.
 *
 * Usage: node tests/live.js                          (defaults to the live URL)
 *        BASE=https://host node tests/live.js        (exits 1 on failure)
 */
const path = require("path");
const { chromium } = require("/opt/appjet/browser/node_modules/playwright");

const BASE = (process.env.BASE || "https://ixhgqdef2a.dev.onappjet.com").replace(/\/+$/, "");
const CHROME = process.env.CHROME_PATH || "/opt/appjet/browser-binaries/chromium-1234/chrome-linux64/chrome";

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail });
  console.log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "   [" + detail + "]" : ""));
}

async function postJson(route, body) {
  const r = await fetch(BASE + route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {})
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  return { status: r.status, data: data, text: text };
}

/* Splash, first-run tour, language sheet and onboarding are dismissible layers.
   The existing suite clears them the same way before interacting. */
async function dismissOverlays(page) {
  await page.evaluate(function () {
    var s = document.getElementById("splash");
    if (s) s.click();
    var nodes = document.querySelectorAll("#tour.on,#lang.on,#sheet.on");
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].className = nodes[i].className.replace(/\s*on/, "");
    }
  });
  await page.waitForTimeout(400);
}

/* Clears only the first-run tour and language picker. The upload sheet must stay
   open while the learner fills it in. */
async function dismissTour(page) {
  await page.evaluate(function () {
    var nodes = document.querySelectorAll("#tour.on,#lang.on");
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].className = nodes[i].className.replace(/\s*on/, "");
    }
  });
  await page.waitForTimeout(250);
}

(async function () {
  /* ---------- HTTP surface ---------- */
  const page1 = await fetch(BASE + "/");
  const html = await page1.text();
  check("app shell is served over HTTPS", page1.status === 200 && /SKIPPER/i.test(html), "status=" + page1.status + " bytes=" + html.length);

  const st = await fetch(BASE + "/api/ai/status");
  const stData = await st.json().catch(() => null);
  const providers = (stData && stData.providers) || [];
  check(
    "server advertises the configured AI provider",
    st.status === 200 && providers.some(function (p) { return p.id === "openrouter"; }),
    "providers=" + providers.map(function (p) { return p.id; }).join(",")
  );
  check(
    "AI default model is a real slug",
    !!(stData && stData.default && stData.default.provider === "openrouter" && /:free$|\//.test(stData.default.model || "")),
    stData && stData.default ? stData.default.provider + " / " + stData.default.model : "no default"
  );

  /* ---------- real AI answer ---------- */
  const ai = await postJson("/api/ai/chat", {
    provider: "openrouter",
    prompt: "In one sentence, explain why leaves look green.",
    max: 160
  });
  const answer = (ai.data && ai.data.text) || "";
  check("AI request returns HTTP 200", ai.status === 200, "status=" + ai.status + (ai.data && ai.data.error ? " err=" + String(ai.data.error).slice(0, 120) : ""));
  check("AI answer is real model output", answer.trim().length > 15 && /chlorophyll|green|pigment|light/i.test(answer), answer.slice(0, 110));
  check("AI answer is attributed to the provider", ai.data && ai.data.provider === "openrouter" && !!ai.data.model, ai.data ? ai.data.provider + " / " + ai.data.model : "none");

  /* ---------- sync store ---------- */
  const handle = "livetest" + Date.now().toString(36);
  const payload = { notes: [{ id: "n1", t: "live sync" }], cards: [{ q: "Q", a: "A" }], at: 1 };
  const sp = await postJson("/api/sync/" + handle, payload);
  check("sync POST stores the payload", sp.status === 200 && sp.data && sp.data.ok === true, "status=" + sp.status);
  const sg = await fetch(BASE + "/api/sync/" + handle);
  const sgData = await sg.json().catch(() => null);
  check("sync GET returns what was stored", sg.status === 200 && sgData && sgData.notes && sgData.notes[0] && sgData.notes[0].t === "live sync", JSON.stringify(sgData).slice(0, 100));

  /* ---------- video preview + transcription contract ---------- */
  const thumb = await fetch(BASE + "/api/thumb?url=" + encodeURIComponent("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
  const thumbData = await thumb.json().catch(() => null);
  check(
    "video link resolves a real thumbnail",
    thumb.status === 200 && thumbData && thumbData.ok === true && thumbData.provider === "youtube" && /^https:\/\//.test(thumbData.thumb || ""),
    thumbData ? thumbData.provider + " " + String(thumbData.thumb).slice(0, 60) : "no data"
  );

  const tr = await postJson("/api/video/transcribe", {});
  const trData = tr.data || {};
  check(
    "transcription reports its configuration honestly",
    tr.status === 400 || tr.status === 503,
    "status=" + tr.status + " code=" + (trData.code || "-") + " msg=" + String(trData.error || "").slice(0, 80)
  );

  /* ---------- browser: upload persists across reload ---------- */
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", function (e) { errors.push(String(e && e.message)); });

  await page.addInitScript(function () {
    try {
      /* ls() JSON-parses every value, so the seeds must be JSON-encoded or the
         app cannot read them back and re-opens the tour. */
      localStorage.setItem("ob", JSON.stringify({ v: 1, at: Date.now() }));
      localStorage.setItem("lang", JSON.stringify("en"));
      localStorage.setItem("tour", JSON.stringify("done"));
    } catch (e) {}
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(function () { return typeof window.render === "function"; }, null, { timeout: 20000 });
  await dismissOverlays(page);
  await page.waitForTimeout(900);

  await page.evaluate(function () {
    window.st.tab = "Library";
    window.st.peek = "Library";
    window.render();
  });
  await page.waitForTimeout(700);

  const add = page.locator('[data-c="libadd"]').first();
  check("live Library exposes the upload control", (await add.count()) > 0);

  let chooser = null;
  try {
    const pair = await Promise.all([
      page.waitForEvent("filechooser", { timeout: 8000 }),
      add.click()
    ]);
    chooser = pair[0];
  } catch (e) {
    chooser = null;
  }
  check("live upload opens the device file picker", !!chooser);

  const docName = "live-photosynthesis.txt";
  if (chooser) {
    await chooser.setFiles({
      name: docName,
      mimeType: "text/plain",
      buffer: Buffer.from(
        "Photosynthesis converts light energy into chemical energy stored as glucose. Chlorophyll in the chloroplast absorbs light, and oxygen is released when water is split."
      )
    });
  }
  await page.waitForTimeout(600);
  if (await page.locator("#dsub").count()) {
    await dismissTour(page);
    await page.locator("#dsub").fill("Biology");
    await page.locator('[data-c="dsave"]').first().click();
  }
  await page.waitForTimeout(1000);

  const savedOnDevice = await page.evaluate(function () {
    var found = 0;
    for (var i = 0; i < localStorage.length; i++) {
      var v = localStorage.getItem(localStorage.key(i)) || "";
      if (v.indexOf("live-photosynthesis") >= 0) found++;
    }
    return found;
  });
  check("live upload is stored in the library", savedOnDevice > 0, "keys=" + savedOnDevice);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(function () { return typeof window.render === "function"; }, null, { timeout: 20000 });
  await dismissOverlays(page);
  await page.waitForTimeout(900);
  await page.evaluate(function () {
    window.st.tab = "Library";
    window.st.peek = "Library";
    window.render();
  });
  await page.waitForTimeout(800);
  const stillThere = await page.evaluate(function () {
    return (document.body.innerText || "").indexOf("live-photosynthesis") >= 0;
  });
  check("live upload survives a page reload", stillThere);
  check("live page raised no uncaught errors", errors.length === 0, errors.slice(0, 2).join(" | "));

  await browser.close();

  const passed = results.filter(function (r) { return r.ok; }).length;
  console.log("\n" + passed + "/" + results.length + " live checks passed");
  if (passed !== results.length) process.exit(1);
})().catch(function (e) {
  console.error("FATAL " + (e && e.message));
  process.exit(1);
});
