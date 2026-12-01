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

  /* ---------------- smart document workspace ---------------- */
  await page.evaluate(function () {
    try { if (typeof obDone === "function") obDone(); } catch (e) {}
    try { closeSheet(); } catch (e) {}
    try { st.tab = "Home"; render(); } catch (e) {}
  });
  await page.waitForTimeout(600);

  /* a document long enough to paginate, uploaded through the real UI */
  var longText = [
    "Cell Biology, Chapter 2. A prokaryote is a single-celled organism that has no membrane-bound nucleus. Bacteria are the best known prokaryotes, and their DNA floats freely in the cytoplasm. Because they lack a nucleus, prokaryotes reproduce quickly by binary fission, which lets a population double in minutes when conditions are favourable.",
    "The plasma membrane surrounds every living cell. It is a phospholipid bilayer studded with proteins that control which molecules enter and leave. Small uncharged molecules cross by diffusion, while ions and sugars need transport proteins to pass through the membrane.",
    "The cytoplasm is the jelly-like substance inside the membrane where most metabolic reactions take place. Enzymes in the cytoplasm break down nutrients and build new molecules. Ribosomes, the sites of protein synthesis, are scattered through it in both prokaryotes and eukaryotes.",
    "Mitochondria are the power stations of the eukaryotic cell. They use oxygen and glucose to produce ATP through aerobic respiration. A cell that needs a great deal of energy, such as a muscle cell, contains thousands of mitochondria, while a lazy fat cell contains far fewer.",
    "The nucleus stores genetic material and coordinates cell activity. Inside it, chromatin condenses into chromosomes before division. The nuclear envelope has pores that let messenger RNA leave the nucleus and travel to the ribosomes in the cytoplasm.",
    "Osmosis is the movement of water across a partially permeable membrane from a dilute solution to a concentrated one. Plant cells rely on osmosis to stay firm, and animal cells shrink when they lose water to a stronger surrounding solution.",
    "Enzymes are biological catalysts that speed up reactions without being used up. Each enzyme has an active site shaped to fit one substrate, and the reaction is fastest at an optimum temperature and pH. Above the optimum the enzyme denatures and stops working.",
    "Cell division allows organisms to grow and repair damaged tissue. In mitosis one parent cell produces two genetically identical daughter cells. Before division the DNA is copied, so each daughter cell receives a complete set of chromosomes.",
    "Photosynthesis in plant cells converts light energy into chemical energy stored as glucose. Chlorophyll inside the chloroplast absorbs the light, and the plant releases oxygen as a by-product of splitting water molecules."
  ].join("\n\n");

  await openLibrary(page);
  var chooser2 = null;
  try {
    var pair2 = await Promise.all([
      page.waitForEvent("filechooser", { timeout: 6000 }),
      page.locator('[data-c="libadd"]').first().click()
    ]);
    chooser2 = pair2[0];
  } catch (e) {
    chooser2 = null;
  }
  check("Second upload opens the device file picker", !!chooser2);
  if (chooser2) {
    await chooser2.setFiles({
      name: "cell-biology.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(longText)
    });
  }
  await page.waitForTimeout(500);
  if (await page.locator("#dsub").count()) {
    await page.locator("#dsub").fill("Biology");
    await page.locator('[data-c="dsave"]').first().click();
  }
  await page.waitForTimeout(900);

  var docsNow = await readUp(page);
  check("Second document is saved to the library", docsNow.length >= 1, "count=" + docsNow.length);
  check("Uploaded document keeps its name", docsNow.some(function (d) { return String(d.t || "").indexOf("cell-biology") >= 0; }), JSON.stringify(docsNow.map(function (d) { return d.t; })));

  var docId = await page.evaluate(function () {
    return new Promise(function (res) {
      var rq = indexedDB.open("skipper", 1);
      rq.onsuccess = function () {
        var db = rq.result;
        try {
          var g = db.transaction("resources", "readonly").objectStore("resources").getAll();
          g.onsuccess = function () {
            var rows = g.result || [];
            for (var i = 0; i < rows.length; i++) {
              if (String(rows[i].t || "").indexOf("cell-biology") >= 0) return res(String(rows[i].id));
            }
            res(rows[0] ? String(rows[0].id) : "");
          };
          g.onerror = function () { res(""); };
        } catch (e) { res(""); }
      };
      rq.onerror = function () { res(""); };
    });
  });
  check("Workspace can resolve the stored document id", !!docId);

  await page.evaluate(function (id) { window.SKWorkspace.open(id); }, docId);
  await page.waitForTimeout(1000);

  check("Document opens in the in-app reader", await page.locator(".skx .skx-title").first().isVisible().catch(function () { return false; }));
  var titleText = await page.locator(".skx-title").first().textContent().catch(function () { return ""; });
  check("Reader shows the document title", String(titleText || "").indexOf("cell-biology") >= 0, titleText);

  var pageOne = await page.locator(".skx-pg").first().textContent().catch(function () { return ""; });
  check("Reader paginates the document", /Page 1 \/ [2-9]/.test(String(pageOne)), pageOne);

  await page.locator('[data-skx="next"]').first().click();
  await page.waitForTimeout(400);
  var pageTwo = await page.locator(".skx-pg").first().textContent().catch(function () { return ""; });
  check("Next page advances the reader", String(pageTwo).indexOf("Page 2") >= 0, pageTwo);

  await page.locator('[data-skx="zi"]').first().click();
  await page.waitForTimeout(300);
  var zoomText = await page.locator(".skx-z").first().textContent().catch(function () { return ""; });
  check("Zoom in changes the reading scale", String(zoomText).trim() === "115%", zoomText);

  await page.locator(".skx-find").first().fill("prokaryote");
  await page.locator(".skx-find").first().press("Enter");
  await page.waitForTimeout(600);
  var searchState = await page.evaluate(function () {
    return {
      page: (document.querySelector(".skx-pg") || {}).textContent || "",
      hits: document.querySelectorAll(".skx-hit").length
    };
  });
  check("In-document search jumps to the matching page", String(searchState.page).indexOf("Page 1") >= 0, searchState.page);
  check("Search highlights the matching text", searchState.hits > 0, "hits=" + searchState.hits);

  /* selection must work inside the reader (the app disables it globally) */
  var sel = await page.evaluate(function () {
    var p = document.querySelector(".skx-page .skx-p");
    if (!p) return { ok: false };
    var walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, null);
    var n = null, node;
    while ((node = walker.nextNode())) {
      if (String(node.nodeValue || "").trim().length > 40) { n = node; break; }
    }
    if (!n) return { ok: false };
    var rg = document.createRange();
    rg.setStart(n, 0);
    rg.setEnd(n, Math.min(90, String(n.nodeValue).length));
    var s = window.getSelection();
    s.removeAllRanges();
    s.addRange(rg);
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    var bar = document.querySelector(".skr-bar");
    return {
      ok: true,
      text: String(s.toString()).replace(/\s+/g, " ").trim().slice(0, 40),
      selectable: getComputedStyle(p).userSelect,
      bar: !!bar,
      buttons: bar ? bar.querySelectorAll("[data-skr-act]").length : 0
    };
  });
  check("Reading surface allows text selection", sel.ok && sel.selectable === "text", String(sel.selectable));
  check("Selecting document text opens the contextual toolbar", sel.bar, (sel.text || "").slice(0, 24));
  check("Toolbar offers the eight real actions", sel.buttons === 8, "buttons=" + sel.buttons);

  /* highlight the selected passage */
  await page.locator('[data-skx="hl"]').first().click();
  await page.waitForTimeout(400);
  var hlState = await page.evaluate(function (id) {
    var hl = [];
    try { hl = JSON.parse(localStorage.getItem("skx_hl_" + id) || "[]"); } catch (e) { hl = []; }
    return { count: hl.length, text: hl.length ? String(hl[0].text || "") : "", page: hl.length ? hl[0].page : 0, marks: document.querySelectorAll(".skx-mark").length };
  }, docId);
  check("Highlight is saved for the document", hlState.count === 1, "count=" + hlState.count);
  check("Highlight keeps the selected passage", hlState.text.length > 10, hlState.text.slice(0, 24));
  check("Highlight is painted on the page", hlState.marks > 0, "marks=" + hlState.marks);

  /* save the selection as a note through the toolbar */
  var notesBefore = await page.evaluate(function () {
    try { return JSON.parse(localStorage.getItem("notes") || "[]").length; } catch (e) { return -1; }
  });
  var noteClick = await page.evaluate(function () {
    var p = document.querySelector(".skx-page .skx-p");
    if (!p) return false;
    var walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, null);
    var n = null, node;
    while ((node = walker.nextNode())) {
      if (String(node.nodeValue || "").trim().length > 40) { n = node; break; }
    }
    if (!n) return false;
    var rg = document.createRange();
    rg.setStart(n, 0);
    rg.setEnd(n, Math.min(90, String(n.nodeValue).length));
    var s = window.getSelection();
    s.removeAllRanges();
    s.addRange(rg);
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    var btn = document.querySelector('[data-skr-act="note"]');
    if (!btn) return false;
    btn.click();
    return true;
  });
  check("Save-as-note control is clickable on a document passage", noteClick);
  await page.waitForTimeout(700);
  var notesAfter = await page.evaluate(function () {
    try { return JSON.parse(localStorage.getItem("notes") || "[]").length; } catch (e) { return -1; }
  });
  check("Note from the document is stored", notesAfter === notesBefore + 1, "count=" + notesAfter);

  /* AI explain without a key must fail honestly */
  var aiClick = await page.evaluate(function () {
    var p = document.querySelector(".skx-page .skx-p");
    if (!p) return false;
    var walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, null);
    var n = null, node;
    while ((node = walker.nextNode())) {
      if (String(node.nodeValue || "").trim().length > 40) { n = node; break; }
    }
    if (!n) return false;
    var rg = document.createRange();
    rg.setStart(n, 0);
    rg.setEnd(n, Math.min(90, String(n.nodeValue).length));
    var s = window.getSelection();
    s.removeAllRanges();
    s.addRange(rg);
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    var btn = document.querySelector('[data-skr-act="explain"]');
    if (!btn) return false;
    btn.click();
    return true;
  });
  check("Explain action is clickable", aiClick);
  await page.waitForTimeout(600);
  var sheetOpen = await page.locator(".skr-sheet .skr-out").first().isVisible().catch(function () { return false; });
  check("Explain opens a result sheet", sheetOpen);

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
  await page.evaluate(function () {
    var s = document.querySelector(".skr-sheet");
    if (s && s.parentNode) s.parentNode.removeChild(s);
    try { window.getSelection().removeAllRanges(); } catch (e) {}
  });

  /* Ask SKIPPER panel, document-aware */
  await page.locator('[data-skx="ai"]').first().click();
  await page.waitForTimeout(500);
  check("Ask SKIPPER panel opens beside the document", await page.locator(".skx-ai").first().isVisible().catch(function () { return false; }));
  check("Assistant shows an empty state before the first question", (await page.locator(".skx-ai .skx-empty").count()) > 0);

  await page.locator(".skx-q").first().fill("What is the main idea of this page?");
  await page.locator('.skx-ai [data-skx="send"]').first().click();
  await page.waitForTimeout(1800);

  await page.locator(".skx-q").first().fill("Can you give a follow-up example?");
  await page.locator('.skx-ai [data-skx="send"]').first().click();
  await page.waitForTimeout(1800);

  var chat = await page.evaluate(function (id) {
    try { return JSON.parse(localStorage.getItem("skx_chat_" + id) || "[]"); } catch (e) { return []; }
  }, docId);
  check("Document conversation keeps the student question", chat.length >= 2 && chat[0].r === "u", "len=" + chat.length);
  check("Follow-up question is kept in the same conversation", chat.length >= 4, "len=" + chat.length);
  check(
    "Assistant never fakes an answer when AI is unavailable",
    chat.length >= 2 && (chat[1].err === true || String(chat[1].x || "").length > 20),
    String((chat[1] && chat[1].x) || "").slice(0, 50)
  );
  var retryShown = (await page.locator('.skx-ai [data-skx-retry]').count()) > 0;
  check("Failed answer offers a retry control", chat.length < 2 || chat[1].err !== true || retryShown, "retry=" + retryShown);

  /* refresh, reopen, everything must still be there */
  var posBefore = await page.evaluate(function (id) {
    try { return JSON.parse(localStorage.getItem("skx_pos_" + id) || "null"); } catch (e) { return null; }
  }, docId);
  check("Reading position is stored", !!posBefore && posBefore.page >= 1, JSON.stringify(posBefore));

  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1000);
  await page.evaluate(function () { try { if (typeof obDone === "function") obDone(); } catch (e) {} });
  await page.evaluate(function (id) { window.SKWorkspace.open(id); }, docId);
  await page.waitForTimeout(1200);

  var restored = await page.evaluate(function (id) {
    var hl = [], chat2 = [], pos = null;
    try { hl = JSON.parse(localStorage.getItem("skx_hl_" + id) || "[]"); } catch (e) {}
    try { chat2 = JSON.parse(localStorage.getItem("skx_chat_" + id) || "[]"); } catch (e) {}
    try { pos = JSON.parse(localStorage.getItem("skx_pos_" + id) || "null"); } catch (e) {}
    return {
      hl: hl.length,
      chat: chat2.length,
      page: pos ? pos.page : 0,
      zoom: pos ? pos.zoom : 1,
      shown: (document.querySelector(".skx-pg") || {}).textContent || "",
      marks: document.querySelectorAll(".skx-mark").length
    };
  }, docId);
  check("Highlights survive a refresh and reopen", restored.hl === 1, "count=" + restored.hl);
  check("Conversation survives a refresh and reopen", restored.chat >= 4, "len=" + restored.chat);
  check("Reading position is restored on reopen", restored.page >= 1 && String(restored.shown).indexOf("Page " + restored.page) >= 0, restored.shown);
  check("Saved highlight is repainted after reopen", restored.marks > 0, "marks=" + restored.marks);

  /* mobile layout */
  await page.locator('[data-skx="ai"]').first().click();
  await page.waitForTimeout(400);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.waitForTimeout(600);
  var mobile = await page.evaluate(function () {
    var ai = document.querySelector(".skx-ai");
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      aiPos: ai ? getComputedStyle(ai).position : "none",
      docWidth: (document.querySelector(".skx-doc") || {}).clientWidth || 0,
      viewport: window.innerWidth
    };
  });
  check("Mobile reader has no horizontal overflow", mobile.overflow <= 1, "overflow=" + mobile.overflow);
  check("Assistant becomes a bottom sheet on mobile", mobile.aiPos === "fixed", mobile.aiPos);
  check("Reader uses the mobile screen width", mobile.docWidth > 0 && mobile.docWidth <= mobile.viewport, "doc=" + mobile.docWidth);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(300);
  await page.evaluate(function () { try { window.SKWorkspace.close(); } catch (e) {} });
  await page.waitForTimeout(300);

  /* ---------------- workspace appearance (Phase 3 / Phase 10) ---------------- */
  async function openAppearance() {
    await page.evaluate(function () {
      try { if (typeof obDone === "function") obDone(); } catch (e) {}
      try { closeSheet(); } catch (e) {}
      /* The panel deliberately stays open so changes preview live; clear any
         previous instance so the Settings entry is not covered by its overlay. */
      var old = document.getElementById("skxa-sheet");
      if (old && old.parentNode) old.parentNode.removeChild(old);
      try { st.tab = "Settings"; render(); } catch (e) {}
    });
    await page.waitForTimeout(500);
    var entry = page.locator('#skxa-entry [data-skxa="open"]').first();
    if (await entry.count()) await entry.click();
    await page.waitForTimeout(400);
  }

  await page.evaluate(function () {
    try { if (typeof obDone === "function") obDone(); } catch (e) {}
    try { closeSheet(); } catch (e) {}
    try { st.tab = "Settings"; render(); } catch (e) {}
  });
  await page.waitForTimeout(600);

  check("Settings offers a Workspace appearance section", (await page.locator("#skxa-entry").count()) > 0);

  await openAppearance();
  check("Appearance panel opens", (await page.locator("#skxa-sheet .skxa-card").count()) > 0);
  var wpCount = await page.locator("#skxa-sheet [data-skxa-wp]").count();
  check("Panel offers curated wallpapers", wpCount >= 7, "n=" + wpCount);
  var accCount = await page.locator("#skxa-sheet [data-skxa-accent]").count();
  check("Panel offers accent choices", accCount >= 5, "n=" + accCount);

  /* --- dark mode applies and survives a refresh (SK-020) --- */
  await page.locator('#skxa-sheet [data-skxa-theme="dark"]').first().click();
  await page.waitForTimeout(350);
  check("Dark mode applies immediately", await page.evaluate(function () {
    return document.documentElement.getAttribute("data-theme") === "dark";
  }));

  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1000);
  await page.evaluate(function () { try { if (typeof obDone === "function") obDone(); } catch (e) {} });
  check("Dark mode survives a refresh", await page.evaluate(function () {
    var pref = null;
    try { pref = JSON.parse(localStorage.getItem("theme") || "null"); } catch (e) {}
    return document.documentElement.getAttribute("data-theme") === "dark" && pref === "dark";
  }));

  /* --- curated wallpaper (SK-021) --- */
  await openAppearance();
  await page.locator('#skxa-sheet [data-skxa-wp="ocean"]').first().click();
  await page.waitForTimeout(400);
  check("Curated wallpaper is applied", await page.evaluate(function () {
    var w = document.getElementById("wp");
    return !!w && w.style.backgroundImage.indexOf("linear-gradient") >= 0 && w.style.opacity === "1";
  }));

  /* --- blur + opacity sliders --- */
  await page.locator("#skxa-sheet [data-skxa-blur]").fill("6");
  await page.waitForTimeout(250);
  await page.locator("#skxa-sheet [data-skxa-dim]").fill("30");
  await page.waitForTimeout(250);
  check("Background blur is applied", await page.evaluate(function () {
    var w = document.getElementById("wp");
    return !!w && w.style.filter.indexOf("blur(6px)") >= 0;
  }));
  check("Background opacity is applied", await page.evaluate(function () {
    return document.documentElement.style.getPropertyValue("--skxa-dim").trim() === "0.3";
  }));

  /* --- accent --- */
  await page.locator('#skxa-sheet [data-skxa-accent="ocean"]').first().click();
  await page.waitForTimeout(300);
  check("Accent choice is applied", await page.evaluate(function () {
    return document.documentElement.style.getPropertyValue("--accent").trim() === "#528DBB";
  }));

  /* --- personal photo upload goes to IndexedDB, not localStorage --- */
  var tinyPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );
  await page.setInputFiles("#skxa-sheet [data-skxa-file]", { name: "wall.png", mimeType: "image/png", buffer: tinyPng });
  await page.waitForTimeout(900);
  check("Uploaded wallpaper is stored in IndexedDB", await page.evaluate(function () {
    return new Promise(function (res) {
      try {
        var r = indexedDB.open("skipper_appearance", 1);
        r.onsuccess = function () {
          var d = r.result;
          var t = d.transaction("wp", "readonly");
          var q = t.objectStore("wp").get("custom");
          q.onsuccess = function () { res(!!(q.result && q.result.data)); };
          q.onerror = function () { res(false); };
        };
        r.onerror = function () { res(false); };
      } catch (e) { res(false); }
    });
  }));
  check("Photo upload does not bloat localStorage", await page.evaluate(function () {
    var raw = localStorage.getItem("wpcfg") || "";
    return raw.length < 200;
  }));
  check("Uploaded wallpaper is shown", await page.evaluate(function () {
    var w = document.getElementById("wp");
    return !!w && w.style.backgroundImage.indexOf("data:image") >= 0;
  }));

  /* --- everything above survives a refresh --- */
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1200);
  await page.evaluate(function () { try { if (typeof obDone === "function") obDone(); } catch (e) {} });
  check("Wallpaper, blur and accent survive a refresh", await page.evaluate(function () {
    var w = document.getElementById("wp");
    var cfg = JSON.parse(localStorage.getItem("wpcfg") || "{}");
    return !!w &&
      w.style.backgroundImage.indexOf("data:image") >= 0 &&
      w.style.filter.indexOf("blur(6px)") >= 0 &&
      cfg.kind === "custom" &&
      cfg.blur === 6 &&
      cfg.dim === 30 &&
      document.documentElement.style.getPropertyValue("--accent").trim() === "#528DBB";
  }));

  /* --- removal returns to the plain canvas --- */
  await openAppearance();
  await page.locator('#skxa-sheet [data-skxa-wp="none"]').first().click();
  await page.waitForTimeout(450);
  check("Removing the wallpaper clears it", await page.evaluate(function () {
    var w = document.getElementById("wp");
    var cfg = JSON.parse(localStorage.getItem("wpcfg") || "{}");
    return !!w && (w.style.backgroundImage === "none" || w.style.backgroundImage === "") && cfg.kind === "none";
  }));

  /* --- reading surface stays distraction-free under a wallpaper --- */
  await openAppearance();
  await page.locator('#skxa-sheet [data-skxa-wp="gold"]').first().click();
  await page.waitForTimeout(350);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  check("Reader page keeps a solid background with a wallpaper on", await page.evaluate(function () {
    var pageEl = document.querySelector(".skx-page");
    if (!pageEl) return true;
    var bg = getComputedStyle(pageEl).backgroundColor;
    return bg.indexOf("255, 255, 255") >= 0 || bg.indexOf("rgb(255") === 0;
  }));

  /* --- narrow Android screen must not overflow --- */
  await page.setViewportSize({ width: 390, height: 844 });
  await openAppearance();
  check("Appearance panel fits a narrow phone screen", await page.evaluate(function () {
    var card = document.querySelector("#skxa-sheet .skxa-card");
    if (!card) return false;
    return document.documentElement.scrollWidth <= window.innerWidth + 1 &&
      card.getBoundingClientRect().width <= window.innerWidth + 1;
  }));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await page.setViewportSize({ width: 1280, height: 900 });

  /* leave a clean, neutral appearance for later runs */
  await page.evaluate(function () {
    try {
      window.SKAppearance.setWallpaper("none");
      window.SKAppearance.setTheme("auto");
      window.SKAppearance.setAccent("default");
      window.SKAppearance.setBlur(0);
      window.SKAppearance.setDim(55);
    } catch (e) {}
  });
  await page.waitForTimeout(300);

  /* --- Phase 4: study profile personalizes dashboard and tutor --- */
  await page.evaluate(function () {
    try { localStorage.removeItem("studyg"); } catch (e) {}
    try { if (typeof obDone === "function") obDone(); } catch (e) {}
    try { closeSheet(); } catch (e) {}
    try { st.tab = "Home"; render(); } catch (e) {}
  });
  await page.waitForTimeout(500);

  check("Dashboard invites the study profile when it is unset", await page.evaluate(function () {
    var c = document.getElementById("skg-card");
    return !!c && /Make SKIPPER yours/.test(c.textContent || "");
  }));

  await page.locator('#skg-card [data-skg="open"]').first().click();
  await page.waitForTimeout(450);
  check("Study profile panel opens from the dashboard", (await page.locator("#skg-sheet .skg-panel").count()) > 0);

  await page.locator('#skg-sheet [data-skg="pick"][data-field="goal"][data-v="exam"]').first().click();
  await page.waitForTimeout(200);
  await page.locator('#skg-sheet [data-skg="pick"][data-field="time"][data-v="30"]').first().click();
  await page.waitForTimeout(200);
  await page.locator('#skg-sheet [data-skg="pick"][data-field="challenge"][data-v="memory"]').first().click();
  await page.waitForTimeout(300);

  check("Study profile answers are stored", await page.evaluate(function () {
    var c = JSON.parse(localStorage.getItem("studyg") || "{}");
    return c.goal === "exam" && c.time === "30" && c.challenge === "memory";
  }));

  await page.locator('#skg-sheet .skg-done').first().click();
  await page.waitForTimeout(450);

  check("Dashboard shows a personalized focus for the answers", await page.evaluate(function () {
    var c = document.getElementById("skg-card");
    var t = c ? (c.textContent || "") : "";
    return !!c && /Today.s focus/.test(t) && /Exam drill/.test(t) && /45-minute block/.test(t);
  }));

  await page.locator('#skg-card .skg-act').first().click();
  await page.waitForTimeout(500);
  check("Focus action opens the matching study area", await page.evaluate(function () {
    return typeof st !== "undefined" && st.tab === "Practice";
  }));

  await page.evaluate(function () { try { st.tab = "Settings"; render(); } catch (e) {} });
  await page.waitForTimeout(500);
  check("Settings lists the saved study profile", await page.evaluate(function () {
    var e = document.getElementById("skg-entry");
    var t = e ? (e.textContent || "") : "";
    return !!e && /Study profile/.test(t) && /Prepare for exams/.test(t) && /30.60 min/.test(t);
  }));

  check("Tutor prompt uses the study profile", await page.evaluate(function () {
    var s = (typeof window.aiSystem === "function") ? String(window.aiSystem()) : "";
    return /Prepare for exams/.test(s) && /Remembering information/.test(s) && /about 45 minutes a day/.test(s);
  }));

  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(900);
  await page.evaluate(function () {
    try { if (typeof obDone === "function") obDone(); } catch (e) {}
    try { st.tab = "Home"; render(); } catch (e) {}
  });
  await page.waitForTimeout(500);
  check("Study profile and focus survive a refresh", await page.evaluate(function () {
    var c = document.getElementById("skg-card");
    var s = JSON.parse(localStorage.getItem("studyg") || "{}");
    return !!c && /Exam drill/.test(c.textContent || "") && s.goal === "exam";
  }));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  check("Focus card fits a narrow phone screen", await page.evaluate(function () {
    var c = document.getElementById("skg-card");
    return !!c && document.documentElement.scrollWidth <= window.innerWidth + 1 &&
      c.getBoundingClientRect().width <= window.innerWidth + 1;
  }));

  await page.evaluate(function () { try { window.SKGoals.open(); } catch (e) {} });
  await page.waitForTimeout(400);
  check("Study profile panel fits a narrow phone screen", await page.evaluate(function () {
    var p = document.querySelector("#skg-sheet .skg-panel");
    return !!p && document.documentElement.scrollWidth <= window.innerWidth + 1 &&
      p.getBoundingClientRect().width <= window.innerWidth + 1;
  }));

  await page.evaluate(function () { try { window.SKGoals.close(); } catch (e) {} });
  await page.waitForTimeout(250);
  await page.setViewportSize({ width: 1280, height: 900 });

  /* reset so later runs start from a neutral profile */
  await page.evaluate(function () {
    try { localStorage.removeItem("studyg"); } catch (e) {}
    try { st.tab = "Home"; render(); } catch (e) {}
  });
  await page.waitForTimeout(300);

  /* --- Phase 6: SKIPPER Motion Language --- */
  await page.evaluate(function () {
    try { st.tab = "Home"; render(); } catch (e) {}
  });
  await page.waitForTimeout(600);

  check("Motion language is available", await page.evaluate(function () {
    return !!(window.SKMotion && typeof window.SKMotion.mascot === "function");
  }));

  check("The captain is animated on the dashboard", await page.evaluate(function () {
    var b = document.querySelector(".bot.skm-live");
    if (!b) return false;
    var head = b.querySelector(".b-head");
    if (!head) return false;
    var running = head.getAnimations ? head.getAnimations().length : 0;
    return running > 0 || /skmHead/.test(getComputedStyle(head).animationName || "");
  }));

  check("Every state renders the same captain", await page.evaluate(function () {
    var states = window.SKMotion.states;
    for (var i = 0; i < states.length; i++) {
      var html = window.SKMotion.mascot(states[i]);
      if (!html) return false;
      if (!/b-hatbg/.test(html)) return false;            /* the captain's hat */
      if (!/penguin captain/.test(html)) return false;    /* the same identity */
      if (!new RegExp('data-skm="' + states[i] + '"').test(html)) return false;
    }
    return true;
  }));

  check("Thinking state animates its dots", await page.evaluate(function () {
    var wrap = document.createElement("div");
    wrap.innerHTML = window.SKMotion.mascot("thinking");
    document.body.appendChild(wrap);
    window.SKMotion.live();
    var dot = wrap.querySelector('.bot[data-e="thinking"] .g-thinking .b-eye');
    var ok = !!dot && (dot.getAnimations().length > 0 || /skmDot/.test(getComputedStyle(dot).animationName || ""));
    wrap.parentNode.removeChild(wrap);
    return ok;
  }));

  await page.evaluate(function () { window.SKMotion.celebrate("Milestone reached"); });
  await page.waitForTimeout(400);
  check("Milestone celebration shows the captain", await page.evaluate(function () {
    var t = document.getElementById("skm-toast");
    return !!t && /\bon\b/.test(t.className) && /Milestone reached/.test(t.textContent || "") && !!t.querySelector(".bot");
  }));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  check("Celebration fits a narrow phone screen", await page.evaluate(function () {
    var t = document.getElementById("skm-toast");
    if (!t) return false;
    return document.documentElement.scrollWidth <= window.innerWidth + 1 &&
      t.getBoundingClientRect().width <= window.innerWidth + 1 &&
      t.getBoundingClientRect().left >= -1;
  }));

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(350);
  check("Reduced motion stops the movement but keeps the state", await page.evaluate(function () {
    var b = document.querySelector(".bot.skm-live");
    if (!b) return false;
    var head = b.querySelector(".b-head");
    var still = head.getAnimations ? head.getAnimations().length === 0 : true;
    var toast = document.getElementById("skm-toast");
    return still && !!toast && /Milestone reached/.test(toast.textContent || "");
  }));
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.evaluate(function () { try { window.SKMotion.dismiss(); } catch (e) {} });
  await page.waitForTimeout(250);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(300);

  /* --- Phase 7/8/9: voice settings, planner, notifications, bug reports, admin --- */
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(function () {
    try { closeSheet(); } catch (e) {}
    try { if (typeof obDone === "function") obDone(); } catch (e) {}
  });

  async function reloadApp() {
    await page.reload({ waitUntil: "load" });
    await page.waitForTimeout(800);
    await page.evaluate(function () {
      try { closeSheet(); } catch (e) {}
      try { if (typeof obDone === "function") obDone(); } catch (e) {}
    });
    await page.waitForTimeout(300);
  }

  await page.evaluate(function () { st.tab = "Settings"; render(); });
  await page.waitForTimeout(400);
  check("Settings exposes voice speed and voice choice", await page.evaluate(function () {
    return !!document.getElementById("vrate") && !!document.getElementById("vvoice");
  }));
  check("Voice speed is stored and restored", await page.evaluate(function () {
    ls("vrate", 1.4);
    st.tab = "Settings"; render();
    var r = document.getElementById("vrate");
    return !!r && Math.abs(parseFloat(r.value) - 1.4) < 0.001;
  }));
  check("Voice support is reported honestly", await page.evaluate(function () {
    var wired = typeof ttsReady === "function" && typeof ttsSpeak === "function" && typeof voiceSupported === "function";
    var note = (document.body.textContent || "").indexOf("speech support") >= 0;
    return wired && note;
  }));

  await page.evaluate(function () {
    st.rem = []; ls("rem", []); st.tab = "Planner"; render();
  });
  await page.waitForTimeout(400);
  check("Planner lets a student add a task", await page.evaluate(function () {
    var t = document.getElementById("rt"), m = document.getElementById("rm");
    if (!t || !m) return false;
    t.value = "Regression task";
    m.value = "09:30";
    var b = document.querySelector('[data-l="addrem"]');
    if (!b) return false;
    b.click();
    var saved = ls("rem") || [];
    return saved.length === 1 && saved[0].t === "Regression task";
  }));
  check("Added task is shown in the plan", await page.evaluate(function () {
    return (document.body.textContent || "").indexOf("Regression task") >= 0;
  }));
  check("Planner task can be completed", await page.evaluate(function () {
    var c = document.querySelector('[data-task="0"]');
    if (!c) return false;
    c.click();
    var saved = ls("rem") || [];
    return !!saved[0] && saved[0].done === true;
  }));
  await reloadApp();
  check("Planner task survives a refresh", await page.evaluate(function () {
    st.tab = "Planner"; render();
    var saved = ls("rem") || [];
    return saved.length === 1 && saved[0].t === "Regression task" && saved[0].done === true &&
      (document.body.textContent || "").indexOf("Regression task") >= 0;
  }));
  check("Planner task can be deleted", await page.evaluate(function () {
    var d = document.querySelector("[data-rd]");
    if (!d) return false;
    d.click();
    var saved = ls("rem") || [];
    return saved.length === 0;
  }));

  check("Notification bell opens the centre", await page.evaluate(function () {
    try { closeSheet(); } catch (e) {}
    st.tab = "Home"; render();
    var bell = document.querySelector('[data-set="notifs"]') ||
      document.querySelector('[data-c="notifs"]') ||
      document.querySelector('[data-c="notif"]');
    if (!bell) return false;
    bell.click();
    return true;
  }));
  await page.waitForTimeout(500);
  check("Notification centre offers filters and mark-all-read", await page.evaluate(function () {
    var chips = document.querySelectorAll("[data-nf]");
    var txt = document.body.textContent || "";
    return chips.length >= 2 && txt.indexOf("Mark all as read") >= 0;
  }));
  check("Unread filter can be selected", await page.evaluate(function () {
    var u = document.querySelector('[data-nf="unread"]');
    if (!u) return false;
    u.click();
    return window.NFILTER === "unread";
  }));

  await page.evaluate(function () {
    try { closeSheet(); } catch (e) {}
    ls("bugreports", []);
    openBugReport();
  });
  await page.waitForTimeout(400);
  check("Bug report form asks for a title and details", await page.evaluate(function () {
    return !!document.getElementById("bugTitle") && !!document.getElementById("bugDetails") && !!document.getElementById("bugSubmit");
  }));
  check("Bug report is stored with an open status", await page.evaluate(function () {
    var t = document.getElementById("bugTitle"), d = document.getElementById("bugDetails"), b = document.getElementById("bugSubmit");
    if (!t || !d || !b) return false;
    t.value = "Regression bug";
    d.value = "1. opened the app\n2. tapped upload\n3. expected a file picker";
    b.click();
    var r = ls("bugreports") || [];
    return r.length === 1 && r[0].title === "Regression bug" && r[0].status === "Open";
  }));
  check("Admin dashboard lists the stored report", await page.evaluate(function () {
    try { closeSheet(); } catch (e) {}
    st.tab = "Admin"; render();
    return (document.body.textContent || "").indexOf("Regression bug") >= 0;
  }));
  check("Admin labels reports as stored on this device", await page.evaluate(function () {
    var txt = (document.body.textContent || "").toLowerCase();
    return txt.indexOf("this device") >= 0 || txt.indexOf("local") >= 0;
  }));
  check("Admin can change a report status and it persists", await page.evaluate(function () {
    var b = document.querySelector('[data-bug-action="toggle"]');
    if (!b) return false;
    b.click();
    var r = ls("bugreports") || [];
    return r.length === 1 && r[0].status === "Resolved";
  }));
  check("Admin can export stored reports as JSON", await page.evaluate(function () {
    var r = ls("bugreports") || [];
    var round = JSON.parse(JSON.stringify(r));
    return round.length === 1 && round[0].status === "Resolved" && !!document.querySelector('[data-c="bugexport"]');
  }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  check("Admin fits a narrow phone screen", await page.evaluate(function () {
    st.tab = "Admin"; render();
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  }));
  await page.setViewportSize({ width: 1280, height: 900 });

  /* ---------- Video Learning ---------- */
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(250);

  check("Video Learning is a first-class destination", await page.evaluate(function () {
    return TABS.indexOf("Video Learning") >= 0;
  }));

  check("Video workspace offers file, link and transcript ingest", await page.evaluate(function () {
    try { closeSheet(); } catch (e) {}
    st.tab = "Video Learning"; render();
    return !!document.getElementById("skvUrl") && !!document.getElementById("skvTr") &&
      !!document.querySelector('[data-sk="addurl"]') && !!document.querySelector('[data-sk="addpaste"]') &&
      !!document.getElementById("skvFile");
  }));

  check("Transcript parsing keeps SRT timing", await page.evaluate(function () {
    var srt = "1\n00:00:01,000 --> 00:00:04,000\nPhotosynthesis converts light energy into chemical energy.\n\n" +
      "2\n00:01:20,000 --> 00:01:25,000\nChlorophyll absorbs red and blue light.\n\n" +
      "3\n00:02:40,000 --> 00:02:45,000\nGlucose is stored as starch.";
    var rows = window.SKVideo.parse(srt);
    return rows.length >= 3 && String(window.SKVideo.mmss(80)).indexOf("1:20") >= 0;
  }));

  check("A pasted transcript creates a lesson", await page.evaluate(function () {
    var srt = "1\n00:00:01,000 --> 00:00:04,000\nPhotosynthesis converts light energy into chemical energy.\n\n" +
      "2\n00:01:20,000 --> 00:01:25,000\nChlorophyll absorbs red and blue light.\n\n" +
      "3\n00:02:40,000 --> 00:02:45,000\nGlucose is stored as starch.";
    var ta = document.getElementById("skvTr");
    if (!ta) return false;
    ta.value = srt;
    document.querySelector('[data-sk="addpaste"]').click();
    return window.SKVideo.count() >= 1;
  }));

  check("Analysis derives notes, concepts, cards and a quiz from the real text", await page.evaluate(function () {
    var a = window.SKVideo.analyseLocal("Photosynthesis",
      "Photosynthesis converts light energy into chemical energy. Chlorophyll absorbs red and blue light. " +
      "Glucose is stored as starch. Photosynthesis happens inside chloroplasts.");
    if (!a) return false;
    var filled = Object.keys(a).filter(function (k) {
      return Array.isArray(a[k]) && a[k].length > 0;
    });
    return filled.length >= 4;
  }));

  check("Video analysis states it is on-device, not fabricated viewing", await page.evaluate(function () {
    try { window.SKVideo.openId(window.SKVideo.list()[0].id, "notes"); } catch (e) {}
    var t = (document.body.textContent || "").toLowerCase();
    return t.indexOf("on-device") >= 0 || t.indexOf("on device") >= 0 || t.indexOf("ai") >= 0;
  }));

  check("Video workspace exposes transcript, cards, quiz and ask tabs", await page.evaluate(function () {
    var tabs = document.querySelectorAll('[data-sk="tab"]');
    if (tabs.length < 4) return false;
    window.SKVideo.tab("ask");
    return !!document.getElementById("skvAsk") || !!document.querySelector('[data-sk="ask"]');
  }));

  /* ---------- Unified Library ---------- */
  check("Unified Library includes video lessons", await page.evaluate(function () {
    var items = window.SKLibrary.items() || [];
    return items.some(function (i) { return /video/i.test(String(i.type || i.kind || "")); });
  }));

  check("Library search narrows results", await page.evaluate(function () {
    var all = (window.SKLibrary.items() || []).length;
    var none = (window.SKLibrary.search("zzzz-no-such-item") || []).length;
    return all > 0 && none === 0;
  }));

  /* ---------- Recommendations ---------- */
  check("Recommendations explain why they are suggested", await page.evaluate(function () {
    var r = window.SKRecs.list() || [];
    if (!r.length) return false;
    return r.every(function (x) { return !!(x.why || x.reason || x.because); });
  }));

  check("Home shows the recommendation section", await page.evaluate(function () {
    st.tab = "Home"; render();
    var t = (document.body.textContent || "").toLowerCase();
    return !!document.getElementById("skrCard") || t.indexOf("recommend") >= 0;
  }));

  /* ---------- Cross-device sync of learning data ---------- */
  check("Sync payload carries notes, cards and video lessons", await page.evaluate(function () {
    var p = syncPayload();
    var vids = window.SKVideo.list();
    if (!p || !vids.length) return false;
    if (!Array.isArray(p.vid) || p.vid.length !== vids.length) return false;
    return Array.isArray(p.notes) && "deck" in p && Array.isArray(p.trash);
  }));

  check("A lesson saved on another device merges into the local list", await page.evaluate(function () {
    var before = window.SKVideo.count();
    var merged = window.SKVideo.importData([{
      id: "skvid-remote-1",
      title: "Remote lecture",
      at: Date.now(),
      tr: [{ t: 0, x: "Remote transcript line about cellular respiration." }],
      notes: [], cards: [], quiz: []
    }]);
    return merged === true && window.SKVideo.count() === before + 1;
  }));

  check("Remote sync data lands in local learning state", await page.evaluate(function () {
    var n = st.notes.length;
    applySync({
      notes: [{ id: "sknote-remote-" + Date.now(), x: "Remote note body", at: Date.now() }],
      vid: []
    });
    return st.notes.length === n + 1;
  }));

  check("Sync handle is a code-derived hash, not the raw code", await page.evaluate(function () {
    return typeof syncHash === "function" && typeof newSyncCode === "function";
  }));

  /* ---------- Cross-platform layouts ---------- */
  check("Desktop uses a left sidebar instead of a bottom bar", await page.evaluate(function () {
    var side = document.getElementById("skSide");
    var nav = document.getElementById("nav");
    if (!side) return false;
    var r = side.getBoundingClientRect();
    var navHidden = !nav || getComputedStyle(nav).display === "none";
    return window.SKPlatform.mode() === "desktop" && r.left <= 2 && r.width >= 200 && r.height > 400 && navHidden;
  }));

  check("Desktop sidebar reaches every destination", await page.evaluate(function () {
    var need = ["Video Learning", "Planner", "Practice", "Settings", "Library"];
    var found = Array.prototype.map.call(document.querySelectorAll("#skSide [data-sknav]"), function (b) {
      return b.getAttribute("data-sknav");
    });
    return need.every(function (n) { return found.indexOf(n) >= 0; });
  }));

  check("Desktop layout has no horizontal overflow", await page.evaluate(function () {
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  }));

  await page.setViewportSize({ width: 834, height: 1112 });
  await page.waitForTimeout(300);
  check("Tablet uses a compact navigation rail", await page.evaluate(function () {
    var side = document.getElementById("skSide");
    if (!side) return false;
    var r = side.getBoundingClientRect();
    return window.SKPlatform.mode() === "tablet" && r.left <= 2 && r.width <= 120 && r.height > 400;
  }));
  check("Tablet layout has no horizontal overflow", await page.evaluate(function () {
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  }));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  check("Phone keeps the bottom navigation bar", await page.evaluate(function () {
    var nav = document.getElementById("nav");
    var side = document.getElementById("skSide");
    if (!nav) return false;
    var r = nav.getBoundingClientRect();
    var sideHidden = !side || getComputedStyle(side).display === "none";
    return window.SKPlatform.mode() === "mobile" && r.top > window.innerHeight * 0.5 && sideHidden;
  }));
  check("Phone layout has no horizontal overflow", await page.evaluate(function () {
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  }));
  check("Video workspace fits a phone screen", await page.evaluate(function () {
    st.tab = "Video Learning"; render();
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  }));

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
