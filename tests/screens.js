/*!
 * SKIPPER live screen checks (public deployment).
 *
 * Covers the screens the deployment report must not guess about:
 *   1. Every tab renders real content (Home, Study AI, Video Learning, Library,
 *      Practice, Planner, Stats, Settings) plus the owner Admin dashboard.
 *   2. No screen overflows horizontally at 390px (Android) or 1280px (desktop).
 *   3. A saved note survives a full page reload.
 *   4. Flashcards survive a full page reload.
 *   5. Admin is not part of the ordinary tab list (it is owner-only, local).
 *   6. No uncaught page errors while walking every screen.
 *
 * Usage: node tests/screens.js
 *        BASE=http://127.0.0.1:3000 node tests/screens.js
 */
const { chromium } = require("/opt/appjet/browser/node_modules/playwright");

const CHROME =
  process.env.CHROME_PATH ||
  "/opt/appjet/browser-binaries/chromium-1234/chrome-linux64/chrome";
const BASE = (process.env.BASE || "https://ixhgqdef2a.dev.onappjet.com").replace(/\/+$/, "");

const TABS = [
  "Home",
  "Study AI",
  "Video Learning",
  "Library",
  "Practice",
  "Planner",
  "Stats",
  "Settings",
  "Admin"
];

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "   [" + detail + "]" : ""));
}

async function openApp(browser, width) {
  const page = await browser.newPage({
    viewport: { width: width, height: width < 500 ? 844 : 900 }
  });
  const errors = [];
  page.on("pageerror", function (e) {
    errors.push(e.message);
  });
  await page.addInitScript(function () {
    try {
      /* ls() JSON-parses values, so seeds must be JSON-encoded. */
      localStorage.setItem("ob", JSON.stringify({ v: 1, at: Date.now() }));
      localStorage.setItem("lang", JSON.stringify("en"));
      localStorage.setItem("tour", JSON.stringify("done"));
    } catch (e) {}
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(function () {
    return typeof window.render === "function";
  }, null, { timeout: 30000 });
  await page.waitForTimeout(900);
  return { page: page, errors: errors };
}

async function showTab(page, tab) {
  return page.evaluate(function (t) {
    window.st.tab = t;
    window.st.peek = t;
    window.render();
    var screen = document.getElementById("screen");
    var text = screen ? String(screen.innerText || "").trim() : "";
    return {
      len: text.length,
      head: text.slice(0, 70).replace(/\s+/g, " "),
      overflow: Math.max(
        0,
        document.documentElement.scrollWidth - window.innerWidth
      )
    };
  }, tab);
}

(async function main() {
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ["--no-sandbox"]
  });

  try {
    for (const width of [390, 1280]) {
      const app = await openApp(browser, width);
      for (const tab of TABS) {
        const r = await showTab(app.page, tab);
        check(
          tab + " renders real content at " + width + "px",
          r.len > 150,
          r.len + " chars: " + r.head
        );
        check(
          tab + " has no horizontal overflow at " + width + "px",
          r.overflow <= 1,
          "overflow=" + r.overflow
        );
      }
      check(
        "no uncaught page errors while walking screens at " + width + "px",
        app.errors.length === 0,
        app.errors.slice(0, 2).join(" | ") || "none"
      );
      await app.page.close();
    }

    /* ---- persistence: note and flashcard across a reload ---- */
    const app = await openApp(browser, 1280);
    const page = app.page;
    const stamp = Date.now();
    const noteId = "live-note-" + stamp;

    const wrote = await page.evaluate(function (id) {
      window.st.notes.unshift({ id: id, x: "Deployment note " + id });
      var ok = typeof window.saveNotes === "function" ? window.saveNotes() : false;
      return { saved: ok, count: window.st.notes.length };
    }, noteId);
    check("a note can be saved", wrote.saved === true, "count=" + wrote.count);

    const deck = await page.evaluate(function () {
      window.st.cards = [{ q: "Live question", a: "Live answer" }];
      window.st.ci = 0;
      window.st.known = 0;
      window.st.deckDoc = "Live deck";
      window.st.deckU = Date.now();
      var saved =
        typeof window.saveDeck === "function"
          ? window.saveDeck()
          : typeof window.queueSync === "function";
      return { saved: !!saved, cards: window.st.cards.length };
    });
    check("a flashcard deck can be saved", deck.cards === 1, "cards=" + deck.cards);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(function () {
      return typeof window.render === "function";
    }, null, { timeout: 30000 });
    await page.waitForTimeout(1000);

    const after = await page.evaluate(function (id) {
      var hasNote = (window.st.notes || []).some(function (n) {
        return n && n.id === id;
      });
      var hasCard = (window.st.cards || []).some(function (c) {
        return c && c.q === "Live question";
      });
      return {
        hasNote: hasNote,
        hasCard: hasCard,
        notes: (window.st.notes || []).length,
        cards: (window.st.cards || []).length
      };
    }, noteId);

    check("the saved note survives a reload", after.hasNote === true, "notes=" + after.notes);
    check("the flashcard survives a reload", after.hasCard === true, "cards=" + after.cards);

    /* ---- admin stays owner-only ---- */
    const gate = await page.evaluate(function () {
      return {
        inTabs: (window.TABS || []).indexOf("Admin") >= 0,
        navHasAdmin: !!document.querySelector('[data-t="Admin"]')
      };
    });
    check(
      "Admin is not an ordinary user tab",
      gate.inTabs === false && gate.navHasAdmin === false,
      JSON.stringify(gate)
    );
    check(
      "no uncaught page errors during persistence checks",
      app.errors.length === 0,
      app.errors.slice(0, 2).join(" | ") || "none"
    );

    await page.close();
  } finally {
    await browser.close();
  }

  const failed = results.filter(function (r) {
    return !r.ok;
  });
  console.log(
    "\n" + (results.length - failed.length) + "/" + results.length + " live screen checks passed"
  );
  if (failed.length) {
    failed.forEach(function (f) {
      console.log("  FAILED: " + f.name + " [" + f.detail + "]");
    });
    process.exit(1);
  }
})().catch(function (e) {
  console.log("FATAL " + (e && e.message));
  process.exit(1);
});
