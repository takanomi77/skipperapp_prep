/* SKIPPER regression test — device -> library and notification centre.
 *
 * Reproduces the reported bugs first: before the fix the upload button opened
 * no file picker at all and the bell did nothing, so these assertions fail.
 *
 * Run with: npm test
 */
var http = require("http");
var fs = require("fs");
var path = require("path");

var playwright = require(process.env.PLAYWRIGHT_PATH || "/opt/appjet/browser/node_modules/playwright/index.js");
var chromium = playwright.chromium;

var ROOT = path.join(__dirname, "..");
var ENTRY = "SKIPPER_Academic_Fixed_Admin.html";
var CHROME = process.env.CHROME_PATH || "/opt/appjet/browser-binaries/chromium-1234/chrome-linux64/chrome";

var MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp"
};

function startServer() {
  return new Promise(function (resolve) {
    var srv = http.createServer(function (req, res) {
      var p = decodeURIComponent(String(req.url || "/").split("?")[0]);
      if (p === "/" || p === "") p = "/" + ENTRY;
      var file = path.join(ROOT, p.replace(/^\/+/, ""));
      if (file.indexOf(ROOT) !== 0) {
        res.statusCode = 403;
        res.end("forbidden");
        return;
      }
      fs.readFile(file, function (err, buf) {
        if (err) {
          res.statusCode = 404;
          res.end("not found");
          return;
        }
        res.setHeader("Content-Type", MIME[path.extname(file).toLowerCase()] || "application/octet-stream");
        res.end(buf);
      });
    });
    srv.listen(0, "0.0.0.0", function () {
      resolve({ srv: srv, port: srv.address().port });
    });
  });
}

var results = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok });
  console.log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "   [" + detail + "]" : ""));
}

function readUp(page) {
  return page.evaluate(function () {
    try { return JSON.parse(localStorage.getItem("up") || "[]"); } catch (e) { return []; }
  });
}

async function openLibrary(page) {
  var tab = page.locator('[data-l="tab"]', { hasText: "Library" }).first();
  if (await tab.count()) await tab.click();
  else await page.evaluate(function () { try { go("Library"); } catch (e) {} });
  await page.waitForTimeout(450);
}

(async function main() {
  var started = await startServer();
  var browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  var ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 });
  var page = await ctx.newPage();

  var pageErrors = [];
  page.on("pageerror", function (e) { pageErrors.push(String((e && e.message) || e)); });

  await page.addInitScript(function () {
    try {
      localStorage.setItem("lang", JSON.stringify("en"));
      localStorage.setItem("tour", JSON.stringify("done"));
      /* returning user: onboarding already completed */
      localStorage.setItem("ob", JSON.stringify({ v: 1, at: Date.now() }));
    } catch (e) {}
  });

  await page.goto("http://127.0.0.1:" + started.port + "/", { waitUntil: "load" });
  await page.waitForTimeout(900);
  await page.evaluate(function () {
    try { if (typeof obDone === "function") obDone(); } catch (e) {}
    try { if (typeof closeSheet === "function") closeSheet(); } catch (e) {}
    try {
      var nodes = document.querySelectorAll("#tour.on,#lang.on,#sheet.on");
      for (var i = 0; i < nodes.length; i++) nodes[i].className = nodes[i].className.replace(/\s*on/, "");
    } catch (e) {}
  });
  await page.waitForTimeout(500);
  check("Onboarding overlay does not block the workspace", await page.evaluate(function () {
    var el = document.getElementById("ob");
    return !el || el.className.indexOf("out") >= 0;
  }));

  /* ---------------- upload from device ---------------- */
  await openLibrary(page);

  var addBtn = page.locator('[data-c="libadd"]').first();
  check("Library exposes an add-file control", (await addBtn.count()) > 0);

  var chooser = null;
  try {
    var pair = await Promise.all([
      page.waitForEvent("filechooser", { timeout: 6000 }),
      addBtn.click()
    ]);
    chooser = pair[0];
  } catch (e) {
    chooser = null;
  }
  check("Upload button opens the device file picker", !!chooser);

  if (chooser) {
    await chooser.setFiles({
      name: "photosynthesis-notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Photosynthesis converts light energy into chemical energy stored as glucose. Chlorophyll in the chloroplast absorbs light.")
    });
  }
  await page.waitForTimeout(500);

  var subInput = page.locator("#dsub");
  check("Upload sheet asks which subject to save into", (await subInput.count()) > 0);

  if (await subInput.count()) {
    await subInput.fill("Biology");
    await page.locator('[data-c="dsave"]').first().click();
  }
  await page.waitForTimeout(800);

  var up = await readUp(page);
  check("File is written to the library index", up.length === 1, "count=" + up.length);
  check("Saved file keeps its name", !!(up[0] && up[0].t === "photosynthesis-notes.txt"));
  check("Saved file keeps its subject", !!(up[0] && up[0].c === "Biology"));
  check("Text content is stored for reader and AI", !!(up[0] && String(up[0].x || "").indexOf("Photosynthesis") >= 0));

  /* ---------------- refresh ---------------- */
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(900);
  await openLibrary(page);

  var afterReload = await readUp(page);
  check("Library survives a page refresh", afterReload.length === 1, "count=" + afterReload.length);
  check("Saved subject is visible in the Library", await page.locator("text=Biology").first().isVisible().catch(function () { return false; }));

  /* ---------------- open ---------------- */
  var subjectCard = page.locator("text=Biology").first();
  if (await subjectCard.count()) {
    await subjectCard.click();
    await page.waitForTimeout(450);
  }
  var rowVisible = await page.locator("text=photosynthesis-notes.txt").first().isVisible().catch(function () { return false; });
  check("Document is listed inside its subject", rowVisible);

  if (rowVisible) {
    await page.locator("text=photosynthesis-notes.txt").first().click();
    await page.waitForTimeout(500);
  }
  var opened = await page.evaluate(function () { try { return st && st.doc ? st.doc.t : ""; } catch (e) { return ""; } });
  check("Document opens in the reader", opened === "photosynthesis-notes.txt", opened);

  /* ---------------- rename ---------------- */
  await page.evaluate(function () { try { st.tab = "Library"; st.libSub = "Biology"; render(); } catch (e) {} });
  await page.waitForTimeout(450);

  var renameBtn = page.locator("[data-ur]").first();
  check("Rename control is available on a saved document", (await renameBtn.count()) > 0);

  if (await renameBtn.count()) {
    await renameBtn.click();
    await page.waitForTimeout(350);
    await page.locator("#rname").fill("Photosynthesis Chapter 4");
    await page.locator("[data-ursave]").first().click();
    await page.waitForTimeout(700);
  }
  var renamed = await readUp(page);
  check("Rename is written to storage", !!(renamed[0] && renamed[0].t === "Photosynthesis Chapter 4"), renamed[0] && renamed[0].t);

  /* ---------------- notifications ---------------- */
  await page.evaluate(function () { try { closeSheet(); st.tab = "Home"; render(); } catch (e) {} });
  await page.waitForTimeout(600);
  var bell = page.locator('[data-set="notifs"]').first();
  check("Notification bell exists", (await bell.count()) > 0);
  await bell.click();
  await page.waitForTimeout(600);

  var sheetState = await page.evaluate(function () {
    var s = document.getElementById("sheet");
    return { on: !!(s && s.className.indexOf("on") >= 0), text: s ? s.textContent : "" };
  });
  check("Bell opens the notification inbox", sheetState.on && sheetState.text.indexOf("Notifications") >= 0);
  check("Inbox shows the real library notification", sheetState.text.indexOf("Added to your library") >= 0);

  var unreadBefore = await page.evaluate(function () { try { return notifUnread(); } catch (e) { return -1; } });
  check("Unread notifications are counted", unreadBefore >= 1, String(unreadBefore));

  var markAll = page.locator("[data-nall]").first();
  if (await markAll.count()) {
    await markAll.click();
    await page.waitForTimeout(600);
  }
  var unreadAfter = await page.evaluate(function () { try { return notifUnread(); } catch (e) { return -1; } });
  check("Mark all as read clears the unread count", unreadAfter === 0, String(unreadAfter));

  var readPersisted = await page.evaluate(function () {
    try {
      var s = JSON.parse(localStorage.getItem("notifs") || "{}");
      var items = s.items || [];
      return items.length > 0 && items.every(function (i) { return i.read; });
    } catch (e) { return false; }
  });
  check("Read state is persisted", readPersisted === true);

  var archiveBtn = page.locator("[data-narch]").first();
  if (await archiveBtn.count()) {
    await archiveBtn.click();
    await page.waitForTimeout(600);
  }
  var archived = await page.evaluate(function () {
    try {
      var s = JSON.parse(localStorage.getItem("notifs") || "{}");
      return (s.items || []).filter(function (i) { return i.arch; }).length;
    } catch (e) { return 0; }
  });
  check("Archive removes a notification from the inbox", archived >= 1, String(archived));

  /* ---------------- notification preferences ---------------- */
  await page.evaluate(function () { try { openNotifs(); } catch (e) {} });
  await page.waitForTimeout(400);
  var prefsBtn = page.locator("[data-nprefs]").first();
  if (await prefsBtn.count()) {
    await prefsBtn.click();
    await page.waitForTimeout(400);
  }
  var studyToggle = page.locator('[data-ncat="study"]').first();
  if (await studyToggle.count()) {
    await studyToggle.click();
    await page.waitForTimeout(400);
  }
  var prefsSaved = await page.evaluate(function () {
    try {
      var p = JSON.parse(localStorage.getItem("notifprefs") || "{}");
      return !!(p.cats && p.cats.study === false);
    } catch (e) { return false; }
  });
  check("Notification preferences persist", prefsSaved === true);

  /* ---------------- delete ---------------- */
  await page.evaluate(function () { try { closeSheet(); st.tab = "Library"; st.libSub = "Biology"; render(); } catch (e) {} });
  await page.waitForTimeout(450);

  var delBtn = page.locator("[data-ud]").first();
  check("Delete control is available on a saved document", (await delBtn.count()) > 0);
  if (await delBtn.count()) {
    await delBtn.click();
    await page.waitForTimeout(700);
  }
  var afterDelete = await readUp(page);
  check("Delete removes the document", afterDelete.length === 0, "count=" + afterDelete.length);

  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(800);
  var afterDeleteReload = await readUp(page);
  check("Deletion survives a refresh", afterDeleteReload.length === 0, "count=" + afterDeleteReload.length);

  /* ---------------- smart reader toolbar (selected text) ---------------- */
  await page.evaluate(function () {
    try { if (typeof obDone === "function") obDone(); } catch (e) {}
    try { closeSheet(); } catch (e) {}
    try { st.tab = "Home"; render(); } catch (e) {}
  });
  await page.waitForTimeout(600);

  async function selectSomeText() {
    return page.evaluate(function () {
      var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
      var node;
      while ((node = walker.nextNode())) {
        var raw = String(node.nodeValue || "");
        var t = raw.replace(/\s+/g, " ").trim();
        if (t.length < 40) continue;
        var parent = node.parentNode;
        if (!parent || !parent.closest) continue;
        if (parent.closest("script,style,noscript,.skr-bar,.skr-sheet,input,textarea")) continue;
        var box = parent.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        var rg = document.createRange();
        rg.setStart(node, 0);
        rg.setEnd(node, Math.min(60, raw.length));
        var s = window.getSelection();
        s.removeAllRanges();
        s.addRange(rg);
        parent.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        return t.slice(0, 40);
      }
      return "";
    });
  }

  function installSelHelper() {
    window.__selAndAct = function (act) {
      var out = {
        loaded: !!window.__skReader,
        api: !!(window.SKReader && window.SKReader.open),
        bar: false, buttons: 0, text: "", clicked: false, confirmed: false
      };
      var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
      var node, target = null, raw = "";
      while ((node = walker.nextNode())) {
        raw = String(node.nodeValue || "");
        var t = raw.replace(/\s+/g, " ").trim();
        if (t.length < 40) continue;
        var parent = node.parentNode;
        if (!parent || !parent.closest) continue;
        if (parent.closest("script,style,noscript,.skr-bar,.skr-sheet,input,textarea")) continue;
        var box = parent.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        target = node;
        break;
      }
      if (!target) return out;
      out.text = raw.replace(/\s+/g, " ").trim().slice(0, 40);
      var rg = document.createRange();
      rg.setStart(target, 0);
      rg.setEnd(target, Math.min(60, raw.length));
      var s = window.getSelection();
      s.removeAllRanges();
      s.addRange(rg);
      (target.parentNode || document.body).dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      var bar = document.querySelector(".skr-bar");
      out.bar = !!bar;
      out.buttons = bar ? bar.querySelectorAll("[data-skr-act]").length : 0;
      if (act && bar) {
        var btn = bar.querySelector('[data-skr-act="' + act + '"]');
        if (btn) { btn.click(); out.clicked = true; }
        var sheet = document.querySelector(".skr-sheet");
        if (sheet) {
          var conf = sheet.querySelector("[data-skr-save],[data-skr-go],.skr-save,button.primary");
          if (conf) { conf.click(); out.confirmed = true; }
        }
      }
      return out;
    };
  }
  await page.addInitScript(installSelHelper);
  await page.evaluate(installSelHelper);

  var selProbe = await page.evaluate(function () { return window.__selAndAct(); });
  var picked = selProbe.text;
  check("Reader module is loaded", selProbe.loaded && selProbe.api, "loaded=" + selProbe.loaded + " api=" + selProbe.api);
  check("Selecting text opens the contextual toolbar", selProbe.bar, picked.slice(0, 18) || "no selectable text");
  check("Toolbar offers the eight real actions", selProbe.buttons === 8, "buttons=" + selProbe.buttons);

  var notesBefore = await page.evaluate(function () {
    try { return JSON.parse(localStorage.getItem("notes") || "[]").length; } catch (e) { return -1; }
  });
  var noteFlow = await page.evaluate(function () { return window.__selAndAct("note"); });
  check("Save-as-note control is clickable", noteFlow.clicked);
  await page.waitForTimeout(900);

  var savedNote = await page.evaluate(function () {
    try {
      var n = JSON.parse(localStorage.getItem("notes") || "[]");
      return { count: n.length, text: n.length ? String(n[0].x || "") : "" };
    } catch (e) { return { count: -1, text: "" }; }
  });
  check("Save note stores the selected text", savedNote.count === notesBefore + 1, "count=" + savedNote.count);
  check("Saved note contains the selection itself", savedNote.text.indexOf(picked.slice(0, 18)) >= 0);

  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(900);
  await page.evaluate(function () { try { if (typeof obDone === "function") obDone(); } catch (e) {} });
  await page.waitForTimeout(400);
  var notesAfterReload = await page.evaluate(function () {
    try { return JSON.parse(localStorage.getItem("notes") || "[]").length; } catch (e) { return -1; }
  });
  check("Saved note survives a refresh", notesAfterReload === savedNote.count, "count=" + notesAfterReload);

  /* AI action without a key must fail honestly, never fake an answer */
  var aiFlow = await page.evaluate(function () { return window.__selAndAct("explain"); });
  check("Explain action is clickable", aiFlow.clicked);
  await page.waitForTimeout(400);
  var sheetOpen = await page.locator(".skr-sheet .skr-out").first().isVisible().catch(function () { return false; });
  check("AI action opens a result sheet", sheetOpen);

  var aiOutcome = "";
  for (var t = 0; t < 40; t++) {
    aiOutcome = await page.evaluate(function () {
      var el = document.querySelector(".skr-sheet .skr-out");
      return el ? String(el.textContent || "").trim() : "";
    });
    if (aiOutcome && aiOutcome.indexOf("Working on it") < 0) break;
    await page.waitForTimeout(250);
  }
  check(
    "Missing AI key is reported honestly",
    /not set up|failed|not available|key/i.test(aiOutcome),
    aiOutcome.slice(0, 60)
  );
  await page.evaluate(function () { try { closeSheet(); } catch (e) {} });
  await page.evaluate(function () {
    var s = document.querySelector(".skr-sheet");
    if (s && s.parentNode) s.parentNode.removeChild(s);
  });

  check("No uncaught JavaScript errors", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));

  await browser.close();
  started.srv.close();

  var failed = results.filter(function (r) { return !r.ok; });
  console.log("\n" + (results.length - failed.length) + "/" + results.length + " checks passed");
  if (failed.length) {
    console.log("Failed: " + failed.map(function (r) { return r.name; }).join("; "));
    process.exit(1);
  }
  process.exit(0);
})().catch(function (err) {
  console.error("REGRESSION RUN ERROR: " + (err && err.stack ? err.stack : err));
  process.exit(1);
});
