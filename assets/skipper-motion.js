/* SKIPPER MOTION LANGUAGE (Phase 6).
 *
 * The captain already exists: botHtml() draws one penguin in five expressions
 * (idle, happy, guilty, thinking, sad) and st.mood drives it. This module does
 * not draw a second mascot — it gives that same captain a consistent motion
 * vocabulary so the app feels alive without becoming distracting:
 *
 *   idle      gentle head sway + a slow blink every few seconds
 *   thinking  the three dots breathe while SKIPPER works
 *   happy     gold sparks pulse (celebrations and milestones)
 *   offline   the captain dims, no motion
 *
 * Everything respects prefers-reduced-motion: the same states remain visible,
 * only the movement is removed. Nothing is autoplayed and no audio is started.
 */
(function () {
  "use strict";

  var toastTimer = null;
  var celebrated = false;

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function reduced() {
    try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
    catch (e) { return false; }
  }

  var CSS = ""
    + ".skm-wrap{display:inline-block;line-height:0;vertical-align:middle;max-width:100%}"
    + ".skm-wrap .bot{animation:none}"
    /* the captain's motion vocabulary ------------------------------------- */
    + ".bot.skm-live .b-head{transform-box:fill-box;transform-origin:50% 100%;animation:skmHead 8s ease-in-out infinite}"
    + ".bot.skm-live[data-e=\"idle\"] .g-idle .b-eye{transform-box:fill-box;transform-origin:center;animation:skmBlink 5.8s ease-in-out infinite}"
    + ".bot.skm-live[data-e=\"thinking\"] .g-thinking .b-eye{animation:skmDot 1.25s ease-in-out infinite}"
    + ".bot.skm-live[data-e=\"thinking\"] .g-thinking .d2{animation-delay:.18s}"
    + ".bot.skm-live[data-e=\"thinking\"] .g-thinking .d3{animation-delay:.36s}"
    + ".bot.skm-live[data-e=\"happy\"] .g-happy .b-spark{transform-box:fill-box;transform-origin:center;animation:skmSpark 1.9s ease-in-out infinite}"
    + ".bot.skm-live[data-e=\"happy\"] .g-happy .b-spark:last-child{animation-delay:.5s}"
    + ".bot.skm-live[data-e=\"offline\"]{opacity:.5}"
    + "@keyframes skmHead{0%,100%{transform:rotate(-1.1deg)}50%{transform:rotate(1.1deg)}}"
    + "@keyframes skmBlink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}"
    + "@keyframes skmDot{0%,100%{opacity:.35}50%{opacity:1}}"
    + "@keyframes skmSpark{0%,100%{opacity:.45;transform:scale(.82)}50%{opacity:1;transform:scale(1.16)}}"
    /* milestone toast ------------------------------------------------------ */
    + ".skm-toast{position:fixed;left:50%;bottom:92px;z-index:9997;display:flex;align-items:center;gap:10px;"
    + "box-sizing:border-box;max-width:min(420px,calc(100vw - 28px));padding:9px 14px 9px 10px;"
    + "background:var(--card);border:1px solid var(--line);border-radius:16px;"
    + "box-shadow:0 18px 40px -22px rgba(16,24,40,.45);opacity:0;pointer-events:none;"
    + "transform:translate(-50%,14px);transition:opacity .28s ease,transform .28s ease}"
    + ".skm-toast.on{opacity:1;transform:translate(-50%,0)}"
    + ".skm-tb{flex:0 0 auto;width:40px;height:40px;display:block;line-height:0}"
    + ".skm-toastt{font-size:13px;font-weight:600;color:var(--ink);line-height:1.35;overflow-wrap:anywhere}"
    + ".skm-acc{color:var(--gold,#E9B85B)}"
    + "@media (prefers-reduced-motion:reduce){"
    + ".bot.skm-live .b-head,.bot.skm-live .b-eye,.bot.skm-live .b-spark{animation:none!important}"
    + ".skm-toast{transition:none}}"
    + "@media (max-width:420px){.skm-toast{bottom:80px;padding:8px 12px 8px 8px}}";

  function style() {
    if (document.getElementById("skm-css")) return;
    var s = document.createElement("style");
    s.id = "skm-css";
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  /* A mascot in a named state — always the same captain, never a new drawing. */
  function mascot(state, cls) {
    var s = state || "idle";
    if (typeof window.botHtml !== "function") return "";
    var svg = "";
    try { svg = window.botHtml(s === "offline" ? "sad" : s, cls || "skm-m"); } catch (e) { svg = ""; }
    if (!svg) return "";
    return '<span class="skm-wrap skm-' + esc(s) + '" data-skm="' + esc(s) + '">' + svg + "</span>";
  }

  /* Give every captain already on screen the motion classes for its state. */
  function live() {
    var list = document.querySelectorAll(".bot");
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      var state = el.getAttribute("data-e") || "idle";
      if (!el.classList.contains("skm-live")) el.classList.add("skm-live");
      var want = "skm-s-" + state;
      if (!el.classList.contains(want)) {
        for (var j = el.classList.length - 1; j >= 0; j--) {
          var c = el.classList[j];
          if (c.indexOf("skm-s-") === 0) el.classList.remove(c);
        }
        el.classList.add(want);
      }
    }
  }

  /* A milestone moment: the captain celebrates, briefly, then gets out of the way. */
  function celebrate(msg) {
    style();
    var host = document.getElementById("skm-toast");
    if (!host) {
      host = document.createElement("div");
      host.id = "skm-toast";
      host.className = "skm-toast";
      host.setAttribute("role", "status");
      host.setAttribute("aria-live", "polite");
      document.body.appendChild(host);
    }
    host.innerHTML = '<span class="skm-tb">' + mascot("happy", "skm-tbsvg") + "</span>"
      + '<span class="skm-toastt">' + esc(msg) + "</span>";
    host.classList.add("on");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { host.classList.remove("on"); }, 3800);
    return true;
  }

  function dismiss() {
    var host = document.getElementById("skm-toast");
    if (host) host.classList.remove("on");
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  }

  /* An empty state that still feels like SKIPPER, used where a place is blank. */
  function emptyCard(title, sub, state) {
    style();
    return '<div class="card pad skm-empty" style="text-align:center">'
      + '<div style="width:96px;margin:0 auto 6px">' + mascot(state || "idle", "skm-emptybot") + "</div>"
      + '<div class="v6mt">' + esc(title) + "</div>"
      + '<div class="v6ms" style="margin-top:6px">' + esc(sub) + "</div></div>";
  }

  function boot() {
    style();
    /* keep existing captains animated across re-renders */
    try {
      var baseRender = window.render;
      if (typeof baseRender === "function" && !baseRender.__skm) {
        var wrapped = function () {
          var r = baseRender.apply(this, arguments);
          try { live(); } catch (e) {}
          return r;
        };
        wrapped.__skm = true;
        window.render = wrapped;
      }
    } catch (e) {}
    try { live(); } catch (e) {}
    /* a real milestone: the study profile is completed for the first time */
    try {
      var G = window.SKGoals;
      if (G && typeof G.set === "function" && !G.__skm) {
        var baseSet = G.set;
        G.set = function () {
          var out = baseSet.apply(this, arguments);
          try {
            if (!celebrated && G.complete && G.complete()) {
              celebrated = true;
              celebrate("Your study profile is set \u2014 SKIPPER will plan around it.");
            }
          } catch (e) {}
          return out;
        };
        G.__skm = true;
      }
    } catch (e) {}
  }

  window.SKMotion = {
    mascot: mascot,
    live: live,
    celebrate: celebrate,
    dismiss: dismiss,
    emptyCard: emptyCard,
    reduced: reduced,
    states: ["idle", "thinking", "happy", "offline"]
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
