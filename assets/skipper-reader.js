/* SKIPPER — Smart Reader toolbar (Phase 5).
   Adds a contextual glass capsule when the learner selects text, and every
   action really runs: the selected text is passed into the app's own AI
   pipeline (useAI / aiSystem) or into the real notes / flashcard stores.
   Loaded after the main application script so those functions exist. */
(function () {
  "use strict";
  if (window.__skReader) return;
  window.__skReader = true;

  var bar = null;
  var sheet = null;
  var lastText = "";

  /* ---------------------------------------------------------------- styles */
  var css = ""
    + ".skr-bar{position:fixed;z-index:9998;display:flex;gap:2px;padding:5px;border-radius:16px;"
    + "background:rgba(255,255,255,.84);backdrop-filter:blur(16px) saturate(1.35);"
    + "-webkit-backdrop-filter:blur(16px) saturate(1.35);border:1px solid rgba(82,141,187,.22);"
    + "box-shadow:0 14px 34px rgba(23,43,64,.18);max-width:min(94vw,540px);overflow-x:auto;"
    + "scrollbar-width:none;animation:skrIn .16s ease-out}"
    + ".skr-bar::-webkit-scrollbar{display:none}"
    + ":root[data-theme='dark'] .skr-bar{background:rgba(23,43,64,.88);border-color:rgba(185,217,242,.24);"
    + "box-shadow:0 14px 34px rgba(0,0,0,.4)}"
    + ".skr-bar button{appearance:none;border:0;background:transparent;color:#172B40;"
    + "font:600 12.5px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;"
    + "padding:9px 11px;border-radius:11px;cursor:pointer;white-space:nowrap}"
    + ":root[data-theme='dark'] .skr-bar button{color:#E8F3FC}"
    + ".skr-bar button:hover,.skr-bar button:focus-visible{background:rgba(82,141,187,.16);outline:none}"
    + ".skr-bar button:focus-visible{box-shadow:0 0 0 2px #528DBB inset}"
    + "@keyframes skrIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}"
    + ".skr-sheet{position:fixed;inset:0;z-index:9999;display:flex;align-items:flex-end;justify-content:center;"
    + "background:rgba(23,43,64,.3);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px)}"
    + ".skr-card{width:100%;max-width:620px;max-height:84vh;overflow:auto;background:#fff;"
    + "border-radius:22px 22px 0 0;padding:20px 20px 26px;box-shadow:0 -14px 40px rgba(23,43,64,.22);"
    + "font:400 15px/1.62 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#172B40}"
    + ":root[data-theme='dark'] .skr-card{background:#172B40;color:#E8F3FC}"
    + "@media(min-width:720px){.skr-sheet{align-items:center;padding:24px}.skr-card{border-radius:22px}}"
    + "@media (prefers-reduced-motion:reduce){.skr-bar{animation:none}}"
    + ".skr-h{display:flex;align-items:center;gap:10px;margin-bottom:12px}"
    + ".skr-h b{font-size:15.5px;letter-spacing:.2px}"
    + ".skr-x{margin-left:auto;border:0;background:transparent;font-size:22px;line-height:1;"
    + "color:#64748B;cursor:pointer;padding:2px 8px;border-radius:9px}"
    + ".skr-q{font-size:13px;color:#64748B;border-left:3px solid #B9D9F2;padding:2px 0 2px 10px;"
    + "margin-bottom:14px;max-height:100px;overflow:auto}"
    + ":root[data-theme='dark'] .skr-q{color:#9FB3C8}"
    + ".skr-out{white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere}"
    + ".skr-row{display:flex;gap:8px;margin-top:16px;flex-wrap:wrap}"
    + ".skr-btn{border:0;border-radius:12px;padding:11px 15px;font:600 13.5px/1 inherit;"
    + "cursor:pointer;background:#528DBB;color:#fff}"
    + ".skr-btn.ghost{background:rgba(82,141,187,.12);color:#172B40}"
    + ":root[data-theme='dark'] .skr-btn.ghost{color:#E8F3FC;background:rgba(185,217,242,.14)}"
    + ".skr-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#528DBB;"
    + "margin-right:7px;animation:skrPulse 1s infinite}"
    + "@keyframes skrPulse{0%,100%{opacity:.25}50%{opacity:1}}"
    + "@media (prefers-reduced-motion:reduce){.skr-dot{animation:none}}"
    + ".skr-lbl{display:block;font:600 12px/1 inherit;color:#64748B;margin:0 0 6px}"
    + ".skr-field{width:100%;box-sizing:border-box;border:1px solid rgba(82,141,187,.3);border-radius:12px;"
    + "padding:11px 12px;font:inherit;margin:0 0 12px;background:rgba(232,243,252,.55);color:inherit;resize:vertical}"
    + ".skr-field:focus{outline:none;border-color:#528DBB;box-shadow:0 0 0 3px rgba(82,141,187,.16)}";

  var style = document.createElement("style");
  style.id = "skr-style";
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);

  /* --------------------------------------------------------------- helpers */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function say(msg) {
    try {
      if (typeof toast === "function") return toast(msg);
    } catch (e) {}
    try {
      if (window.console) console.log("[SKIPPER] " + msg);
    } catch (e) {}
  }

  function repaint() {
    try {
      if (typeof render === "function") render();
    } catch (e) {}
  }

  /* ------------------------------------------------------------- selection */
  function selectionInfo() {
    var sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    var text = String(sel.toString()).replace(/\s+/g, " ").trim();
    if (text.length < 3 || text.length > 4000) return null;
    var range = sel.getRangeAt(0);
    var node = range.commonAncestorContainer;
    node = node && node.nodeType === 3 ? node.parentNode : node;
    if (!node || !node.closest) return null;
    /* never hijack typing fields or our own surfaces */
    if (node.closest("input,textarea,select,[contenteditable='true'],[contenteditable='']")) return null;
    if (node.closest(".skr-bar,.skr-sheet")) return null;
    var box = range.getBoundingClientRect();
    if (!box || (!box.width && !box.height)) return null;
    return { text: text, box: box };
  }

  function hideBar() {
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
    bar = null;
  }

  function place(box) {
    if (!bar) return;
    var w = bar.offsetWidth || 320;
    var h = bar.offsetHeight || 40;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var left = Math.min(Math.max(8, box.left + box.width / 2 - w / 2), Math.max(8, vw - w - 8));
    var top = box.top - h - 10;
    if (top < 8) top = Math.min(box.bottom + 10, vh - h - 8);
    bar.style.left = left + "px";
    bar.style.top = Math.max(8, top) + "px";
  }

  /* --------------------------------------------------------------- actions */
  var ACTIONS = [
    {
      k: "explain",
      label: "Explain",
      prompt: function (t) {
        return "Explain this passage to a student, step by step and in plain language. "
          + "Say what it means and why it matters.\n\nPassage:\n" + t;
      }
    },
    {
      k: "simplify",
      label: "Simplify",
      prompt: function (t) {
        return "Rewrite this passage in simpler words a beginner can follow. Keep the meaning. "
          + "Use short sentences.\n\nPassage:\n" + t;
      }
    },
    {
      k: "summarize",
      label: "Summarize",
      prompt: function (t) {
        return "Summarise this passage in at most five bullet points. Keep the key facts only.\n\nPassage:\n" + t;
      }
    },
    {
      k: "translate",
      label: "Translate",
      prompt: function (t) {
        return "Translate this passage. If it is already in English, translate it into the language the "
          + "learner is most likely studying in; otherwise translate it into English. Give the translation "
          + "only, then one short note about any word that is hard to translate.\n\nPassage:\n" + t;
      }
    },
    {
      k: "example",
      label: "Example",
      prompt: function (t) {
        return "Give one concrete, everyday example that makes this passage easy to understand, then a "
          + "short practice question with its answer.\n\nPassage:\n" + t;
      }
    },
    {
      k: "quiz",
      label: "Quiz",
      prompt: function (t) {
        return "Create five quiz questions from this passage, easiest first. Number them, and put the "
          + "answers at the end under the heading Answers.\n\nPassage:\n" + t;
      }
    },
    { k: "note", label: "Save note" },
    { k: "card", label: "Flashcard" }
  ];

  function showBar(info) {
    hideBar();
    lastText = info.text;
    bar = document.createElement("div");
    bar.className = "skr-bar";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Actions for the selected text");
    ACTIONS.forEach(function (a) {
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = a.label;
      b.setAttribute("data-skr-act", a.k);
      b.addEventListener("mousedown", function (ev) {
        /* keep the selection alive when the button is pressed */
        ev.preventDefault();
      });
      b.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        var text = lastText;
        hideBar();
        if (a.k === "note") return saveNote(text);
        if (a.k === "card") return flashcardSheet(text);
        return aiSheet(a, text);
      });
      bar.appendChild(b);
    });
    document.body.appendChild(bar);
    place(info.box);
  }

  /* ------------------------------------------------------------ real stores */
  function saveNote(text) {
    var st = window.st;
    if (!st || !Array.isArray(st.notes)) return say("Notes are not available right now.");
    var id = typeof uid === "function" ? uid() : "n" + Date.now() + Math.random().toString(36).slice(2, 7);
    st.notes.unshift({ id: id, x: "\u201C" + text + "\u201D" });
    var saved = typeof saveNotes === "function" ? saveNotes() : false;
    if (saved === false) {
      st.notes = st.notes.filter(function (n) { return n.id !== id; });
      return say("Could not save the note \u2014 device storage may be full.");
    }
    repaint();
    say("Saved to your notes");
  }

  /* --------------------------------------------------------------- AI call */
  function askAI(prompt) {
    return new Promise(function (resolve) {
      var sample = null;
      try {
        sample = typeof useAI === "function" ? useAI() : null;
      } catch (e) {
        sample = null;
      }
      Promise.resolve(sample).then(function (fn) {
        if (!fn || typeof fn !== "function") {
          return resolve({
            ok: false,
            title: "The AI is not set up yet",
            detail: "Open Home \u2192 AI key, paste your key, then select the text again. Nothing was sent anywhere."
          });
        }
        var sys = null;
        try {
          sys = typeof aiSystem === "function" ? aiSystem(true) : null;
        } catch (e) {}
        Promise.resolve(fn(prompt, { cache: false, system: sys, timeout: 30000 }))
          .then(function (r) {
            var out = String((r && r.text) || "").trim();
            if (!out) return resolve({ ok: false, title: "The AI returned an empty answer", detail: "Please try again in a moment." });
            resolve({ ok: true, text: out });
          })
          .catch(function (e) {
            resolve({
              ok: false,
              title: "The AI request failed",
              detail: (e && e.message) || "Check your connection, or add your AI key in Home \u2192 AI key."
            });
          });
      }).catch(function (e) {
        resolve({ ok: false, title: "The AI is not available", detail: (e && e.message) || "" });
      });
    });
  }

  /* ---------------------------------------------------------------- sheets */
  function closeSheet() {
    if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet);
    sheet = null;
    document.removeEventListener("keydown", onKey, true);
  }

  function onKey(ev) {
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeSheet();
    }
  }

  function openSheet(title, quote) {
    closeSheet();
    sheet = document.createElement("div");
    sheet.className = "skr-sheet";
    sheet.innerHTML = '<div class="skr-card" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">'
      + '<div class="skr-h"><b>' + esc(title) + '</b>'
      + '<button class="skr-x" type="button" aria-label="Close">\u00D7</button></div>'
      + (quote ? '<div class="skr-q">' + esc(quote) + '</div>' : "")
      + '<div class="skr-body"></div><div class="skr-row"></div></div>';
    document.body.appendChild(sheet);
    sheet.addEventListener("click", function (ev) {
      if (ev.target === sheet || (ev.target.closest && ev.target.closest(".skr-x"))) closeSheet();
    });
    document.addEventListener("keydown", onKey, true);
    return {
      body: sheet.querySelector(".skr-body"),
      row: sheet.querySelector(".skr-row")
    };
  }

  function addBtn(row, label, fn, ghost) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "skr-btn" + (ghost ? " ghost" : "");
    b.textContent = label;
    b.addEventListener("click", fn);
    row.appendChild(b);
    return b;
  }

  function aiSheet(action, text) {
    var ui = openSheet("SKIPPER \u00B7 " + action.label, text.slice(0, 500) + (text.length > 500 ? "\u2026" : ""));
    ui.body.innerHTML = '<div class="skr-out"><span class="skr-dot"></span>Working on it\u2026</div>';
    var out = ui.body.querySelector(".skr-out");
    askAI(action.prompt(text)).then(function (res) {
      if (!sheet) return;
      if (res.ok) {
        out.textContent = res.text;
        addBtn(ui.row, "Save as note", function () {
          saveNote(text + "\n\n" + res.text);
        });
        addBtn(ui.row, "Close", closeSheet, true);
      } else {
        out.innerHTML = "<b>" + esc(res.title) + "</b>\n\n" + esc(res.detail);
        addBtn(ui.row, "Close", closeSheet, true);
      }
    });
  }

  function flashcardSheet(text) {
    var ui = openSheet("New flashcard", "");
    ui.body.innerHTML = '<label class="skr-lbl" for="skr-f">Front</label>'
      + '<textarea id="skr-f" class="skr-field" rows="2"></textarea>'
      + '<label class="skr-lbl" for="skr-b">Back</label>'
      + '<textarea id="skr-b" class="skr-field" rows="3"></textarea>';
    var front = ui.body.querySelector("#skr-f");
    var back = ui.body.querySelector("#skr-b");
    front.value = text.slice(0, 300);
    back.value = "";
    addBtn(ui.row, "Add to deck", function () {
      var q = front.value.trim();
      var a = back.value.trim();
      if (!q || !a) return say("Fill in both sides of the card");
      var st = window.st;
      if (!st || !Array.isArray(st.cards)) return say("Flashcards are not available right now.");
      st.cards.push({ q: q, a: a });
      var saved = typeof saveDeck === "function" ? saveDeck() : false;
      if (saved === false) {
        st.cards.pop();
        return say("Could not save the card \u2014 storage may be full");
      }
      closeSheet();
      repaint();
      say("Card added to your deck");
    });
    addBtn(ui.row, "Cancel", closeSheet, true);
    setTimeout(function () {
      try { back.focus(); } catch (e) {}
    }, 60);
  }

  /* -------------------------------------------------------------- listeners */
  var timer = null;

  function check() {
    var info = selectionInfo();
    if (!info) {
      var shown = bar && bar.__shownAt ? bar.__shownAt : 0;
      if (Date.now() - shown > 600) hideBar();
      return;
    }
    if (bar && info.text === lastText) {
      place(info.box);
      return;
    }
    showBar(info);
    if (bar) bar.__shownAt = Date.now();
  }

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(check, delay || 60);
  }

  /* Capture phase: the host app may clear the selection in its own bubble-phase
     mouseup handler, so the selection has to be read before that handler runs. */
  document.addEventListener("mouseup", function (ev) {
    if (ev.target && ev.target.closest && ev.target.closest(".skr-bar,.skr-sheet")) return;
    var info = selectionInfo();
    if (info) showBar(info); else hideBar();
  }, true);
  document.addEventListener("touchend", function (ev) {
    if (ev.target && ev.target.closest && ev.target.closest(".skr-bar,.skr-sheet")) return;
    schedule(160);
  }, true);
  document.addEventListener("keyup", function (ev) {
    if (ev.key === "Escape") { hideBar(); return; }
    if (ev.shiftKey) schedule(40);
  });
  /* Selection changes also drive the capsule: this covers touch selection
     handles and selections created without a mouse, and keeps it in sync. */
  document.addEventListener("selectionchange", function () {
    schedule(80);
  }, true);
  document.addEventListener("mousedown", function (ev) {
    if (ev.target && ev.target.closest && ev.target.closest(".skr-bar,.skr-sheet")) return;
    hideBar();
  }, true);
  window.addEventListener("scroll", hideBar, true);
  window.addEventListener("resize", hideBar);

  /* small public handle so the app and its tests can drive the toolbar */
  window.SKReader = {
    open: function (kind) {
      var a = null;
      for (var i = 0; i < ACTIONS.length; i++) if (ACTIONS[i].k === kind) a = ACTIONS[i];
      if (!a || !lastText) return false;
      if (a.k === "note") saveNote(lastText);
      else if (a.k === "card") flashcardSheet(lastText);
      else aiSheet(a, lastText);
      return true;
    },
    ask: function (p) { return askAI(p); },
    selection: function () {
      return lastText;
    }
  };
})();
