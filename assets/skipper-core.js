/*!
 * SKIPPER core fixes
 *  1. Device file uploads  — one reliable picker behind every upload control.
 *  2. Statistics legibility — readable metrics in light and dark themes.
 *  3. Notification sync     — library events reach the inbox and the bell.
 *  4. First-launch onboarding — language, permissions and study goals.
 *
 * Loaded after the application script so it can wrap the existing helpers
 * instead of duplicating them.
 */
(function () {
  "use strict";
  if (window.__skCore) return;
  window.__skCore = true;

  var doc = document;

  function q(s, r) { return (r || doc).querySelector(s); }
  function qa(s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)); }
  function jget(k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function jset(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }

  function toast(msg) {
    try { if (typeof window.toast === "function") return window.toast(msg); } catch (e) { /* ignore */ }
    var el = doc.getElementById("sk-toast");
    if (!el) {
      el = doc.createElement("div");
      el.id = "sk-toast";
      el.setAttribute("role", "status");
      el.style.cssText = "position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:9999;" +
        "background:#172B40;color:#fff;padding:11px 18px;border-radius:999px;font:600 14px/1.35 system-ui,sans-serif;" +
        "box-shadow:0 10px 30px rgba(23,43,64,.28);max-width:88vw;text-align:center;transition:opacity .25s";
      doc.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = "1";
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.style.opacity = "0"; }, 2800);
  }

  /* ------------------------------------------------------------------ *
   * 1. Notifications — shared store used by the app's own inbox
   * ------------------------------------------------------------------ */
  var NKEY = "notifs";
  var nseq = 0;

  function nstore() {
    var v = jget(NKEY);
    if (Array.isArray(v)) return { items: v };
    if (v && Array.isArray(v.items)) return v;
    return { items: [] };
  }
  function nunread() {
    var n = 0;
    nstore().items.forEach(function (i) { if (i && !i.read && !i.arch) n++; });
    return n;
  }
  function npush(cat, title, body, key) {
    var s = nstore();
    if (key) {
      for (var i = 0; i < s.items.length; i++) {
        if (s.items[i] && s.items[i].key === key) return s.items[i];
      }
    }
    var it = {
      id: "n" + Date.now().toString(36) + "-" + (++nseq),
      cat: cat || "progress",
      title: String(title || "").slice(0, 90),
      body: String(body || "").slice(0, 220),
      at: Date.now(),
      read: false,
      arch: false,
      key: key || ""
    };
    s.items.unshift(it);
    s.items = s.items.slice(0, 150);
    if (!jset(NKEY, s)) return null;
    paintBell();
    try { window.dispatchEvent(new CustomEvent("sk:notifs", { detail: it })); } catch (e) { /* ignore */ }
    return it;
  }
  function paintBell() {
    var n = nunread();
    qa(".v7bell").forEach(function (b) {
      var dot = b.querySelector("i");
      if (n > 0 && !dot) { dot = doc.createElement("i"); b.appendChild(dot); }
      else if (n === 0 && dot && dot.parentNode) dot.parentNode.removeChild(dot);
      b.setAttribute("aria-label", n > 0 ? "Notifications, " + n + " unread" : "Notifications");
      b.setAttribute("title", n > 0 ? n + " unread notifications" : "Notifications");
    });
  }

  window.SKNotif = { push: npush, unread: nunread, paint: paintBell, store: nstore };

  /* A resource saved anywhere in the app raises one inbox entry. */
  if (typeof window.libResource === "function" && !window.libResource.__skWrapped) {
    var origLib = window.libResource;
    var wrappedLib = function (rec, text) {
      var out = origLib.apply(this, arguments);
      try {
        if (out && rec && rec.t) {
          npush("progress", "Saved to your Library",
            "\u201C" + String(rec.t).slice(0, 64) + "\u201D is ready to open.",
            "lib:" + (rec.id || rec.t));
        }
      } catch (e) { /* ignore */ }
      return out;
    };
    wrappedLib.__skWrapped = true;
    window.libResource = wrappedLib;
  }

  window.addEventListener("storage", function (e) {
    if (e.key === NKEY) paintBell();
  });
  setInterval(paintBell, 4000);

  /* ------------------------------------------------------------------ *
   * 2. Device file uploads
   * ------------------------------------------------------------------ */
  var pick = null;

  function picker() {
    if (!pick || !pick.parentNode) {
      pick = doc.createElement("input");
      pick.type = "file";
      pick.id = "sk-pick";
      pick.multiple = true;
      pick.setAttribute("accept", "*/*");
      pick.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
      pick.addEventListener("change", function () {
        var files = Array.prototype.slice.call(pick.files || []);
        pick.value = "";
        if (files.length) accept(files);
      });
      doc.body.appendChild(pick);
    }
    return pick;
  }

  function readText(file) {
    return new Promise(function (res) {
      try {
        var r = new FileReader();
        r.onload = function () { res(String(r.result || "")); };
        r.onerror = function () { res(""); };
        r.readAsText(file);
      } catch (e) { res(""); }
    });
  }

  function fallbackSave(files) {
    var queue = files.slice(0, 10), added = 0, failed = 0;

    function next() {
      if (!queue.length) {
        if (added) {
          toast(added === 1 ? "Saved to your Library" : added + " files saved to your Library");
          npush("progress", "Saved to your Library",
            added === 1 ? "Your file is ready to open." : added + " files are ready to open.",
            "lib:batch:" + Math.floor(Date.now() / 5000));
        } else if (failed) {
          toast("Could not save the file \u2014 browser storage may be full.");
        }
        return;
      }
      var f = queue.shift();
      var name = String(f.name || "File").replace(/\.[^.]+$/, "").slice(0, 70) || "Untitled";
      var isText = /^text\//.test(f.type || "") || /\.(txt|md|srt|vtt|csv|json)$/i.test(f.name || "");
      var rec = {
        id: (typeof window.uid === "function" ? window.uid()
          : "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
        c: "Unsorted",
        t: name,
        x: ""
      };
      var finish = function (text) {
        rec.x = text || "";
        var ok = false;
        try { ok = typeof window.libResource === "function" ? !!window.libResource(rec, text || "") : false; } catch (e) { ok = false; }
        if (ok) added++; else failed++;
        setTimeout(next, 40);
      };
      if (isText && f.size < 4 * 1024 * 1024) readText(f).then(finish);
      else finish("");
    }
    next();
  }

  function accept(files) {
    files = files.slice(0, 10);
    if (!files.length) { toast("No file was selected."); return; }

    if (files.length === 1 && typeof window.openUploadSheet === "function") {
      try { window.openUploadSheet(files[0]); return; } catch (e) { /* fall through */ }
    }
    try {
      if (typeof window.deviceFiles === "function") { window.deviceFiles(files); return; }
    } catch (e) { /* fall through */ }
    fallbackSave(files);
  }

  /* Every upload control opens the same picker, exactly once. */
  var UPLOAD_SEL = '[data-l="upload"],[data-c="upload"],[data-set="upload"],[data-act="upload"]';

  doc.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest(UPLOAD_SEL) : null;
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    var el = picker();
    el.setAttribute("accept", t.getAttribute("data-kind") || "*/*");
    try { el.click(); } catch (err) { toast("This browser cannot open the file picker."); }
  }, true);

  /* If a file arrives through an input the app created itself and the app's
     own handler did nothing, finish the job here instead of losing the file. */
  doc.addEventListener("change", function (e) {
    var el = e.target;
    if (!el || el.type !== "file" || el.id === "sk-pick") return;
    if (!el.files || !el.files.length) return;
    if (el.__skSeen) return;
    el.__skSeen = true;
    setTimeout(function () { el.__skSeen = false; }, 900);
    var files = Array.prototype.slice.call(el.files);
    setTimeout(function () {
      var sheet = doc.getElementById("sheet");
      if (sheet && sheet.classList.contains("on")) return;
      accept(files);
    }, 320);
  }, true);

  /* ------------------------------------------------------------------ *
   * 3. Readable statistics
   * ------------------------------------------------------------------ */
  var css = doc.createElement("style");
  css.id = "sk-core-css";
  css.textContent = [
    /* the gauge number (.v8gcent b) and subject names (.v8pn) must be solid
       ink: no transparent fill, no clipped gradient that renders invisible */
    "html body .v8gcent b,html body .v8prow .v8pn,html body .v8statv,html body .v8gnum{" +
    "color:#0F2733!important;-webkit-text-fill-color:#0F2733!important;" +
    "background-image:none!important;background-clip:border-box!important;" +
    "-webkit-background-clip:border-box!important;opacity:1!important;text-shadow:none!important}",
    /* supporting labels: secondary but always above 4.5:1 on the surface */
    "html body .v8gcent span,html body .v8chartcap,html body .v8empty," +
    "html body .v8statl,html body .v8gl,html body .v8note,html body .v8sub{" +
    "color:#42566B!important;-webkit-text-fill-color:#42566B!important;" +
    "background-image:none!important;opacity:1!important}",
    "html body .v8gdelta{color:#0F7A4F!important;-webkit-text-fill-color:#0F7A4F!important}",
    "html body .v8gdelta.down,html body .v8gdelta.neg{color:#B4413A!important;-webkit-text-fill-color:#B4413A!important}",
    /* dark theme: same elements, light ink instead of washed-out grey */
    'html[data-theme="dark"] body .v8gcent b,html[data-theme="dark"] body .v8prow .v8pn{' +
    "color:#F2F8FC!important;-webkit-text-fill-color:#F2F8FC!important}",
    'html[data-theme="dark"] body .v8gcent span,html[data-theme="dark"] body .v8chartcap,' +
    'html[data-theme="dark"] body .v8empty,html[data-theme="dark"] body .v8gl,' +
    'html[data-theme="dark"] body .v8note,html[data-theme="dark"] body .v8sub{' +
    "color:#C3D6E4!important;-webkit-text-fill-color:#C3D6E4!important}",
    'html[data-theme="dark"] body .v8gdelta{color:#7BE0AE!important;-webkit-text-fill-color:#7BE0AE!important}',
    /* gauge track stays visible on both themes */
    "html body{--track:rgba(23,43,64,.14)}",
    'html[data-theme="dark"] body{--track:rgba(255,255,255,.22)}',
    /* onboarding additions */
    ".skperm{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;" +
      "border-radius:16px;background:rgba(255,255,255,.62);border:1px solid rgba(23,43,64,.10);cursor:pointer}",
    ".skpst{font:600 12px/1 system-ui,sans-serif;color:#528DBB;white-space:nowrap}",
    '.skpst[data-v="granted"]{color:#0F7A4F}',
    '.skpst[data-v="denied"]{color:#B4413A}',
    "#ob .skgoals{display:flex;flex-wrap:wrap;gap:9px;margin-top:14px}",
    "#ob .skgoal{padding:11px 16px;border-radius:999px;border:1px solid rgba(23,43,64,.14);background:#fff;" +
      "color:#172B40;font:600 14px/1 system-ui,sans-serif;cursor:pointer;min-height:44px;display:flex;align-items:center}",
    "#ob .skgoal.on{background:#172B40;color:#fff;border-color:#172B40}",
    "#ob .sklegal{margin-top:14px;font:400 12px/1.5 system-ui,sans-serif;color:#64748B}"
  ].join("\n");
  doc.head.appendChild(css);

  /* ------------------------------------------------------------------ *
   * 4. First-launch onboarding: language, permissions, study goals
   * ------------------------------------------------------------------ */
  var OBN = "sk.core.onboard";
  function obd() { return jget(OBN) || {}; }
  function obsave(p) {
    var d = obd();
    for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) d[k] = p[k];
    return jset(OBN, d);
  }
  function needed() {
    try { if (typeof window.obNeeded === "function") return !!window.obNeeded(); } catch (e) { /* ignore */ }
    var el = doc.getElementById("ob");
    return !!(el && el.classList.contains("on"));
  }
  function stepNow() { return (window.OB && typeof window.OB.step === "number") ? window.OB.step : 0; }

  var LANGS = [["en", "English"], ["ru", "\u0420\u0443\u0441\u0441\u043A\u0438\u0439"], ["uz", "O\u02BBzbekcha"]];
  var GOALS = [
    ["exams", "Prepare for exams"],
    ["understand", "Understand difficult topics"],
    ["skill", "Learn a new skill"],
    ["grades", "Improve my grades"],
    ["habits", "Build study habits"],
    ["explore", "Explore new subjects"]
  ];

  function permLabel(v) {
    return v === "granted" ? "Allowed" : v === "denied" ? "Blocked" : "Tap to allow";
  }
  function permAttr(v) { return v === "granted" ? "granted" : v === "denied" ? "denied" : "ask"; }

  function extraHtml(step) {
    var d = obd();
    var head = '<div style="display:flex;align-items:center;gap:8px;font:700 12px/1 system-ui,sans-serif;' +
      'letter-spacing:.08em;text-transform:uppercase;color:#528DBB;margin-bottom:18px">' +
      (step === 6 ? "Step 1 of 2" : "Step 2 of 2") + "</div>";

    if (step === 6) {
      return head +
        '<h1 class="obh">Choose your language</h1>' +
        '<p class="obp">SKIPPER will talk to you in this language. You can change it later in Settings.</p>' +
        '<div class="skgoals" id="sklangs">' + LANGS.map(function (l) {
          return '<div class="skgoal' + ((d.lang || "en") === l[0] ? " on" : "") +
            '" data-sklang="' + l[0] + '" role="button" tabindex="0">' + l[1] + "</div>";
        }).join("") + "</div>" +
        '<h2 class="obh" style="font-size:20px;margin-top:26px">Permissions</h2>' +
        '<p class="obp">Both are optional \u2014 SKIPPER works without them.</p>' +
        '<div style="display:grid;gap:10px">' +
          '<div class="skperm" data-skperm="notifications" role="button" tabindex="0">' +
            "<div><b>Study reminders</b><div style=\"font:400 12px/1.5 system-ui,sans-serif;color:#64748B\">" +
            "A gentle nudge when a task or deadline is due.</div></div>" +
            '<span class="skpst" data-v="' + permAttr(d.notifications) + '">' + permLabel(d.notifications) + "</span></div>" +
          '<div class="skperm" data-skperm="microphone" role="button" tabindex="0">' +
            "<div><b>Microphone</b><div style=\"font:400 12px/1.5 system-ui,sans-serif;color:#64748B\">" +
            "Only used when you tap the mic to speak a question.</div></div>" +
            '<span class="skpst" data-v="' + permAttr(d.microphone) + '">' + permLabel(d.microphone) + "</span></div>" +
        "</div>" +
        '<div class="sklegal">Your documents stay on this device. Nothing is uploaded unless you ask SKIPPER a question.</div>' +
        '<div class="obcta" data-skob="next" role="button" tabindex="0">Continue</div>' +
        '<div class="oblink" data-skob="skip" role="button" tabindex="0">Skip for now</div>';
    }

    return head +
      '<h1 class="obh">What are you working towards?</h1>' +
      '<p class="obp">Pick anything that fits. This shapes your dashboard and what SKIPPER suggests next.</p>' +
      '<div class="skgoals" id="skgoals">' + GOALS.map(function (g) {
        var on = (d.goals || []).indexOf(g[0]) >= 0;
        return '<div class="skgoal' + (on ? " on" : "") + '" data-skgoal="' + g[0] +
          '" role="button" tabindex="0">' + g[1] + "</div>";
      }).join("") + "</div>" +
      '<div class="obcta" data-skob="finish" role="button" tabindex="0">Start learning</div>' +
      '<div class="oblink" data-skob="back" role="button" tabindex="0">Back</div>';
  }

  function askPerm(kind) {
    if (kind === "notifications") {
      if (!("Notification" in window)) { toast("This browser cannot show notifications."); return; }
      var done = function (p) { obsave({ notifications: p }); window.obPaint(); };
      try {
        var r = Notification.requestPermission(done);
        if (r && typeof r.then === "function") r.then(done);
      } catch (e) { toast("Could not request notification permission."); }
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      obsave({ microphone: "denied" });
      window.obPaint();
      toast("This browser cannot use the microphone.");
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* ignore */ }
      obsave({ microphone: "granted" });
      window.obPaint();
    }).catch(function () {
      obsave({ microphone: "denied" });
      window.obPaint();
      toast("Microphone permission was declined \u2014 you can enable it later.");
    });
  }

  function wireExtra(el) {
    /* Paint happens on every step change; attach the delegated handler only once
       so a single tap is never handled twice (which cancelled goal selections). */
    if (el.__skWired) return;
    el.__skWired = true;
    el.addEventListener("click", function (e) {
      var t = e.target && e.target.closest ? e.target.closest("[data-sklang],[data-skperm],[data-skgoal],[data-skob]") : null;
      if (!t) return;

      if (t.hasAttribute("data-sklang")) {
        var code = t.getAttribute("data-sklang");
        obsave({ lang: code });
        try { localStorage.setItem("lang", code); } catch (err) { /* ignore */ }
        try { if (typeof window.setLang === "function") window.setLang(code); } catch (err) { /* ignore */ }
        try { doc.documentElement.setAttribute("lang", code); } catch (err) { /* ignore */ }
        try { window.dispatchEvent(new CustomEvent("sk:lang", { detail: code })); } catch (err) { /* ignore */ }
        window.obPaint();
        return;
      }
      if (t.hasAttribute("data-skperm")) {
        askPerm(t.getAttribute("data-skperm"));
        return;
      }
      if (t.hasAttribute("data-skgoal")) {
        var g = t.getAttribute("data-skgoal");
        var d = obd();
        var list = Array.isArray(d.goals) ? d.goals.slice() : [];
        var at = list.indexOf(g);
        if (at >= 0) list.splice(at, 1); else list.push(g);
        obsave({ goals: list });
        t.classList.toggle("on", list.indexOf(g) >= 0);
        return;
      }
      var act = t.getAttribute("data-skob");
      if (act === "next") { window.obStep(7); return; }
      if (act === "back") { window.obStep(6); return; }
      if (act === "skip") { obsave({ skipped: true }); window.obDone(); return; }
      if (act === "finish") { window.obDone(); return; }
    });
  }

  var oPaint = window.obPaint, oStep = window.obStep, oDone = window.obDone;
  var extra = false;

  window.obPaint = function () {
    if (!extra) return typeof oPaint === "function" ? oPaint.apply(this, arguments) : undefined;
    var el = doc.getElementById("ob");
    if (!el) return;
    el.innerHTML = extraHtml(stepNow());
    wireExtra(el);
    /* The app's own language dialog (#lang, z-index 340) opens on first launch and
       otherwise sits on top of these steps and swallows every tap. Close it and lift
       the onboarding above it so the flow is genuinely usable and modal. */
    var langDlg = doc.getElementById("lang");
    if (langDlg && langDlg.classList.contains("on")) langDlg.classList.remove("on");
    el.style.zIndex = "400";
    var saved = "";
    try {
      saved = localStorage.getItem("lang") || "";
      /* The app stores the language as a JSON string, e.g. "en" (with quotes). */
      if (saved.charAt(0) === '"') {
        try { saved = JSON.parse(saved); } catch (e2) { saved = saved.replace(/["']/g, ""); }
      }
    } catch (e) { saved = ""; }
    if (saved && /^[A-Za-z0-9_-]+$/.test(saved)) {
      var cur = el.querySelector('[data-sklang="' + saved + '"]');
      if (cur) cur.classList.add("on");
    }
  };

  window.obStep = function (n) {
    var s = Math.max(0, Math.min(7, Number(n) || 0));
    if (s > 5) {
      extra = true;
      if (window.OB) window.OB.step = s;
      window.obPaint();
      var el = doc.getElementById("ob");
      if (el) el.scrollTop = 0;
      return;
    }
    return typeof oStep === "function" ? oStep.apply(this, arguments) : undefined;
  };

  window.obDone = function () {
    if (!extra && needed()) { extra = true; window.obStep(6); return; }
    return typeof oDone === "function" ? oDone.apply(this, arguments) : undefined;
  };

  /* Kick in on first launch, after the app has drawn its own onboarding. */
  function boot() {
    paintBell();
    try {
      if (typeof window.obStart === "function" && needed()) {
        var el = doc.getElementById("ob");
        if (el && el.classList.contains("on")) {
          var s = stepNow();
          if (s > 5) window.obPaint();
        }
      }
    } catch (e) { /* ignore */ }
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
