/* SKIPPER — Study profile & personalized dashboard (Phase 4).
 *
 * The onboarding already asks who you are, your level, your name and your
 * subjects, and it gates the app behind privacy consent. What it never asked
 * was the three things that actually change what SKIPPER recommends: your
 * main goal, how long you can study each day, and what gets in your way.
 *
 * This module adds those three questions (in Settings, and through a prompt
 * card on the dashboard), persists the answers, and then uses them to:
 *   - put one concrete "today's focus" action on the Home dashboard,
 *   - add the same context to the tutor's system prompt so explanations and
 *     recommendations match the student's real situation.
 *
 * Everything is additive: no existing markup, storage key or function is
 * replaced, and every action uses the app's own navigation attributes.
 */
(function () {
  "use strict";

  var KEY = "studyg";

  var GOALS = [
    { id: "exam", label: "Prepare for exams", act: "Start an exam drill", l: "tab", v: "Practice", title: "Exam drill" },
    { id: "understand", label: "Understand difficult topics", act: "Open a material", l: "tab", v: "Library", title: "Explain a hard passage" },
    { id: "skill", label: "Learn a new skill", act: "Practise now", l: "tab", v: "Practice", title: "Practise a new skill" },
    { id: "grades", label: "Improve my grades", act: "Review a weak topic", l: "tab", v: "Practice", title: "Fix a weak topic" },
    { id: "habits", label: "Build study habits", act: "Plan a block", l: "tab", v: "Planner", title: "Plan today's block" },
    { id: "explore", label: "Explore new subjects", act: "Browse the library", l: "tab", v: "Library", title: "Explore something new" }
  ];

  var TIMES = [
    { id: "15", label: "15–30 min", mins: 20 },
    { id: "30", label: "30–60 min", mins: 45 },
    { id: "60", label: "1–2 hours", mins: 90 },
    { id: "120", label: "2+ hours", mins: 120 },
    { id: "var", label: "It varies", mins: 30 }
  ];

  var CHALLENGES = [
    { id: "complex", label: "Understanding complex topics", tip: "Start from the simplest explanation, then add one layer at a time." },
    { id: "memory", label: "Remembering information", tip: "End the block with three quick flashcards while it is still fresh." },
    { id: "focus", label: "Staying focused", tip: "One short block, phone away — SKIPPER keeps the rest for later." },
    { id: "start", label: "Knowing where to start", tip: "Begin with the smallest first step: open one material." },
    { id: "exams", label: "Preparing for exams", tip: "Work backwards from the exam date in the Planner." }
  ];

  function find(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function cfg() {
    var c = null;
    try { c = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { c = null; }
    if (!c || typeof c !== "object") c = {};
    return {
      goal: c.goal || "",
      time: c.time || "",
      challenge: c.challenge || "",
      at: c.at || 0
    };
  }

  function set(patch) {
    var c = cfg();
    Object.keys(patch || {}).forEach(function (k) { c[k] = patch[k]; });
    c.at = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) {}
    /* Mirror into the account record so the profile stays in one place. */
    try {
      if (typeof window.acctSet === "function") {
        window.acctSet({ studyGoal: c.goal, studyTime: c.time, studyChallenge: c.challenge });
      }
    } catch (e) {}
    return c;
  }

  function complete() {
    var c = cfg();
    return !!(c.goal && c.time && c.challenge);
  }

  /* ---- what the dashboard shows -------------------------------------- */

  function focusPlan() {
    var c = cfg();
    if (!complete()) return null;
    var g = find(GOALS, c.goal), t = find(TIMES, c.time), ch = find(CHALLENGES, c.challenge);
    if (!g || !t || !ch) return null;
    return {
      title: g.title,
      action: g.act,
      l: g.l,
      v: g.v,
      line: "A " + t.mins + "-minute block fits what you told us. " + ch.tip
    };
  }

  var CSS = ""
    + ".skg-card{display:flex;gap:13px;align-items:flex-start;box-sizing:border-box;max-width:100%;"
    + "background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px 15px;margin:0 0 14px}"
    + ".skg-ico{flex:0 0 auto;width:38px;height:38px;border-radius:12px;display:flex;align-items:center;justify-content:center;"
    + "background:var(--sky,#DDEAFB);color:var(--skyInk,#2A63A0);font-size:17px}"
    + ".skg-body{min-width:0;flex:1}"
    + ".skg-k{font-size:11px;letter-spacing:.09em;text-transform:uppercase;color:var(--mut);font-weight:700}"
    + ".skg-t{font-size:15px;font-weight:700;color:var(--ink);margin:2px 0 3px;line-height:1.3}"
    + ".skg-l{font-size:12.8px;line-height:1.5;color:var(--mut);overflow-wrap:anywhere}"
    + ".skg-act{display:inline-flex;align-items:center;gap:6px;margin-top:10px;background:var(--accent);color:#fff;"
    + "border-radius:999px;padding:8px 14px;font-size:12.8px;font-weight:700;cursor:pointer;max-width:100%}"
    + ".skg-sheet{position:fixed;inset:0;z-index:9998;display:flex;align-items:flex-end;justify-content:center;"
    + "background:rgba(18,24,33,.42);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);padding:0}"
    + ".skg-panel{background:var(--card);width:100%;max-width:560px;max-height:90vh;overflow:auto;box-sizing:border-box;"
    + "border-radius:20px 20px 0 0;padding:20px 18px 22px;border:1px solid var(--line)}"
    + ".skg-h{display:flex;align-items:center;justify-content:space-between;gap:12px}"
    + ".skg-h b{font-size:16px;color:var(--ink)}"
    + ".skg-x{width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;"
    + "background:var(--bg2);color:var(--mut);cursor:pointer;font-size:14px;flex:0 0 auto}"
    + ".skg-sub{font-size:12.8px;line-height:1.55;color:var(--mut);margin:8px 0 16px}"
    + ".skg-q{font-size:12.5px;font-weight:700;color:var(--ink);margin:14px 0 8px}"
    + ".skg-chips{display:flex;flex-wrap:wrap;gap:8px}"
    + ".skg-chip{font-size:12.5px;padding:8px 12px;border-radius:999px;border:1px solid var(--line);"
    + "background:var(--bg2);color:var(--ink);cursor:pointer;line-height:1.2;max-width:100%;box-sizing:border-box}"
    + ".skg-chip.on{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}"
    + ".skg-done{margin-top:20px;background:var(--accent);color:#fff;border-radius:14px;padding:13px;"
    + "text-align:center;font-weight:700;font-size:13.5px;cursor:pointer}"
    + ".skg-entry{display:flex;align-items:center;gap:12px;box-sizing:border-box;max-width:100%;"
    + "background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px 15px;margin:12px 0;cursor:pointer}"
    + ".skg-entry .skg-body{flex:1;min-width:0}"
    + "@media(min-width:720px){.skg-sheet{align-items:center;padding:24px}.skg-panel{border-radius:20px}}"
    + "@media(max-width:420px){.skg-card{padding:12px}.skg-ico{width:34px;height:34px}}";

  function style() {
    if (document.getElementById("skg-css")) return;
    var s = document.createElement("style");
    s.id = "skg-css";
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---- dashboard card ------------------------------------------------ */

  function card() {
    var p = focusPlan();
    if (!p) {
      return '<div class="skg-card" id="skg-card">'
        + '<span class="skg-ico">◎</span>'
        + '<div class="skg-body"><div class="skg-k">Study profile</div>'
        + '<div class="skg-t">Make SKIPPER yours</div>'
        + '<div class="skg-l">Three quick answers and your daily plan, recommendations and explanations adapt to you.</div>'
        + '<span class="skg-act" data-skg="open" role="button">Set up in 20 seconds</span></div></div>';
    }
    return '<div class="skg-card" id="skg-card">'
      + '<span class="skg-ico">◈</span>'
      + '<div class="skg-body"><div class="skg-k">Today\u2019s focus</div>'
      + '<div class="skg-t">' + esc(p.title) + '</div>'
      + '<div class="skg-l">' + esc(p.line) + '</div>'
      + '<span class="skg-act" data-l="' + esc(p.l) + '" data-v="' + esc(p.v) + '" role="button">'
      + esc(p.action) + '</span></div></div>';
  }

  /* ---- settings entry ------------------------------------------------ */

  function settingsEntry() {
    var c = cfg();
    var g = find(GOALS, c.goal), t = find(TIMES, c.time);
    var line = complete()
      ? (g.label + " \u00b7 " + t.label)
      : "Goal, daily time and biggest challenge";
    return '<div class="skg-entry" id="skg-entry" data-skg="open" role="button">'
      + '<span class="skg-ico">◎</span>'
      + '<div class="skg-body"><div class="skg-t" style="margin:0">Study profile</div>'
      + '<div class="skg-l">' + esc(line) + '</div></div>'
      + '<span class="skg-x" aria-hidden="true">›</span></div>';
  }

  function injectSettings() {
    if (document.getElementById("skg-entry")) return;
    var anchor = document.getElementById("skxa-entry");
    if (anchor && anchor.parentNode) {
      anchor.parentNode.insertBefore(range(settingsEntry()), anchor.nextSibling);
      return;
    }
    var heads = document.querySelectorAll("h2,h3,.h2,.sec");
    for (var i = 0; i < heads.length; i++) {
      if (/appearance/i.test(heads[i].textContent || "")) {
        var host = heads[i].nextElementSibling || heads[i];
        if (host && host.parentNode) {
          host.parentNode.insertBefore(range(settingsEntry()), host.nextSibling);
          return;
        }
      }
    }
  }

  function range(html) {
    var t = document.createElement("div");
    t.innerHTML = html;
    return t.firstChild;
  }

  /* ---- panel --------------------------------------------------------- */

  function chips(list, field, current) {
    return list.map(function (o) {
      var on = current === o.id ? " on" : "";
      return '<span class="skg-chip' + on + '" data-skg="pick" data-field="' + field + '" data-v="' + esc(o.id) + '"'
        + ' role="button" aria-pressed="' + (on ? "true" : "false") + '">' + esc(o.label) + '</span>';
    }).join("");
  }

  function paint() {
    var c = cfg();
    var host = document.getElementById("skg-sheet");
    if (!host) return;
    host.innerHTML = '<div class="skg-panel" role="dialog" aria-modal="true" aria-label="Study profile">'
      + '<div class="skg-h"><b>Your study profile</b><span class="skg-x" data-skg="close" role="button" aria-label="Close">✕</span></div>'
      + '<p class="skg-sub">Three quick answers. SKIPPER uses them for your daily plan and to pitch explanations at the right level. Change them any time.</p>'
      + '<div class="skg-q">What is your main learning goal?</div>'
      + '<div class="skg-chips">' + chips(GOALS, "goal", c.goal) + '</div>'
      + '<div class="skg-q">How long can you study each day?</div>'
      + '<div class="skg-chips">' + chips(TIMES, "time", c.time) + '</div>'
      + '<div class="skg-q">What is your biggest challenge?</div>'
      + '<div class="skg-chips">' + chips(CHALLENGES, "challenge", c.challenge) + '</div>'
      + '<div class="skg-done" data-skg="close" role="button">' + (complete() ? "Done" : "Save for later") + '</div>'
      + '</div>';
  }

  function openPanel() {
    style();
    if (document.getElementById("skg-sheet")) { paint(); return; }
    var host = document.createElement("div");
    host.className = "skg-sheet";
    host.id = "skg-sheet";
    document.body.appendChild(host);
    paint();
    host.addEventListener("click", function (ev) {
      if (ev.target === host) closePanel();
    });
  }

  function closePanel() {
    var host = document.getElementById("skg-sheet");
    if (host && host.parentNode) host.parentNode.removeChild(host);
    try { if (typeof window.render === "function") window.render(); } catch (e) {}
  }

  function refreshCards() {
    var old = document.getElementById("skg-card");
    if (old && old.parentNode) old.parentNode.replaceChild(range(card()), old);
    var entry = document.getElementById("skg-entry");
    if (entry && entry.parentNode) entry.parentNode.replaceChild(range(settingsEntry()), entry);
  }

  document.addEventListener("click", function (ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest("[data-skg]") : null;
    if (!el) return;
    var k = el.getAttribute("data-skg");
    if (k === "open") { ev.preventDefault(); openPanel(); return; }
    if (k === "close") { ev.preventDefault(); closePanel(); return; }
    if (k === "pick") {
      ev.preventDefault();
      var field = el.getAttribute("data-field");
      var v = el.getAttribute("data-v");
      var patch = {};
      patch[field] = (cfg()[field] === v) ? "" : v;
      set(patch);
      paint();
      refreshCards();
    }
  }, true);

  /* ---- tutor personalization ----------------------------------------- */

  function aiContext() {
    var c = cfg();
    if (!complete()) return "";
    var g = find(GOALS, c.goal), t = find(TIMES, c.time), ch = find(CHALLENGES, c.challenge);
    if (!g || !t || !ch) return "";
    return " The student's main goal is: " + g.label + ". They can usually study for about " + t.mins
      + " minutes a day. Their biggest challenge is: " + ch.label + ". Keep answers within that study budget, "
      + "and when they ask what to do next, recommend something that fits that goal and challenge.";
  }

  function boot() {
    style();
    try {
      var baseHome = window.homeHtml;
      if (typeof baseHome === "function" && !baseHome.__skg) {
        var wrapped = function () {
          var out = baseHome.apply(this, arguments);
          try { return card() + out; } catch (e) { return out; }
        };
        wrapped.__skg = true;
        window.homeHtml = wrapped;
      }
    } catch (e) {}
    try {
      var baseSys = window.aiSystem;
      if (typeof baseSys === "function" && !baseSys.__skg) {
        var wrappedSys = function () {
          var out = baseSys.apply(this, arguments);
          try { return String(out) + aiContext(); } catch (e) { return out; }
        };
        wrappedSys.__skg = true;
        window.aiSystem = wrappedSys;
      }
    } catch (e) {}
    try {
      var baseRender = window.render;
      if (typeof baseRender === "function" && !baseRender.__skg) {
        var wrappedRender = function () {
          var r = baseRender.apply(this, arguments);
          try {
            if (window.st && window.st.tab === "Settings") injectSettings();
          } catch (e) {}
          return r;
        };
        wrappedRender.__skg = true;
        window.render = wrappedRender;
      }
    } catch (e) {}
  }

  window.SKGoals = {
    cfg: cfg,
    set: set,
    complete: complete,
    card: card,
    focusPlan: focusPlan,
    aiContext: aiContext,
    open: openPanel,
    close: closePanel
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
