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

    /* ---------- 1 + 2. onboarding, driven the way a user does it ---------- */
    // the app shows a splash, then opens #ob; wait until it is really on screen
    await page.waitForFunction(() => {
      const o = document.getElementById("ob");
      const s = document.getElementById("splash");
      const splashGone = !s || s.offsetParent === null || getComputedStyle(s).display === "none";
      return splashGone && !!o && o.getBoundingClientRect().width > 0;
    }, null, { timeout: 25000 });

    // walk the app's own steps (consent first) until the language step appears
    let walked = 0;
    for (let i = 0; i < 8; i++) {
      const chips = await page.evaluate(() => document.querySelectorAll("#ob [data-sklang]").length);
      if (chips >= 3) break;
      await page.evaluate(() => {
        const o = document.getElementById("ob");
        const pick = o.querySelector('.obcheck:not(.on), .rolecard:not(.on), .obopt:not(.on)');
        if (pick) pick.click();
      });
      await page.waitForTimeout(350);
      await page.evaluate(() => {
        const cta = document.querySelector("#ob .obcta:not(.off)");
        if (cta) cta.click();
      });
      await page.waitForTimeout(450);
      walked++;
    }

    const lang = await page.evaluate(() => {
      const o = document.getElementById("ob");
      const chips = Array.from(o.querySelectorAll("[data-sklang]"));
      const first = chips[0];
      const code = first ? first.getAttribute("data-sklang") : "";
      const r = first ? first.getBoundingClientRect() : null;
      const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      const hittable = !!(hit && hit.closest("[data-sklang]"));
      if (first) first.click();
      const rec = localStorage.getItem("sk.core.onboard") || "";
      return {
        chips: chips.length,
        codes: chips.map((c) => c.getAttribute("data-sklang")).join(","),
        code: code,
        perms: o.querySelectorAll("[data-skperm]").length,
        heading: ((o.querySelector(".obh") || {}).textContent || "").trim(),
        visible: !!r && r.width > 0 && r.height > 0 && o.getBoundingClientRect().width > 0,
        rect: r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join("x") : "",
        hittable: hittable,
        stored: !!code && rec.indexOf('"lang":"' + code + '"') >= 0,
        rec: rec.slice(0, 100)
      };
    });

    await page.evaluate(() => {
      const n = document.querySelector('#ob [data-skob="next"]');
      if (n) n.click();
    });
    await page.waitForTimeout(450);

    const goals = await page.evaluate(() => {
      const o = document.getElementById("ob");
      const gs = Array.from(o.querySelectorAll("[data-skgoal]"));
      const id = gs[0] ? gs[0].getAttribute("data-skgoal") : "";
      if (gs[0]) gs[0].click();
      const rec = localStorage.getItem("sk.core.onboard") || "";
      return {
        count: gs.length,
        id: id,
        heading: ((o.querySelector(".obh") || {}).textContent || "").trim(),
        stored: !!id && rec.indexOf('"' + id + '"') >= 0
      };
    });

    await page.evaluate(() => {
      const f = document.querySelector('#ob [data-skob="finish"]');
      if (f) f.click();
    });
    await page.waitForTimeout(800);

    const closed = await page.evaluate(() => {
      const o = document.getElementById("ob");
      if (!o) return true;
      const cs = getComputedStyle(o);
      return o.getBoundingClientRect().width === 0 || cs.display === "none" || cs.visibility === "hidden";
    });

    check("Onboarding reaches the language step", lang.chips >= 3, "steps walked=" + walked + " heading=" + lang.heading + " codes=" + lang.codes);
    check("Language step is visible and clickable", lang.visible && lang.hittable, "visible=" + lang.visible + " hitTest=" + lang.hittable + " rect=" + lang.rect);
    check("Onboarding offers optional permissions", lang.perms >= 2, "toggles=" + lang.perms);
    check("Chosen language is persisted", lang.stored === true, "lang=" + lang.code + " stored=" + lang.stored + " rec=" + lang.rec);
    check("Onboarding asks for study goals", goals.count >= 4, "goals=" + goals.count + " heading=" + goals.heading);
    check("Chosen study goal is persisted", goals.stored === true, "goal=" + goals.id);
    check("Onboarding completes and closes", closed === true, "closed=" + closed);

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
