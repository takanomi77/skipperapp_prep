/* SKIPPER · Intelligent learning recommendations.
   Uses the learner's real state: study goal / time / challenge, documents,
   video lessons, notes and quiz results. Every recommendation states why it
   was suggested, and nothing is recommended that the app cannot open. */
(function () {
  "use strict";
  if (typeof window === "undefined" || typeof document === "undefined") return;

  var ID = "skrCard";

  function goals() {
    try { return (window.SKGoals && SKGoals.cfg()) || {}; } catch (e) { return {}; }
  }
  function docs() {
    try { return Array.isArray(st.up) ? st.up : []; } catch (e) { return []; }
  }
  function vids() {
    try { return (window.SKVideo && SKVideo.list()) || []; } catch (e) { return []; }
  }
  function notes() {
    try { return Array.isArray(st.notes) ? st.notes : []; } catch (e) { return []; }
  }
  function docName(d) {
    return String(d && (d.name || d.title || d.fileName || d.fname) || "Document");
  }
  function esc2(s) { return esc(String(s == null ? "" : s)); }

  /* Which concepts is this learner getting wrong? */
  function weakConcepts() {
    var out = [];
    vids().forEach(function (v) {
      if (!v.analysis || !v.analysis.quiz) return;
      var ans = v.quizAnswers || {};
      v.analysis.quiz.forEach(function (q, i) {
        if (ans[i] === false) {
          var term = (v.analysis.concepts || []).map(function (c) { return c.term; }).filter(function (t) {
            return q.q.toLowerCase().indexOf(String(t).toLowerCase()) >= 0;
          })[0];
          out.push({ term: term || v.title, vid: v.id, video: v.title, t: q.t || 0 });
        }
      });
    });
    return out;
  }

  function build() {
    var g = goals();
    var D = docs(), V = vids(), N = notes(), W = weakConcepts();
    var recs = [];

    /* 1. Weakest quiz topics first — most actionable. */
    var seenW = {};
    W.forEach(function (w) {
      var k = String(w.term).toLowerCase();
      if (seenW[k] || recs.length >= 2) return;
      seenW[k] = 1;
      recs.push({
        kind: "video", id: w.vid, icon: "Video",
        title: "Revisit “" + w.term + "” in " + w.video,
        why: "You answered a quiz question on this concept incorrectly, so it is the fastest thing to fix.",
        act: "Open lesson"
      });
    });

    /* 2. Unanalysed video lessons — unfinished work. */
    V.forEach(function (v) {
      if (recs.length >= 4) return;
      if (v.transcript && v.transcript.length && !v.analysis) {
        recs.push({
          kind: "video", id: v.id, icon: "Video",
          title: "Finish analysing “" + v.title + "”",
          why: "The transcript is saved but no notes, flashcards or quiz have been built from it yet.",
          act: "Analyse it"
        });
      }
    });

    /* 3. Documents never opened / least recently used. */
    if (D.length && recs.length < 4) {
      var stale = D.slice().sort(function (a, b) { return (a.last || a.at || 0) - (b.last || b.at || 0); })[0];
      if (stale) {
        recs.push({
          kind: "doc", id: stale.id, icon: "Library",
          title: "Pick up “" + docName(stale) + "” again",
          why: "This is the document you have studied least recently among your " + D.length + " saved files.",
          act: "Open document"
        });
      }
    }

    /* 4. Goal-driven next step. */
    var goalTxt = String(g.goal || "");
    if (goalTxt && recs.length < 4) {
      var goalMap = {
        exam: { title: "Run a practice quiz today", why: "Your goal is exam preparation, so testing recall beats re-reading.", kind: "practice" },
        understand: { title: "Ask SKIPPER to explain your hardest topic", why: "Your goal is understanding difficult topics, so a guided explanation is the shortest path.", kind: "ai" },
        skill: { title: "Start a new skill lesson", why: "Your goal is learning a new skill — a fresh lesson builds on what you already have.", kind: "video" },
        grades: { title: "Review this week's study plan", why: "Your goal is better grades, which depends on steady weekly coverage.", kind: "planner" },
        habits: { title: "Set one small task for today", why: "Your goal is a consistent habit, so a single achievable task is the right size.", kind: "planner" },
        explore: { title: "Explore a topic outside your usual subject", why: "Your goal is exploring new subjects, so variety is the point.", kind: "video" }
      };
      var key = Object.keys(goalMap).filter(function (k) { return goalTxt.toLowerCase().indexOf(k) >= 0; })[0];
      if (key) recs.push({ kind: goalMap[key].kind, icon: "Study AI", title: goalMap[key].title, why: goalMap[key].why, act: "Start" });
    }

    /* 5. Time-aware nudge. */
    var t = String(g.time || "");
    if (recs.length < 4 && t) {
      var short = /15|30/.test(t);
      recs.push({
        kind: short ? "practice" : "video", icon: "Planner",
        title: short ? "Do one 10-minute flashcard round" : "Block a focused 45-minute session",
        why: "You said you can study for about " + (t.replace(/[^0-9–+\- ]/g, "").trim() || t) + " a day, so this fits the time you actually have.",
        act: "Start"
      });
    }

    /* 6. Honest empty state. */
    if (!recs.length) {
      recs.push({
        kind: "video", icon: "Video",
        title: "Add your first lesson to unlock recommendations",
        why: "SKIPPER recommends from your own documents, lessons, notes and quiz results — there is nothing to base advice on yet.",
        act: "Add a lesson"
      });
    }
    return recs.slice(0, 4);
  }

  function html() {
    var recs = build();
    var g = goals();
    var profile = g.goal ? "Based on your goal, study time, saved work and quiz results." : "Add your study goal in Settings to sharpen these.";
    return '<section id="' + ID + '" class="skr"><div class="skrhead"><div><h2>Recommended next</h2>' +
      '<p class="skrmeta">' + esc2(profile) + '</p></div><span class="skrbadge">' + recs.length + ' steps</span></div>' +
      '<div class="skrlist">' + recs.map(function (r, i) {
        return '<article class="skritem">' +
          '<span class="skrnum">' + (i + 1) + '</span>' +
          '<div class="skrbody"><h3>' + esc2(r.title) + '</h3>' +
          '<p class="skrwhy">' + esc2(r.why) + '</p>' +
          '<button class="skrbtn" data-skr="' + esc2(r.kind) + '" data-id="' + esc2(r.id || "") + '" data-t="' + (r.t || 0) + '">' + esc2(r.act || "Open") + '</button>' +
          '</div></article>';
      }).join("") + '</div></section>';
  }

  function css() {
    if (document.getElementById("skrCss")) return;
    var s = document.createElement("style");
    s.id = "skrCss";
    s.textContent = [
      ".skr{margin:0 0 18px;padding:16px;border-radius:20px;border:1px solid var(--line,rgba(23,43,64,.1));background:var(--card,#fff);max-width:100%;box-sizing:border-box}",
      ".skrhead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:12px}",
      ".skrhead h2{margin:0;font-size:15px;letter-spacing:-.01em}",
      ".skrmeta{margin:3px 0 0;font-size:11.5px;color:var(--muted,#64748B);line-height:1.4}",
      ".skrbadge{font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--sk-actink,#528DBB);background:rgba(82,141,187,.12);padding:4px 9px;border-radius:999px;white-space:nowrap}",
      ".skrlist{display:grid;gap:9px}",
      ".skritem{display:flex;gap:10px;padding:11px;border-radius:14px;background:var(--soft,rgba(232,243,252,.55));border:1px solid var(--line,rgba(23,43,64,.06))}",
      ".skrnum{flex:0 0 22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:11.5px;font-weight:800;color:#fff;background:var(--sk-actink,#528DBB)}",
      ".skrbody{min-width:0;flex:1}",
      ".skrbody h3{margin:0 0 3px;font-size:13.5px;line-height:1.3}",
      ".skrwhy{margin:0 0 8px;font-size:12px;line-height:1.45;color:var(--muted,#64748B)}",
      ".skrbtn{border:1px solid var(--line,rgba(23,43,64,.14));background:transparent;color:inherit;border-radius:999px;padding:6px 12px;font:inherit;font-size:12px;font-weight:650;cursor:pointer}",
      ".skrbtn:hover{background:rgba(82,141,187,.12)}",
      "@media(min-width:768px){.skr{padding:18px}.skrbody h3{font-size:14px}}"
    ].join("");
    document.head.appendChild(s);
  }

  function go(kind, id, t) {
    try {
      if (kind === "video") {
        if (window.SKVideo) { if (id) SKVideo.openId(id); else SKVideo.open(); }
        return;
      }
      if (kind === "doc") {
        st.tab = "Library";
        if (typeof render === "function") render();
        var row = document.querySelector('[data-doc="' + id + '"]');
        if (row) row.click();
        else toast("Open it from your Library below");
        return;
      }
      if (kind === "practice") { st.tab = "Practice"; if (typeof render === "function") render(); return; }
      if (kind === "ai") { st.tab = "Study AI"; if (typeof render === "function") render(); return; }
      if (kind === "planner") { st.tab = "Planner"; if (typeof render === "function") render(); return; }
    } catch (e) { toast("Could not open that yet"); }
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest("[data-skr]") : null;
    if (!t) return;
    ev.preventDefault();
    go(t.dataset.skr, t.dataset.id, +t.dataset.t || 0);
  }, true);

  var _r = window.render;
  window.render = function () {
    try { if (typeof _r === "function") _r.apply(this, arguments); } catch (e) {}
    try {
      if (!st || st.tab !== "Home") return;
      var host = document.getElementById("screen");
      if (!host || document.getElementById(ID)) return;
      css();
      var holder = document.createElement("div");
      holder.innerHTML = html();
      var node = holder.firstChild;
      /* Place it after the existing dashboard content, never on top of it. */
      host.appendChild(node);
    } catch (e) {}
  };

  window.SKRecs = { list: build, weak: weakConcepts };
})();
