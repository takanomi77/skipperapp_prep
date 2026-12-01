/* SKIPPER — Smart Document Workspace.
 * Real in-app reader (PDF via bundled pdf.js, text paginated), zoom, in-document
 * search, persistent highlights, reading position, and a document-aware
 * "Ask SKIPPER" panel with per-document history.
 * Reuses the app's storage (IndexedDB "skipper"/resources), notes, flashcards
 * and AI pipeline (window.SKReader.ask). Loaded after assets/skipper-reader.js.
 */
(function () {
  "use strict";
  if (window.__skWorkspace) return;
  window.__skWorkspace = true;

  var PDF_MOD = "assets/vendor/pdfjs/pdf.min.mjs";
  var PDF_WORKER = "assets/vendor/pdfjs/pdf.worker.min.mjs";
  var TEXT_PAGE = 1700;
  var pdfjs = null, pdfLoad = null;

  var S = {
    id: "", title: "", mode: "text", text: "", pdf: null,
    pages: 1, page: 1, zoom: 1, aiOpen: false, busy: false,
    chat: [], hl: [], find: "", err: ""
  };

  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function jget(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function jset(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function say(m) { try { if (typeof toast === "function") return toast(m); } catch (e) {} }
  function hlKey(id) { return "skx_hl_" + id; }
  function posKey(id) { return "skx_pos_" + id; }
  function chatKey(id) { return "skx_chat_" + id; }

  /* --------------------------------------------------------------- storage */
  function idbAll(store) {
    return new Promise(function (res) {
      try {
        var rq = indexedDB.open("skipper", 1);
        rq.onupgradeneeded = function () {
          var db = rq.result;
          if (!db.objectStoreNames.contains("resources")) db.createObjectStore("resources", { keyPath: "id" });
        };
        rq.onsuccess = function () {
          var db = rq.result;
          try {
            var g = db.transaction(store, "readonly").objectStore(store).getAll();
            g.onsuccess = function () { res(g.result || []); };
            g.onerror = function () { res([]); };
          } catch (e) { res([]); }
        };
        rq.onerror = function () { res([]); };
      } catch (e) { res([]); }
    });
  }

  function libMeta(id) {
    try {
      var up = JSON.parse(localStorage.getItem("up") || "[]");
      for (var i = 0; i < up.length; i++) if (up[i] && String(up[i].id) === String(id)) return up[i];
    } catch (e) {}
    return null;
  }

  function getDoc(id) {
    return idbAll("resources").then(function (rows) {
      var rec = null;
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].id) === String(id)) { rec = rows[i]; break; }
      }
      if (!rec) {
        var docs = (window.st && window.st.docs) || [];
        for (var j = 0; j < docs.length; j++) {
          if (String(docs[j].id) === String(id)) { rec = docs[j]; break; }
        }
      }
      var meta = libMeta(id);
      if (!rec) rec = meta;
      if (!rec) return null;
      /* The library index holds the extracted text. Merge it so documents saved
         before the storage fix still open with their content. */
      if (meta) {
        rec.t = rec.t || meta.t;
        rec.c = rec.c || meta.c;
        if (!rec.x && meta.x) rec.x = meta.x;
      }
      return rec;
    });
  }

  function toBytes(rec) {
    var b = rec.bytes || rec.data || rec.buffer;
    if (b) {
      if (b instanceof Uint8Array) return b;
      if (b instanceof ArrayBuffer) return new Uint8Array(b);
      if (b.buffer instanceof ArrayBuffer) return new Uint8Array(b.buffer);
    }
    if (typeof rec.b64 === "string" && rec.b64) {
      try {
        var bin = atob(rec.b64), u = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return u;
      } catch (e) { return null; }
    }
    return null;
  }

  function loadPdf() {
    if (!pdfLoad) {
      pdfLoad = import(PDF_MOD).then(function (m) {
        pdfjs = m;
        try { pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER; } catch (e) {}
        return m;
      });
    }
    return pdfLoad;
  }

  /* ------------------------------------------------------------------ open */
  function open(id) {
    if (S.busy) return;
    S.busy = true;
    getDoc(id).then(function (rec) {
      if (!rec) { S.busy = false; return say("That document is no longer in your library."); }
      S.id = String(rec.id);
      S.title = rec.t || "Document";
      S.chat = jget(chatKey(S.id), []);
      S.hl = jget(hlKey(S.id), []);
      S.find = "";
      S.err = "";
      var pos = jget(posKey(S.id), null);
      S.zoom = pos && pos.zoom ? pos.zoom : 1;
      S.page = pos && pos.page ? pos.page : 1;
      var mime = String(rec.mime || "");
      var isPdf = /pdf/i.test(mime) || /\.pdf$/i.test(String(rec.t || ""));
      S.mode = isPdf ? "pdf" : "text";

      if (isPdf) {
        var bytes = toBytes(rec);
        if (!bytes) {
          S.mode = "text";
          S.text = rec.x || "";
          S.pages = Math.max(1, Math.ceil(S.text.length / TEXT_PAGE));
          S.busy = false;
          if (S.page > S.pages) S.page = 1;
          return paint();
        }
        loadPdf().then(function (m) {
          return m.getDocument({ data: bytes }).promise;
        }).then(function (doc) {
          S.pdf = doc;
          S.pages = doc.numPages;
          S.busy = false;
          if (S.page > S.pages) S.page = 1;
          paint();
        }).catch(function (err) {
          S.mode = "text";
          S.text = rec.x || "";
          S.pages = Math.max(1, Math.ceil(S.text.length / TEXT_PAGE));
          S.err = "This PDF could not be rendered" + (err && err.message ? ": " + err.message : ".");
          S.busy = false;
          if (S.page > S.pages) S.page = 1;
          paint();
        });
      } else {
        S.text = rec.x || rec.text || "";
        S.pages = Math.max(1, Math.ceil(S.text.length / TEXT_PAGE));
        S.busy = false;
        if (S.page > S.pages) S.page = 1;
        paint();
      }
    });
  }

  /* ------------------------------------------------------------------- ui */
  function shell() {
    var root = document.querySelector(".skx");
    if (root) return root;
    root = el("div", "skx");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "Document workspace");
    root.innerHTML =
      '<div class="skx-top">'
      + '<button class="skx-ic" data-skx="back" aria-label="Back to library">&#8592;</button>'
      + '<div class="skx-title"></div>'
      + '<div class="skx-tools">'
      + '<div class="skx-zoom"><button data-skx="zo" aria-label="Zoom out">&#8722;</button>'
      + '<span class="skx-z">100%</span>'
      + '<button data-skx="zi" aria-label="Zoom in">+</button></div>'
      + '<input class="skx-find" placeholder="Search in document" aria-label="Search in document">'
      + '<button class="skx-b" data-skx="hl">Highlight</button>'
      + '<button class="skx-b" data-skx="ai">Ask SKIPPER</button>'
      + '</div></div>'
      + '<div class="skx-main"><section class="skx-doc" id="skx-doc" tabindex="0"></section>'
      + '<aside class="skx-ai" id="skx-ai" aria-label="Ask SKIPPER"></aside></div>'
      + '<div class="skx-foot"><button class="skx-b" data-skx="prev">Prev</button>'
      + '<span class="skx-pg"></span>'
      + '<button class="skx-b" data-skx="next">Next</button>'
      + '<span class="skx-hlc"></span></div>';
    document.body.appendChild(root);
    root.addEventListener("click", onClick);
    /* Keep the text selection alive when the Highlight button is pressed,
       otherwise mousedown collapses it before the click handler reads it. */
    root.addEventListener("mousedown", function (ev) {
      var t = ev.target;
      if (t && t.closest && t.closest('[data-skx="hl"]')) ev.preventDefault();
    });
    return root;
  }

  function paint() {
    var root = shell();
    root.querySelector(".skx-title").textContent = S.title;
    root.querySelector(".skx-z").textContent = Math.round(S.zoom * 100) + "%";
    root.querySelector(".skx-pg").textContent = "Page " + S.page + " / " + S.pages;
    root.querySelector(".skx-hlc").textContent = S.hl.length
      ? S.hl.length + (S.hl.length === 1 ? " highlight" : " highlights") : "";
    var doc = root.querySelector("#skx-doc");
    doc.innerHTML = "";
    if (S.err) doc.appendChild(el("div", "skx-err", S.err));
    if (S.mode === "pdf" && S.pdf) paintPdf(doc); else paintText(doc);
    paintChat(root.querySelector("#skx-ai"));
    root.classList.toggle("ai-open", !!S.aiOpen);
    savePos();
  }

  function paintText(doc) {
    var chunk = S.text.slice((S.page - 1) * TEXT_PAGE, S.page * TEXT_PAGE);
    var wrap = el("div", "skx-page");
    wrap.style.fontSize = (16 * S.zoom) + "px";
    String(chunk).split(/\n{2,}/).forEach(function (p) {
      wrap.appendChild(el("p", "skx-p", p));
    });
    doc.appendChild(wrap);
    applyMarks(wrap);
  }

  function paintPdf(doc) {
    var holder = el("div", "skx-page skx-page-pdf");
    doc.appendChild(holder);
    S.pdf.getPage(S.page).then(function (page) {
      var vp = page.getViewport({ scale: 1.35 * S.zoom });
      var canvas = el("canvas", "skx-canvas");
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = Math.floor(vp.width) + "px";
      canvas.style.height = Math.floor(vp.height) + "px";
      holder.appendChild(canvas);
      var ctx = canvas.getContext("2d");
      ctx.scale(dpr, dpr);
      return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
        return page.getTextContent();
      }).then(function (tc) {
        var layer = el("div", "skx-tlayer");
        layer.style.width = Math.floor(vp.width) + "px";
        layer.style.height = Math.floor(vp.height) + "px";
        tc.items.forEach(function (it) {
          if (!it.str || !it.str.trim()) return;
          var tx = pdfjs.Util.transform(vp.transform, it.transform);
          var fh = Math.hypot(tx[2], tx[3]) || 10;
          var sp = el("span", null, it.str);
          sp.style.left = tx[4] + "px";
          sp.style.top = (tx[5] - fh) + "px";
          sp.style.fontSize = fh + "px";
          sp.style.fontFamily = "sans-serif";
          layer.appendChild(sp);
        });
        holder.appendChild(layer);
        applyMarks(layer);
      });
    }).catch(function () {
      holder.appendChild(el("div", "skx-err", "This page could not be rendered."));
    });
  }

  /* ------------------------------------------------------- marks / search */
  function applyMarks(root) {
    var page = Number(S.page);
    S.hl.forEach(function (h) {
      if (Number(h.page) !== page) return;
      markInTextNodes(root, h.text, "skx-mark");
      markSpans(root, h.text, "skx-mark");
    });
    if (S.find) {
      markInTextNodes(root, S.find, "skx-hit");
      markSpans(root, S.find, "skx-hit");
    }
  }

  function markInTextNodes(root, needle, cls) {
    var n = String(needle || "").replace(/\s+/g, " ").trim();
    if (n.length < 2) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [], node;
    while ((node = walker.nextNode())) nodes.push(node);
    nodes.forEach(function (tn) {
      if (!tn.parentNode || tn.parentNode.tagName === "MARK") return;
      var txt = tn.nodeValue || "";
      var idx = txt.toLowerCase().indexOf(n.toLowerCase());
      if (idx < 0) return;
      try {
        var after = tn.splitText(idx);
        after.splitText(n.length);
        var mark = el("mark", cls, after.nodeValue);
        after.parentNode.replaceChild(mark, after);
      } catch (e) {}
    });
  }

  function markSpans(root, needle, cls) {
    var n = String(needle || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (n.length < 2) return;
    var spans = root.querySelectorAll("span");
    for (var i = 0; i < spans.length; i++) {
      var t = String(spans[i].textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (!t) continue;
      if (n.indexOf(t.slice(0, Math.min(14, t.length))) >= 0) spans[i].classList.add(cls);
    }
  }

  function doFind(q) {
    S.find = String(q || "").trim();
    if (!S.find) { paint(); return; }
    if (S.mode === "text") {
      var idx = S.text.toLowerCase().indexOf(S.find.toLowerCase());
      if (idx >= 0) S.page = Math.floor(idx / TEXT_PAGE) + 1;
      paint();
      var hits = document.querySelectorAll(".skx-hit").length;
      say(hits ? hits + (hits === 1 ? " match" : " matches") + " on this page" : "No match on this page.");
      return;
    }
    pdfFind(S.find).then(function (p) {
      if (p > 0) { S.page = p; paint(); say("Found on page " + p + "."); }
      else say("No match found in this document.");
    });
  }

  function pdfFind(q) {
    if (!S.pdf) return Promise.resolve(-1);
    var lower = q.toLowerCase(), i = 1;
    function step() {
      if (i > S.pages) return Promise.resolve(-1);
      var p = i;
      return S.pdf.getPage(p).then(function (pg) {
        return pg.getTextContent();
      }).then(function (tc) {
        var s = tc.items.map(function (x) { return x.str; }).join(" ").toLowerCase();
        if (s.indexOf(lower) >= 0) return p;
        i++;
        return step();
      }).catch(function () { i++; return step(); });
    }
    return step();
  }

  /* ----------------------------------------------------------- highlights */
  function currentSelection() {
    var sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return "";
    var doc = document.querySelector("#skx-doc");
    if (!doc) return "";
    var node = sel.getRangeAt(0).commonAncestorContainer;
    node = node.nodeType === 3 ? node.parentNode : node;
    if (!node || !doc.contains(node)) return "";
    return String(sel.toString()).replace(/\s+/g, " ").trim();
  }

  function addHighlight() {
    var text = currentSelection();
    if (!text) return say("Select some text in the document first.");
    var h = {
      id: "h" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      page: S.page, text: text, note: "", at: Date.now()
    };
    S.hl.push(h);
    if (!jset(hlKey(S.id), S.hl)) { S.hl.pop(); return say("This browser could not save the highlight."); }
    paint();
    say("Highlight saved.");
  }

  /* ----------------------------------------------------------------- chat */
  function saveChat() { jset(chatKey(S.id), S.chat); }

  function paintChat(host) {
    if (!host) return;
    host.innerHTML = "";
    var head = el("div", "skx-ai-h");
    head.innerHTML = '<div class="skx-ai-t">Ask SKIPPER</div>'
      + '<button class="skx-x" data-skx="aic" aria-label="Close assistant">&#10005;</button>';
    host.appendChild(head);

    var body = el("div", "skx-msgs");
    if (!S.chat.length) {
      body.appendChild(el("div", "skx-empty",
        "Ask anything about \u201C" + S.title + "\u201D. Answers use this document\u2019s text."));
    }
    S.chat.forEach(function (m, i) {
      var b = el("div", m.r === "u" ? "umsg" : "amsg");
      b.textContent = m.x;
      if (m.page) b.appendChild(el("div", "skx-pgref", "From page " + m.page));
      if (m.err) {
        b.classList.add("skx-bad");
        var r = el("button", "skx-b", "Retry");
        r.setAttribute("data-skx-retry", String(i));
        b.appendChild(r);
      }
      body.appendChild(b);
    });
    if (S.busy) {
      var w = el("div", "amsg");
      w.textContent = "SKIPPER is reading the document\u2026";
      body.appendChild(w);
    }
    host.appendChild(body);

    var form = el("div", "skx-ask");
    form.innerHTML = '<input class="field skx-q" placeholder="Ask about this document" '
      + 'aria-label="Ask about this document"><button class="skx-b" data-skx="send">Ask</button>';
    host.appendChild(form);
  }

  function documentContext() {
    var doc = document.querySelector("#skx-doc");
    var cur = doc ? String(doc.innerText || doc.textContent || "").replace(/\s+/g, " ").trim() : "";
    if (!cur && S.text) cur = S.text.slice((S.page - 1) * TEXT_PAGE, S.page * TEXT_PAGE);
    var out = "Page " + S.page + " of " + S.pages + ":\n" + cur.slice(0, 4000);
    if (S.mode === "text" && S.text) {
      var opening = S.text.slice(0, 1200);
      if (opening && cur.indexOf(opening.slice(0, 80)) < 0) {
        out = "Opening of the document:\n" + opening + "\n\n" + out;
      }
    }
    var sel = currentSelection();
    if (sel) out += "\n\nSELECTED PASSAGE:\n" + sel;
    return out.slice(0, 6000);
  }

  function ask(q) {
    q = String(q || "").trim();
    if (!q || S.busy) return;
    if (!window.SKReader || !window.SKReader.ask) {
      S.chat.push({ r: "a", x: "The assistant is not available right now.", err: true, at: Date.now() });
      saveChat();
      return paint();
    }
    S.chat.push({ r: "u", x: q, at: Date.now() });
    S.busy = true;
    saveChat();
    paint();

    var hist = S.chat.slice(-7, -1).map(function (m) {
      return (m.r === "u" ? "Student: " : "SKIPPER: ") + m.x;
    }).join("\n");
    var prompt = "You are SKIPPER, an academic tutor helping a student read a document.\n"
      + "Use only the document context below. If the answer is not there, say so plainly.\n"
      + "Never invent facts, quotations or page numbers.\n\n"
      + "DOCUMENT: " + S.title + "\nCONTEXT:\n" + documentContext() + "\n\n"
      + (hist ? "CONVERSATION SO FAR:\n" + hist + "\n\n" : "")
      + "QUESTION: " + q;

    window.SKReader.ask(prompt).then(function (res) {
      S.busy = false;
      if (res && res.ok) {
        S.chat.push({ r: "a", x: res.text, page: S.page, at: Date.now() });
      } else {
        S.chat.push({
          r: "a",
          x: (res && res.title ? res.title + "\n\n" : "")
            + (res && res.detail ? res.detail : "The assistant could not answer just now."),
          err: true, at: Date.now()
        });
      }
      saveChat();
      paint();
    }).catch(function () {
      S.busy = false;
      S.chat.push({
        r: "a", x: "The assistant could not be reached. Check your connection and try again.",
        err: true, at: Date.now()
      });
      saveChat();
      paint();
    });
  }

  /* -------------------------------------------------------------- controls */
  function savePos() {
    if (!S.id) return;
    jset(posKey(S.id), { page: S.page, zoom: S.zoom, at: Date.now() });
  }
  function setPage(n) {
    var p = Math.min(Math.max(1, n), S.pages || 1);
    if (p === S.page) return;
    S.page = p;
    paint();
    var d = document.querySelector("#skx-doc");
    if (d) d.scrollTop = 0;
  }
  function setZoom(z) {
    S.zoom = Math.min(2.4, Math.max(0.6, Math.round(z * 100) / 100));
    paint();
  }
  function close() {
    var root = document.querySelector(".skx");
    if (root && root.parentNode) root.parentNode.removeChild(root);
    var bar = document.querySelector(".skr-bar");
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
    try { window.getSelection().removeAllRanges(); } catch (e) {}
  }

  function onClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var retry = t.closest("[data-skx-retry]");
    if (retry) {
      var i = Number(retry.getAttribute("data-skx-retry"));
      var prev = null;
      for (var k = i - 1; k >= 0; k--) if (S.chat[k] && S.chat[k].r === "u") { prev = S.chat[k].x; break; }
      S.chat = S.chat.slice(0, i);
      if (prev) ask(prev); else paint();
      return;
    }
    var b = t.closest("[data-skx]");
    if (!b) return;
    var act = b.getAttribute("data-skx");
    e.preventDefault();
    if (act === "back") return close();
    if (act === "zi") return setZoom(S.zoom + 0.15);
    if (act === "zo") return setZoom(S.zoom - 0.15);
    if (act === "prev") return setPage(S.page - 1);
    if (act === "next") return setPage(S.page + 1);
    if (act === "hl") return addHighlight();
    if (act === "ai") { S.aiOpen = !S.aiOpen; return paint(); }
    if (act === "aic") { S.aiOpen = false; return paint(); }
    if (act === "send") {
      var inp = document.querySelector(".skx-q");
      var v = inp ? String(inp.value || "").trim() : "";
      if (inp) inp.value = "";
      return ask(v);
    }
  }

  document.addEventListener("keydown", function (e) {
    var root = document.querySelector(".skx");
    if (!root) return;
    if (e.key === "Escape") { close(); return; }
    var t = e.target;
    if (t && t.classList && t.classList.contains("skx-find") && e.key === "Enter") {
      e.preventDefault();
      return doFind(String(t.value || ""));
    }
    if (t && t.classList && t.classList.contains("skx-q") && e.key === "Enter") {
      e.preventDefault();
      var v = String(t.value || "").trim();
      t.value = "";
      return ask(v);
    }
    if ((e.key === "ArrowRight" || e.key === "ArrowLeft")
      && !/^(input|textarea|select)$/i.test((t && t.tagName) || "")) {
      setPage(S.page + (e.key === "ArrowRight" ? 1 : -1));
    }
  }, true);

  /* ------------------------------------------------------- library entry */
  function injectRows() {
    var rows = document.querySelectorAll('[data-l="doc"]');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var id = row.getAttribute("data-v");
      if (!id || row.querySelector("[data-skx-open]")) continue;
      var sp = el("span", "v6mdel", "Read");
      sp.setAttribute("data-skx-open", id);
      row.appendChild(sp);
    }
  }
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("[data-skx-open]");
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    open(b.getAttribute("data-skx-open"));
  }, true);

  /* ------------------------------------------------------------- styling */
  function injectStyle() {
    if (document.getElementById("skx-style")) return;
    var s = document.createElement("style");
    s.id = "skx-style";
    s.textContent = [
      ".skx{position:fixed;inset:0;z-index:9400;background:var(--bg,#F8FAFC);display:flex;flex-direction:column;color:var(--ink,#172B40)}",
      ".skx-top{display:flex;align-items:center;gap:8px;padding:10px 12px;background:var(--card,#fff);border-bottom:1px solid var(--line,rgba(23,43,64,.1));flex-wrap:wrap}",
      ".skx-title{font-weight:700;font-size:15px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".skx-tools{display:flex;align-items:center;gap:6px;flex-wrap:wrap}",
      ".skx-b{border:1px solid var(--line,rgba(23,43,64,.14));background:var(--card,#fff);color:inherit;border-radius:10px;padding:7px 11px;font:600 13px system-ui;cursor:pointer}",
      ".skx-b:active{transform:translateY(1px)}",
      ".skx-ic{border:0;background:transparent;font-size:19px;cursor:pointer;color:inherit;padding:2px 6px}",
      ".skx-zoom{display:flex;align-items:center;gap:4px;border:1px solid var(--line,rgba(23,43,64,.14));border-radius:10px;padding:2px 4px}",
      ".skx-zoom button{border:0;background:transparent;font-size:15px;cursor:pointer;color:inherit;width:26px}",
      ".skx-z{font:600 12px system-ui;min-width:38px;text-align:center}",
      ".skx-find{border:1px solid var(--line,rgba(23,43,64,.14));border-radius:10px;padding:7px 10px;font:13px system-ui;background:var(--track,rgba(23,43,64,.05));color:inherit;width:170px;min-width:0}",
      ".skx-main{flex:1;display:grid;grid-template-columns:minmax(0,1fr) 0;overflow:hidden}",
      ".skx.ai-open .skx-main{grid-template-columns:minmax(0,1fr) 372px}",
      ".skx-doc{overflow:auto;padding:18px 16px 60px;user-select:text;-webkit-user-select:text;background:var(--bg,#F8FAFC)}",
      ".skx-page{background:#fff;max-width:820px;margin:0 auto;padding:26px 22px;border-radius:12px;box-shadow:0 2px 14px rgba(23,43,64,.07);line-height:1.75;color:#172B40;user-select:text;-webkit-user-select:text}",
      ".skx-p{margin:0 0 14px}",
      ".skx-page,.skx-page *,.skx-page p,.skx-tlayer span{user-select:text!important;-webkit-user-select:text!important}",
      ".skx-page-pdf{position:relative;max-width:100%;padding:0;overflow:hidden;width:max-content}",
      ".skx-canvas{display:block;border-radius:8px}",
      ".skx-tlayer{position:absolute;left:0;top:0;overflow:hidden;line-height:1;user-select:text;-webkit-user-select:text}",
      ".skx-tlayer span{position:absolute;color:transparent;white-space:pre;transform-origin:0 0;user-select:text}",
      ".skx-mark{background:rgba(233,184,91,.42);border-radius:3px;color:inherit!important}",
      ".skx-hit{background:rgba(82,141,187,.35);border-radius:3px;color:inherit!important}",
      ".skx-ai{border-left:1px solid var(--line,rgba(23,43,64,.1));background:var(--card,#fff);display:none;flex-direction:column;min-width:0;overflow:hidden}",
      ".skx.ai-open .skx-ai{display:flex}",
      ".skx-ai-h{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:1px solid var(--line,rgba(23,43,64,.1))}",
      ".skx-ai-t{font:700 13.5px system-ui}",
      ".skx-x{border:0;background:transparent;font-size:15px;cursor:pointer;color:inherit}",
      ".skx-msgs{flex:1;overflow:auto;padding:10px 12px}",
      ".skx-empty{font:13px/1.6 system-ui;color:var(--muted,#64748B)}",
      ".skx-ask{display:flex;gap:6px;padding:10px 12px;border-top:1px solid var(--line,rgba(23,43,64,.1))}",
      ".skx-q{flex:1;min-width:0}",
      ".skx-pgref{font:11px system-ui;opacity:.65;margin-top:6px}",
      ".skx-bad{border-left:3px solid #C2410C}",
      ".skx-foot{display:flex;align-items:center;justify-content:center;gap:10px;padding:9px 12px;background:var(--card,#fff);border-top:1px solid var(--line,rgba(23,43,64,.1))}",
      ".skx-pg{font:600 12.5px system-ui}",
      ".skx-hlc{font:12px system-ui;color:var(--muted,#64748B)}",
      ".skx-err{padding:24px;color:#B91C1C;font:14px system-ui}",
      "@media(max-width:760px){",
      ".skx-main{grid-template-columns:minmax(0,1fr)}",
      ".skx.ai-open .skx-main{grid-template-columns:minmax(0,1fr)}",
      ".skx-ai{position:fixed;left:0;right:0;bottom:0;top:auto;height:64vh;border-left:0;border-top:1px solid var(--line,rgba(23,43,64,.12));border-radius:16px 16px 0 0;box-shadow:0 -8px 30px rgba(23,43,64,.18);z-index:9500}",
      ".skx-find{width:118px}",
      ".skx-page{padding:18px 14px;border-radius:10px}",
      ".skx-top{padding:8px}",
      "}"
    ].join("");
    document.head.appendChild(s);
  }

  injectStyle();
  setTimeout(injectRows, 600);
  setInterval(injectRows, 1500);

  window.SKWorkspace = {
    open: open,
    close: close,
    state: S,
    highlight: addHighlight,
    ask: ask,
    setPage: setPage,
    setZoom: setZoom,
    find: doFind
  };
})();
