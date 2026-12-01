/*!
 * SKIPPER visual explainer checks (live app).
 *
 * Regression for "animated explanations not working at all":
 *   1. A fresh learner can reach the Visual explainer from Study AI.
 *   2. The screen lists the built-in lessons.
 *   3. Choosing a lesson draws a real SVG stage and captions it.
 *   4. Next / stage dots move the lesson forward.
 *   5. Play advances on its own.
 *   6. The sounds module the app imports is present (no 404).
 *   7. The bottom navigation stays visible on the Visual screen.
 *   8. No horizontal overflow on a 390px Android-sized viewport.
 *
 * Usage: node tests/visual.js            (starts its own server on :3179)
 *        BASE=https://host node tests/visual.js   (exits 1 on failure)
 */
const { chromium } = require("/opt/appjet/browser/node_modules/playwright");
const { spawn } = require("child_process");
const path = require("path");

const CHROME = "/opt/appjet/browser-binaries/chromium-1234/chrome-linux64/chrome";
const LOCAL = "http://127.0.0.1:3179";
const BASE = (process.env.BASE || LOCAL).replace(/\/+$/, "");

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "   [" + detail + "]" : ""));
}

function startServer() {
  if (process.env.BASE) return null;
  const p = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: Object.assign({}, process.env, { PORT: "3179" }),
    stdio: "ignore"
  });
  return p;
}

async function ready() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE + "/");
      if (r.ok) return true;
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

(async () => {
  const server = startServer();
  const up = await ready();
  check("app is serving", up, BASE);
  if (!up) {
    if (server) server.kill();
    process.exit(1);
  }

  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const missing = [];
  const pageErrors = [];
  page.on("response", (r) => {
    if (r.status() === 404) missing.push(r.url().replace(BASE, ""));
  });
  page.on("pageerror", (e) => pageErrors.push(e.message));

  /* The explainer is a post-onboarding screen; the onboarding flow itself is
     covered by tests/core-fixes.js. Seed the completed-onboarding flag the app
     reads (obNeeded() => !ls("ob")) before boot so the fixed #ob / #lang
     overlays cannot intercept taps on the Study AI screen. */
  await page.addInitScript(() => {
    try {
      localStorage.setItem("ob", JSON.stringify({ v: 1, at: Date.now() }));
      localStorage.setItem("lang", "en");
    } catch (e) {}
  });

  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => typeof window.render === "function", null, { timeout: 15000 });
  await page.waitForTimeout(600);
  /* The intro splash is a full-screen layer at z-index 9999 that is dismissed
     by tapping it (cursor:pointer). Left up, it intercepts every tap beneath. */
  await page.evaluate(() => {
    const s = document.getElementById("splash");
    if (s) s.click();
  });
  await page
    .waitForFunction(
      () => {
        const s = document.getElementById("splash");
        return !s || s.classList.contains("out");
      },
      null,
      { timeout: 8000 }
    )
    .catch(() => {});
  const overlays = await page.evaluate(() => ({
    ob: !!document.getElementById("ob"),
    langOn: !!document.querySelector("#lang.on"),
    splash: (function () {
      const s = document.getElementById("splash");
      return !!s && !s.classList.contains("out");
    })()
  }));
  check("onboarding overlay is not blocking Study AI", !overlays.ob && !overlays.langOn, JSON.stringify(overlays));
  check("intro splash is dismissed before testing", !overlays.splash);

  /* 1. A learner on Study AI has a real, visible control for the explainer. */
  const entry = await page.evaluate(() => {
    st.tab = "Study AI";
    st.peek = "Study AI";
    render();
    const el = document.querySelector('[data-aectl="open"], [data-aectl="doc"]');
    if (!el) return { found: false };
    const r = el.getBoundingClientRect();
    return {
      found: true,
      label: (el.textContent || "").trim(),
      visible: r.width > 0 && r.height > 0,
      onscreen: r.left >= 0 && r.right <= window.innerWidth + 1,
      top: r.top,
      hit: (function () {
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!top && (top === el || el.contains(top));
      })()
    };
  });
  check("Study AI shows a Visual explainer control", entry.found && entry.visible, entry.label);
  check("the Visual control is fully on screen at 390px", !!entry.onscreen);
  check("the Visual control is tappable (not covered)", !!entry.hit, "top=" + Math.round(entry.top || 0));

  /* 2. Tapping it opens the explainer with the built-in lessons. */
  await page.evaluate(() => {
    st.tab = "Study AI";
    render();
    document.querySelector('[data-aectl="open"], [data-aectl="doc"]').click();
  });
  await page.waitForTimeout(450);
  const screen = await page.evaluate(() => ({
    tab: st.tab,
    heading: (document.querySelector(".vhead h1") || {}).textContent || "",
    cards: document.querySelectorAll(".vcard").length,
    chips: document.querySelectorAll(".vchip").length
  }));
  check("Visual explainer opens from Study AI", screen.tab === "Visual", screen.heading);
  check("built-in lessons are listed", screen.cards >= 8, screen.cards + " cards, " + screen.chips + " chips");

  /* 3. Choosing a lesson draws an animated stage. */
  await page.evaluate(() => document.querySelector(".vcard").click());
  await page.waitForTimeout(700);
  const stage1 = await page.evaluate(() => {
    const svg = document.querySelector("#aebody svg");
    const shapes = svg ? svg.querySelectorAll("text,path,rect,circle,line").length : 0;
    const cap = (document.getElementById("aecap") || {}).textContent || "";
    const animated = svg
      ? Array.prototype.some.call(svg.querySelectorAll("*"), (n) => {
          const a = getComputedStyle(n).animationName;
          return a && a !== "none";
        })
      : false;
    return { player: !!document.getElementById("aeplayer"), shapes, cap, animated, dots: document.querySelectorAll(".aedotbtn").length };
  });
  check("lesson player renders a drawing", stage1.player && stage1.shapes > 3, stage1.shapes + " shapes");
  check("stage is captioned", stage1.cap.length > 8, stage1.cap.slice(0, 42));
  check("stage elements are animated", stage1.animated);
  check("stage dots match the lesson", stage1.dots >= 2, stage1.dots + " dots");

  /* 4. Next and the dots move the lesson forward. */
  const moved = await page.evaluate(async () => {
    const before = AE.i;
    document.querySelector('[data-aectl="next"]').click();
    await new Promise((r) => setTimeout(r, 350));
    const afterNext = AE.i;
    const capNext = (document.getElementById("aecap") || {}).textContent || "";
    document.querySelectorAll(".aedotbtn")[0].click();
    await new Promise((r) => setTimeout(r, 300));
    return { before, afterNext, back: AE.i, capNext, svg: document.querySelectorAll("#aebody svg").length };
  });
  check("Next moves to the following stage", moved.afterNext === moved.before + 1, moved.before + " -> " + moved.afterNext);
  check("the caption changes with the stage", moved.capNext.indexOf("2/") === 0, moved.capNext.slice(0, 42));
  check("stage dots jump back to the first stage", moved.back === 0);
  check("every stage redraws", moved.svg === 1);

  /* 5. Play advances without a tap. */
  const played = await page.evaluate(async () => {
    AE.i = 0;
    AE.speed = 2;
    AE.step = false;
    AE.play = true;
    aePaint();
    aeSchedule();
    const timerSet = AE.timer !== null;
    await new Promise((r) => setTimeout(r, 4200));
    const advanced = AE.i > 0;
    aeStop();
    return { timerSet, advanced, i: AE.i };
  });
  check("Play sets the stage timer", played.timerSet);
  check("Play advances on its own", played.advanced, "stage " + (played.i + 1));

  /* 6-8. Asset, navigation and mobile layout. */
  check("no missing scripts or assets", missing.length === 0, missing.join(", "));
  const nav = await page.evaluate(() => {
    const n = document.querySelector(".nav");
    if (!n) return { shown: false };
    const r = n.getBoundingClientRect();
    return { shown: getComputedStyle(n).display !== "none" && r.height > 20, h: Math.round(r.height) };
  });
  check("bottom navigation stays visible on the explainer", nav.shown, nav.h + "px");
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth
  }));
  check("no horizontal overflow at 390px", overflow.doc <= overflow.win + 2, overflow.doc + "/" + overflow.win);
  check("no page errors", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));

  await browser.close();
  if (server) server.kill();

  const failed = results.filter((r) => !r.ok);
  console.log("\n" + (results.length - failed.length) + "/" + results.length + " checks passed");
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.log("FATAL " + e.message);
  process.exit(1);
});
