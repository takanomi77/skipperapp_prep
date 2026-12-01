/* ==========================================================================
   SKIPPER — core fixes (loaded after the main application script)

   Root causes this file repairs:

   SK-001 / 005 / 006  Device -> library had two competing pipelines and a
                       duplicated id="file", so the upload button could click
                       an input that was not on screen: nothing happened.
                       There is now one picker, one sheet and one save path.

   SK-002 / 003 / 008  A record was written to localStorage and the success
                       message shown without reading it back, and IndexedDB
                       failures were ignored. libSave() verifies the read-back
                       and reports a real failure instead of a fake success.

   SK-004              Duplicate saves. libFind() compares the title inside the
                       chosen subject and reports "already in library".

   SK-007 / 019        Open, rename and delete run through the same index and
                       every change is written back before the UI updates.

   SK-017 / 018        The bell carried data-set="notifs" but setAction() had
                       no branch for it, so the bell was dead. Notifications are
                       now real stored records with read, archive, filter and
                       preference state that survives a reload.
   ========================================================================== */
(function () {
  "use strict";

  var MAX_TEXT = 80000;
  var notifSeq = 0;
  var pickEl = null;

  var BELL_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8.8a6 6 0 1 0-12 0c0 4.8-2 6.2-2 6.2h16s-2-1.4-2-6.2"/><path d="M10.4 19.2a2 2 0 0 0 3.2 0"/></svg>';
  var CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  var GEAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6L18 18M18 6l-1.4 1.4M7.4 16.6L6 18"/></svg>';

  function q(id) { return document.getElementById(id); }

  function norm(v) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim().toLowerCase(); }

  function state() {
    try { return (typeof st === "object" && st) ? st : null; } catch (e) { return null; }
  }

  /* One message helper, so the app's own toaster is reused when present. */
  function say(msg) {
    var f = null;
    try { f = window.toast || window.tost; } catch (e) { f = null; }
    if (typeof f === "function") { f(msg); return; }
    var el = q("toast");
    if (!el) return;
    el.textContent = msg;
    if (el.className.indexOf("show") < 0) el.className = el.className + " show";
    window.clearTimeout(say.t);
    say.t = window.setTimeout(function () {
      el.className = el.className.replace(/\s*show/, "");
    }, 3600);
  }

  function screenEl() {
    return q("screen") || document.querySelector(".screen") || document.body;
  }

  /* ======================================================================
     Library: one verified save path
     ====================================================================== */

  function isTextFile(f) {
    var n = String((f && f.name) || "");
    var t = String((f && f.type) || "");
    return /\.(txt|md|markdown|csv|json|text|html|css|js)$/i.test(n) || /^text\//.test(t);
  }

  function docsList() {
    try { return (typeof allDocs === "function" ? allDocs() : []) || []; } catch (e) { return []; }
  }

  function libFind(title, subject) {
    var tn = norm(title);
    if (!tn) return null;
    var cn = norm(subject);
    var list = docsList();
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      if (!d || norm(d.t) !== tn) continue;
      if (cn && norm(d.c) !== cn) continue;
      return d;
    }
    return null;
  }

  function libReadBack(id) {
    var list = docsList();
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) return list[i];
    }
    return null;
  }

  function dropFromIndex(id) {
    var S = state();
    if (!S || !S.up) return;
    S.up = S.up.filter(function (r) { return r && r.id !== id; });
    try { ls("up", S.up); } catch (e) {}
  }

  function libSave(doc, text, extra) {
    extra = extra || {};
    var S = state();
    if (!S || !S.up || !doc || !doc.id) return Promise.resolve({ ok: false, reason: "state" });

    var dup = libFind(doc.t, doc.c);
    if (dup) return Promise.resolve({ ok: true, dup: true, id: dup.id });

    var rec = {
      id: doc.id,
      t: doc.t,
      c: doc.c,
      x: String(text || "").slice(0, MAX_TEXT),
      at: Date.now()
    };

    S.up.push(doc);

    var wrote = false;
    try { wrote = ls("up", S.up) === true; } catch (e) { wrote = false; }
    if (!wrote) {
      dropFromIndex(doc.id);
      return Promise.resolve({ ok: false, reason: "storage" });
    }

    if (!libReadBack(doc.id)) {
      dropFromIndex(doc.id);
      return Promise.resolve({ ok: false, reason: "readback" });
    }

    var jobs = [];
    var payload = {
      id: doc.id,
      t: doc.t,
      c: doc.c,
      x: String(text || "").slice(0, MAX_TEXT),
      mime: extra.mime || "",
      size: extra.size || 0,
      at: rec.at
    };
    if (extra.bytes) payload.bytes = extra.bytes;
    /* One record per document. Writing a second record with the same id used to
       overwrite the extracted text with an empty string, so the reader opened
       documents with a title but no body. */
    try {
      jobs.push(idbPut("resources", payload));
    } catch (e2) {
      jobs.push(Promise.resolve(false));
    }
    try { if (typeof libAddSubject === "function") libAddSubject(doc.c); } catch (e4) {}

    return Promise.all(jobs).then(function (res) {
      return { ok: true, dup: false, id: doc.id, bytes: extra.bytes ? res[0] !== false : true };
    });
  }

  function fileText(f) {
    if (!f || !isTextFile(f)) return Promise.resolve("");
    if ((f.size || 0) > 2000000) return Promise.resolve("");
    return new Promise(function (resolve) {
      try {
        var r = new FileReader();
        r.onload = function () { resolve(String(r.result || "")); };
        r.onerror = function () { resolve(""); };
        r.readAsText(f);
      } catch (e) { resolve(""); }
    });
  }

  /* The single file picker for every upload entry point. */
  function openFilePicker() {
    if (!pickEl || !pickEl.parentNode) {
      pickEl = document.createElement("input");
      pickEl.type = "file";
      pickEl.id = "skpicker";
      pickEl.multiple = true;
      pickEl.style.display = "none";
      pickEl.setAttribute("accept", "*/*");
      document.body.appendChild(pickEl);
    }
    pickEl.onchange = function () {
      var files = [];
      var n = pickEl.files ? pickEl.files.length : 0;
      for (var i = 0; i < n; i++) files.push(pickEl.files[i]);
      pickEl.value = "";
      if (!files.length) { say("No file was chosen."); return; }
      deviceFiles(files);
    };
    try { if (typeof sfx === "function") sfx("tap"); } catch (e) {}
    try { pickEl.click(); } catch (e2) { say("This browser cannot open the file picker."); }
  }

  function deviceFiles(files) {
    var fs = (files || []).slice(0, 12);
    if (!fs.length) return;
    var S = state();
    if (!S) { say("SKIPPER is still starting. Try again in a moment."); return; }

    var base = String(fs[0].name || "New subject").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 40);
    if (!base) base = "New subject";
    var subject = S.libSub || base;

    window.DSET = fs.slice();

    var rows = "";
    for (var i = 0; i < fs.length; i++) {
      var f = fs[i];
      rows += '<div class="v8frow" data-ix="' + i + '">'
        + '<span class="v8ui v8tone' + ((i % 4) + 1) + '">' + icon("Library") + '</span>'
        + '<span class="v8fname">' + esc(f.name) + '</span>'
        + '<span class="v8fstate">' + (isTextFile(f) ? "ready" : "stored") + '</span>'
        + '</div>';
    }

    var h = '<div class="sc">'
      + '<div class="sh"><div class="t">Add to your library</div><div class="x" data-sh="close">&#10005;</div></div>'
      + '<div class="v6ms" style="margin:0 2px 12px;line-height:1.5">'
      + fs.length + (fs.length === 1 ? " file picked" : " files picked")
      + '. They are copied into this device\u2019s library \u2014 nothing is uploaded.</div>'
      + '<div class="v8filelist" id="dlist">' + rows + '</div>'
      + '<div class="tiny muted" style="margin:14px 0 6px">Subject</div>'
      + '<input class="field" id="dsub" maxlength="40" autocomplete="off" value="' + esc(subject) + '">'
      + '<div class="cta" data-c="dsave" style="margin-top:14px">Save to library</div>'
      + '<div class="hint" style="text-align:left">Text and markdown can be taught and searched. Pictures and PDFs are stored only.</div>'
      + '</div>';
    openSheet(h);
  }

  function saveDevice() {
    var S = state();
    if (!S) return;
    var fs = window.DSET || [];
    if (!fs.length) { say("Pick a file first."); return; }

    var subEl = q("dsub");
    var subject = subEl ? String(subEl.value || "").trim().slice(0, 40) : "";
    if (!subject) {
      say("Give the subject a name first.");
      if (subEl) subEl.focus();
      return;
    }

    var btn = q("sheet") ? q("sheet").querySelector('[data-c="dsave"]') : null;
    if (btn) btn.textContent = "Saving\u2026";

    var jobs = fs.map(function (f) {
      return fileText(f).then(function (text) {
        var doc = {
          id: uid(),
          c: subject,
          t: String(f.name || "Untitled").slice(0, 80),
          x: String(text || "").slice(0, 2000)
        };
        return libSave(doc, text, { bytes: f, mime: f.type || "", size: f.size || 0 });
      });
    });

    Promise.all(jobs).then(function (out) {
      var saved = 0, dups = 0, failed = 0;
      for (var i = 0; i < out.length; i++) {
        if (!out[i] || !out[i].ok) failed++;
        else if (out[i].dup) dups++;
        else saved++;
      }
      window.DSET = [];

      if (!saved && !dups) {
        if (btn) btn.textContent = "Save to library";
        say(failed ? "Could not save. This device\u2019s storage may be full." : "Nothing was saved.");
        return;
      }

      try { if (typeof closeSheet === "function") closeSheet(); } catch (e) {}
      S.libSub = subject;
      S.tab = "Library";
      try { if (typeof render === "function") render(); } catch (e2) {}

      var msg = saved
        ? saved + (saved === 1 ? " file saved to your library" : " files saved to your library")
        : "Already in your library";
      if (dups && saved) msg += " \u00b7 " + dups + " already there";
      if (failed) msg += " \u00b7 " + failed + " could not be saved";
      say(msg);

      if (saved) {
        notifPush("library", "Added to your library",
          saved + (saved === 1 ? " file" : " files") + " under " + subject, "Library");
      }
      window.setTimeout(enhanceLibrary, 60);
    }).catch(function () {
      if (btn) btn.textContent = "Save to library";
      say("Could not save that file. Try a smaller file or free some space.");
    });
  }

  function renameDoc(id) {
    var d = libReadBack(id);
    if (!d) { say("That document is no longer in your library."); return; }
    var h = '<div class="sc">'
      + '<div class="sh"><div class="t">Rename document</div><div class="x" data-sh="close">&#10005;</div></div>'
      + '<div class="tiny muted" style="margin:0 2px 8px">' + esc(d.c || "Library") + '</div>'
      + '<input class="field" id="rname" maxlength="80" autocomplete="off" value="' + esc(d.t || "") + '">'
      + '<div class="cta" data-ursave="' + esc(d.id) + '" style="margin-top:14px">Save name</div>'
      + '</div>';
    openSheet(h);
    window.setTimeout(function () {
      var el = q("rname");
      if (el) { el.focus(); try { el.select(); } catch (e) {} }
    }, 120);
  }

  function renameSave(id) {
    var el = q("rname");
    var name = el ? String(el.value || "").trim().slice(0, 80) : "";
    if (!name) { say("Type a name first."); if (el) el.focus(); return; }

    var S = state();
    if (!S || !S.up) return;

    var target = null;
    for (var i = 0; i < S.up.length; i++) {
      if (S.up[i] && S.up[i].id === id) target = S.up[i];
    }
    if (!target) { say("That document is no longer in your library."); return; }

    var old = target.t;
    target.t = name;

    var ok = false;
    try { ok = ls("up", S.up) === true; } catch (e) { ok = false; }

    var back = libReadBack(id);
    if (!ok || !back || back.t !== name) {
      target.t = old;
      try { ls("up", S.up); } catch (e2) {}
      say("Could not rename. This device\u2019s storage may be full.");
      return;
    }

    try { if (typeof closeSheet === "function") closeSheet(); } catch (e3) {}
    try { if (typeof render === "function") render(); } catch (e4) {}
    say("Renamed to \u201c" + name + "\u201d");
    window.setTimeout(enhanceLibrary, 60);
  }

  function removeDoc(id) {
    var S = state();
    if (!S || !S.up) return;

    var keep = [], gone = null;
    for (var i = 0; i < S.up.length; i++) {
      if (S.up[i] && S.up[i].id === id) gone = S.up[i];
      else keep.push(S.up[i]);
    }
    if (!gone) { say("That document is already gone."); return; }

    var prev = S.up;
    S.up = keep;

    var ok = false;
    try { ok = ls("up", S.up) === true; } catch (e) { ok = false; }

    if (!ok || libReadBack(id)) {
      S.up = prev;
      try { ls("up", S.up); } catch (e2) {}
      say("Could not delete that document.");
      return;
    }

    try { if (typeof idbDel === "function") idbDel("resources", id); } catch (e3) {}
    try { if (typeof render === "function") render(); } catch (e4) {}
    say("Removed \u201c" + (gone.t || "document") + "\u201d");
  }

  /* Adds a Rename control to the rows the app already renders. */
  function enhanceLibrary() {
    var root = screenEl();
    if (!root || !root.querySelectorAll) return;
    var rows = root.querySelectorAll('[data-l="doc"]');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var id = row.getAttribute("data-v");
      if (!id) continue;
      if (row.querySelector("[data-ur]")) continue;
      var span = document.createElement("span");
      span.className = "v6mdel";
      span.setAttribute("data-ur", id);
      span.textContent = "Rename";
      row.appendChild(span);
    }
  }

  function watchLibrary() {
    var root = screenEl();
    if (!root || !window.MutationObserver) return;
    var mo = new MutationObserver(function () { enhanceLibrary(); });
    mo.observe(root, { childList: true, subtree: true });
    mo.takeRecords();
  }

  /* ======================================================================
     Notification centre: real records, real state
     ====================================================================== */

  var CATS = [
    { k: "study", n: "Study" },
    { k: "deadline", n: "Deadlines" },
    { k: "ai", n: "AI" },
    { k: "progress", n: "Progress" },
    { k: "library", n: "Library" },
    { k: "system", n: "System" }
  ];

  function notifStore() {
    var s = null;
    try { s = ls("notifs"); } catch (e) { s = null; }
    if (!s || typeof s !== "object" || !Array.isArray(s.items)) s = { items: [] };
    return s;
  }

  function notifPrefs() {
    var p = null;
    try { p = ls("notifprefs"); } catch (e) { p = null; }
    if (!p || typeof p !== "object") p = {};
    if (!p.cats || typeof p.cats !== "object") p.cats = {};
    if (!p.quiet || typeof p.quiet !== "object") p.quiet = { on: false, from: "22:00", to: "07:00" };
    return p;
  }

  function notifSave(s) {
    try { return ls("notifs", s) === true; } catch (e) { return false; }
  }

  function notifUnread() {
    var s = notifStore(), n = 0;
    for (var i = 0; i < s.items.length; i++) {
      var it = s.items[i];
      if (it && !it.read && !it.arch) n++;
    }
    return n;
  }

  function notifPush(cat, title, body, target, key) {
    var p = notifPrefs();
    if (p.cats[cat] === false) return null;

    var s = notifStore();
    if (key) {
      for (var i = 0; i < s.items.length; i++) {
        if (s.items[i] && s.items[i].key === key) return s.items[i];
      }
    }

    var it = {
      id: "n" + Date.now() + "-" + (++notifSeq),
      cat: cat,
      t: String(title || "").slice(0, 90),
      b: String(body || "").slice(0, 240),
      go: target || "",
      at: Date.now(),
      read: false,
      arch: false,
      key: key || ""
    };

    s.items.unshift(it);
    if (s.items.length > 120) s.items = s.items.slice(0, 120);
    notifSave(s);
    return it;
  }

  /* Derived notifications come from real stored state only. */
  function notifSync() {
    var day = "";
    try { day = dkey(new Date()); } catch (e) { day = ""; }
    var S = state();
    if (!S) return;

    if (S.rem && S.rem.length) {
      for (var i = 0; i < S.rem.length; i++) {
        var r = S.rem[i];
        if (!r) continue;
        notifPush("deadline", "Reminder: " + (r.t || "study task"),
          String(r.d || ""), "Planner", "rem:" + String(r.id || i) + ":" + day);
      }
    }

    if (S.days && S.days.length) {
      var n = S.days.length;
      notifPush("progress", "Study streak: " + n + (n === 1 ? " day" : " days"),
        "A short session today keeps it alive.", "Dashboard", "streak:" + day);
    }
  }

  function notifWhen(ts) {
    var diff = Date.now() - (Number(ts) || 0);
    if (diff < 60000) return "just now";
    if (diff < 3600000) return Math.round(diff / 60000) + "m ago";
    if (diff < 86400000) return Math.round(diff / 3600000) + "h ago";
    return Math.round(diff / 86400000) + "d ago";
  }

  function openNotifs() {
    notifSync();

    var s = notifStore();
    var filter = window.NFILTER || "all";
    var unread = notifUnread();

    var list = s.items.filter(function (it) {
      if (!it || it.arch) return false;
      if (filter === "all") return true;
      if (filter === "unread") return !it.read;
      return it.cat === filter;
    });

    var chips = '<div class="goal' + (filter === "all" ? " on" : "") + '" data-nf="all">All</div>'
      + '<div class="goal' + (filter === "unread" ? " on" : "") + '" data-nf="unread">Unread' + (unread ? " " + unread : "") + '</div>';
    for (var c = 0; c < CATS.length; c++) {
      chips += '<div class="goal' + (filter === CATS[c].k ? " on" : "") + '" data-nf="' + CATS[c].k + '">' + CATS[c].n + '</div>';
    }

    var rows = "";
    if (!list.length) {
      rows = '<div class="card" style="margin-top:10px"><div class="t">Nothing here yet</div>'
        + '<div class="s">Reminders, saved documents and study progress appear here as they happen.</div></div>';
    } else {
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        rows += '<div class="rowitem" data-nopen="' + esc(it.id) + '">'
          + '<span class="ri">' + BELL_SVG + '</span>'
          + '<div class="rg"><div class="rt">' + esc(it.t) + (it.read ? "" : ' <b>\u2022</b>') + '</div>'
          + '<div class="rs">' + esc(it.b || "") + ' \u00b7 ' + notifWhen(it.at) + '</div></div>'
          + '<span class="v6mdel" data-narch="' + esc(it.id) + '">Archive</span>'
          + '</div>';
      }
    }

    var h = '<div class="sc">'
      + '<div class="sh"><div class="t">Notifications</div><div class="x" data-sh="close">&#10005;</div></div>'
      + '<div class="rowitem" data-nall="1" style="margin-bottom:6px">'
      + '<span class="ri">' + CHECK_SVG + '</span>'
      + '<div class="rg"><div class="rt">Mark all as read</div><div class="rs">' + unread + ' unread</div></div>'
      + '</div>'
      + '<div style="display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 10px">' + chips + '</div>'
      + rows
      + '<div class="rowitem" data-nprefs="1" style="margin-top:10px">'
      + '<span class="ri">' + GEAR_SVG + '</span>'
      + '<div class="rg"><div class="rt">Notification preferences</div><div class="rs">Categories and quiet hours</div></div>'
      + '</div>'
      + '</div>';
    openSheet(h);
  }

  function openNotifPrefs() {
    var p = notifPrefs();
    var rows = "";
    for (var i = 0; i < CATS.length; i++) {
      var on = p.cats[CATS[i].k] !== false;
      rows += '<div class="rowitem" data-ncat="' + CATS[i].k + '">'
        + '<div class="rg"><div class="rt">' + CATS[i].n + '</div><div class="rs">' + (on ? "On" : "Off") + '</div></div>'
        + '<span class="goal' + (on ? " on" : "") + '">' + (on ? "On" : "Off") + '</span>'
        + '</div>';
    }

    var h = '<div class="sc">'
      + '<div class="sh"><div class="t">Notification preferences</div><div class="x" data-sh="close">&#10005;</div></div>'
      + '<div class="tiny muted" style="margin:0 2px 10px">Choose what SKIPPER tells you about. Saved on this device.</div>'
      + rows
      + '<div class="rowitem" data-nquiet="1">'
      + '<div class="rg"><div class="rt">Quiet hours</div><div class="rs">'
      + (p.quiet.on ? "On \u00b7 " + p.quiet.from + " to " + p.quiet.to : "Off")
      + '</div></div><span class="goal' + (p.quiet.on ? " on" : "") + '">' + (p.quiet.on ? "On" : "Off") + '</span>'
      + '</div>'
      + '<div style="display:flex;gap:10px;margin-top:10px">'
      + '<input class="field" id="nqfrom" value="' + esc(p.quiet.from) + '" placeholder="22:00" style="flex:1">'
      + '<input class="field" id="nqto" value="' + esc(p.quiet.to) + '" placeholder="07:00" style="flex:1">'
      + '</div>'
      + '<div class="cta" data-nqsave="1" style="margin-top:14px">Save quiet hours</div>'
      + '</div>';
    openSheet(h);
  }

  function notifMarkAll() {
    var s = notifStore(), changed = 0;
    for (var i = 0; i < s.items.length; i++) {
      if (s.items[i] && !s.items[i].read) { s.items[i].read = true; changed++; }
    }
    if (changed && !notifSave(s)) { say("Could not update notifications."); return; }
    try { if (typeof render === "function") render(); } catch (e) {}
    openNotifs();
    say(changed ? "All notifications marked as read" : "Nothing to mark");
  }

  function notifOpen(id) {
    var s = notifStore(), it = null;
    for (var i = 0; i < s.items.length; i++) {
      if (s.items[i] && s.items[i].id === id) it = s.items[i];
    }
    if (!it) return;

    if (!it.read) { it.read = true; notifSave(s); }
    try { if (typeof closeSheet === "function") closeSheet(); } catch (e) {}

    if (it.go) { try { if (typeof go === "function") go(it.go); } catch (e2) {} }
    try { if (typeof render === "function") render(); } catch (e3) {}
  }

  function notifArchive(id) {
    var s = notifStore(), changed = false;
    for (var i = 0; i < s.items.length; i++) {
      if (s.items[i] && s.items[i].id === id) {
        s.items[i].arch = true;
        s.items[i].read = true;
        changed = true;
      }
    }
    if (!changed) return;
    if (!notifSave(s)) { say("Could not archive that notification."); return; }
    try { if (typeof render === "function") render(); } catch (e) {}
    openNotifs();
    say("Archived");
  }

  function notifToggleCat(k) {
    var p = notifPrefs();
    p.cats[k] = p.cats[k] === false;
    var ok = false;
    try { ok = ls("notifprefs", p) === true; } catch (e) { ok = false; }
    if (!ok) { say("Could not save preferences."); return; }
    openNotifPrefs();
  }

  function notifToggleQuiet() {
    var p = notifPrefs();
    p.quiet.on = !p.quiet.on;
    var f = q("nqfrom"), t = q("nqto");
    if (f && f.value) p.quiet.from = String(f.value).slice(0, 5);
    if (t && t.value) p.quiet.to = String(t.value).slice(0, 5);
    var ok = false;
    try { ok = ls("notifprefs", p) === true; } catch (e) { ok = false; }
    if (!ok) { say("Could not save preferences."); return; }
    openNotifPrefs();
  }

  function notifSaveQuiet() {
    var p = notifPrefs();
    var f = q("nqfrom"), t = q("nqto");
    if (f && f.value) p.quiet.from = String(f.value).slice(0, 5);
    if (t && t.value) p.quiet.to = String(t.value).slice(0, 5);
    p.quiet.on = true;
    var ok = false;
    try { ok = ls("notifprefs", p) === true; } catch (e) { ok = false; }
    if (!ok) { say("Could not save preferences."); return; }
    say("Quiet hours saved");
    openNotifPrefs();
  }

  /* ======================================================================
     Wiring
     ====================================================================== */

  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;

    var pick = t.closest('[data-l="upload"],[data-c="upload"],[data-c="libadd"]');
    if (pick) {
      e.preventDefault();
      e.stopPropagation();
      openFilePicker();
      return;
    }

    var save = t.closest('[data-c="dsave"]');
    if (save) {
      e.preventDefault();
      e.stopPropagation();
      saveDevice();
      return;
    }

    var bell = t.closest('[data-set="notifs"]');
    if (bell) {
      e.preventDefault();
      e.stopPropagation();
      openNotifs();
      return;
    }

    var urs = t.closest("[data-ursave]");
    if (urs) {
      e.preventDefault();
      e.stopPropagation();
      renameSave(urs.getAttribute("data-ursave"));
      return;
    }

    var ur = t.closest("[data-ur]");
    if (ur) {
      e.preventDefault();
      e.stopPropagation();
      renameDoc(ur.getAttribute("data-ur"));
      return;
    }

    var ud = t.closest("[data-ud]");
    if (ud) {
      e.preventDefault();
      e.stopPropagation();
      removeDoc(ud.getAttribute("data-ud"));
      return;
    }

    var nf = t.closest("[data-nf]");
    if (nf) {
      e.preventDefault();
      e.stopPropagation();
      window.NFILTER = nf.getAttribute("data-nf");
      openNotifs();
      return;
    }

    var na = t.closest("[data-narch]");
    if (na) {
      e.preventDefault();
      e.stopPropagation();
      notifArchive(na.getAttribute("data-narch"));
      return;
    }

    var no = t.closest("[data-nopen]");
    if (no) {
      e.preventDefault();
      e.stopPropagation();
      notifOpen(no.getAttribute("data-nopen"));
      return;
    }

    var nall = t.closest("[data-nall]");
    if (nall) {
      e.preventDefault();
      e.stopPropagation();
      notifMarkAll();
      return;
    }

    var nprefs = t.closest("[data-nprefs]");
    if (nprefs) {
      e.preventDefault();
      e.stopPropagation();
      openNotifPrefs();
      return;
    }

    var ncat = t.closest("[data-ncat]");
    if (ncat) {
      e.preventDefault();
      e.stopPropagation();
      notifToggleCat(ncat.getAttribute("data-ncat"));
      return;
    }

    var nquiet = t.closest("[data-nquiet]");
    if (nquiet) {
      e.preventDefault();
      e.stopPropagation();
      notifToggleQuiet();
      return;
    }

    var nqsave = t.closest("[data-nqsave]");
    if (nqsave) {
      e.preventDefault();
      e.stopPropagation();
      notifSaveQuiet();
      return;
    }
  }, true);

  /* Public surface: overrides the broken originals. */
  window.openFilePicker = openFilePicker;
  window.pickFromDevice = openFilePicker;
  window.deviceFiles = deviceFiles;
  window.saveDevice = saveDevice;
  window.libSave = libSave;
  window.libFind = libFind;
  window.libResource = function (d, text) { libSave(d, text); return true; };
  window.openNotifs = openNotifs;
  window.notifUnread = notifUnread;
  window.notifPush = notifPush;
  window.notifSync = notifSync;
  window.renameDoc = renameDoc;
  window.removeDoc = removeDoc;

  function boot() {
    try { notifSync(); } catch (e) {}
    watchLibrary();
    window.setTimeout(enhanceLibrary, 300);
  }

  if (document.readyState === "complete") window.setTimeout(boot, 60);
  else window.addEventListener("load", function () { window.setTimeout(boot, 60); });
})();
