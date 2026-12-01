/*!
 * SKIPPER core-fix checks (live app).
 *
 * Covers the behaviours changed in this revision:
 *   1. Guided pre-login onboarding: language, permissions, study goals.
 *   2. Statistics legibility: the gauge metric and labels are opaque and
 *      keep at least 4.5:1 contrast in light and dark themes.
 *   3. Video previews: /api/thumb returns real oEmbed metadata.
 *
 * Usage: BASE=https://host node tests/core-fixes.js   (exits 1 on failure)
 */
const { chromium } = require("/opt/appjet/browser/node_modules/playwright");

const BASE = (process.env.BASE || "https://ixhgqdef2a.dev.onappjet.com").replace(/\/+$/, "");

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "   [" + detail + "]" : ""));
}

/* Runs inside the page: contrast of a selector against its real background. */
function measure(sel) {
  const parse = (c) => {
    const m = String(c).match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(",").map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const el = document.querySelector(sel);
  if (!el) return null;
  let n = el, bg = null;
  while (n && n !== document.documentElement) {
    const c = parse(getComputedStyle(n).backgroundColor);
    if (c && c.a > 0.5) { bg = c; break; }
    n = n.parentElement;
  }
  if (!bg) bg = { r: 248, g: 250, b: 252 };
  const s = getComputedStyle(el);
  const fg = parse(s.color);
  const fill = parse(s.webkitTextFillColor || s.color);
  const L1 = lum(fg), L2 = lum(bg);
  return {
    text: (el.textContent || "").trim().slice(0, 24),
    ratio: Math.round(((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)) * 100) / 100,
    fillAlpha: fill ? fill.a : 1
  };
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 160)));

  try {
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof window.obStep === "function", null, { timeout: 30000 });
    await page.waitForTimeout(1200);

    /* ---------- 1. onboarding: language + permissions ---------- */
    await page.evaluate(() => window.obStep(6));
    await page.waitForTimeout(400);

    const lang = await page.evaluate(() => ({
      chips: document.querySelectorAll("#ob [data-sklang]").length,
      perms: document.querySelectorAll("#ob [data-skperm]").length,
      heading: ((document.querySelector("#ob .obh") || {}).textContent || "").trim()
    }));
    check("Onboarding asks for a language", lang.chips >= 3, "chips=" + lang.chips + " heading=" + lang.heading);
    check("Onboarding offers optional permissions", lang.perms >= 2, "toggles=" + lang.perms);

    await page.click('#ob [data-sklang="es"]');
    await page.waitForTimeout(300);
    const langStored = await page.evaluate(() => {
      const out = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = localStorage.getItem(k) || "";
        if (/onboard/i.test(k) || v.indexOf('"es"') >= 0) out.push(k + "=" + v.slice(0, 120));
      }
      return out.join(" | ");
    });
    check("Chosen language is persisted", /"lang":"es"/.test(langStored) || /"es"/.test(langStored), langStored.slice(0, 90));

    /* ---------- 2. onboarding: study goals ---------- */
    await page.evaluate(() => window.obStep(7));
    await page.waitForTimeout(400);
    const goalCount = await page.evaluate(() => document.querySelectorAll("#ob [data-skgoal]").length);
    check("Onboarding asks for study goals", goalCount >= 4, "goals=" + goalCount);

    const goalId = await page.evaluate(() => {
      const g = document.querySelector("#ob [data-skgoal]");
      return g ? g.getAttribute("data-skgoal") : "";
    });
    if (goalId) {
      await page.click('#ob [data-skgoal="' + goalId + '"]');
      await page.waitForTimeout(250);
    }
    const goalStored = await page.evaluate((id) => {
      for (let i = 0; i < localStorage.length; i++) {
        const v = localStorage.getItem(localStorage.key(i)) || "";
        if (v.indexOf(id) >= 0) return true;
      }
      return false;
    }, goalId || "none");
    check("Chosen study goal is persisted", !!goalId && goalStored, "goal=" + goalId);

    await page.click('#ob [data-skob="finish"]');
    await page.waitForTimeout(600);
    const finished = await page.evaluate(() => {
      const ob = document.getElementById("ob");
      return !ob || !ob.classList.contains("on");
    });
    check("Onboarding can be completed", finished, finished ? "overlay closed" : "overlay still open");

    /* ---------- 3. statistics legibility ---------- */
    await page.evaluate(() => { if (window.go) window.go("Stats"); });
    await page.waitForTimeout(900);

    for (const theme of ["light", "dark"]) {
      if (theme === "dark") {
        await page.evaluate(() => {
          document.documentElement.setAttribute("data-theme", "dark");
          if (window.go) window.go("Stats");
        });
        await page.waitForTimeout(700);
      }
      const metric = await page.evaluate(measure, ".v8gcent b");
      const label = await page.evaluate(measure, ".v8gcent span");
      check(
        theme + ": progress metric is legible",
        !!metric && metric.fillAlpha >= 0.9 && metric.ratio >= 4.5,
        metric ? metric.text + " ratio=" + metric.ratio + " alpha=" + metric.fillAlpha : "missing"
      );
      check(
        theme + ": progress label is legible",
        !!label && label.fillAlpha >= 0.9 && label.ratio >= 4.5,
        label ? label.text + " ratio=" + label.ratio + " alpha=" + label.fillAlpha : "missing"
      );
    }

    /* ---------- 4. video preview metadata ---------- */
    const thumb = await page.evaluate(async (base) => {
      const r = await fetch(base + "/api/thumb?url=" + encodeURIComponent("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
      return { status: r.status, body: await r.json() };
    }, BASE);
    check(
      "Video link returns a real preview thumbnail",
      thumb.status === 200 && thumb.body.ok === true && thumb.body.provider === "youtube" && !!thumb.body.thumb,
      "provider=" + thumb.body.provider + " thumb=" + String(thumb.body.thumb).slice(0, 46)
    );

    check("No uncaught JavaScript errors", errors.length === 0, errors.join(" / ").slice(0, 160));
  } catch (e) {
    check("Check run completed", false, String(e.message).slice(0, 200));
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log("\n" + (results.length - failed.length) + "/" + results.length + " core-fix checks passed");
  process.exit(failed.length ? 1 : 0);
})();
