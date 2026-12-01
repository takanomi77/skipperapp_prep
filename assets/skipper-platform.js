/* SKIPPER · Cross-platform shell.
   Desktop: the existing bottom bar becomes a labelled left sidebar and the
   workspace widens. Tablet: a compact icon rail. Phone: the original bottom
   bar is untouched. The same #nav element is reused, so every existing
   navigation handler keeps working — nothing is duplicated or replaced. */
(function () {
  "use strict";
  if (typeof window === "undefined" || typeof document === "undefined") return;

  var EXTRA = [
    { tab: "Video Learning", label: "Video Learning" },
    { tab: "Practice", label: "Practice" },
    { tab: "Planner", label: "Planner" },
    { tab: "Settings", label: "Settings" }
  ];

  function css() {
    if (document.getElementById("skpCss")) return;
    var s = document.createElement("style");
    s.id = "skpCss";
    s.textContent = [
      "html,body{max-width:100%}",
      "#screen{overflow-x:hidden}",
      /* extra sidebar destinations are desktop/tablet only */
      ".sknavx{display:none}",
      /* ---------- tablet rail (768px+) ---------- */
      "@media (min-width:768px){",
      " .nav{position:fixed!important;left:0!important;right:auto!important;top:0!important;bottom:0!important;",
      "  width:84px!important;height:100vh!important;height:100dvh!important;max-width:none!important;",
      "  grid-template-columns:1fr!important;grid-auto-rows:min-content;align-content:start;gap:6px!important;",
      "  padding:calc(14px + env(safe-area-inset-top,0px)) 8px 14px!important;border-radius:0!important;",
      "  border-left:0!important;border-top:0!important;border-bottom:0!important;overflow-y:auto;z-index:60}",
      " .nav>*{display:flex!important;flex-direction:column;align-items:center;justify-content:center;gap:3px;",
      "  min-height:52px;border-radius:14px;font-size:10px!important;line-height:1.1;text-align:center}",
      " .nav>* svg,.nav>* img{width:20px;height:20px}",
      " #screen{padding-left:calc(84px + 16px)!important;padding-right:16px!important}",
      " .sknavx{display:flex!important}",
      "}",
      /* ---------- desktop sidebar (1024px+) ---------- */
      "@media (min-width:1024px){",
      " .nav{width:232px!important;padding:calc(18px + env(safe-area-inset-top,0px)) 12px 18px!important;gap:4px!important}",
      " .nav>*{flex-direction:row!important;justify-content:flex-start!important;gap:11px!important;",
      "  min-height:44px;padding:0 12px;border-radius:12px;font-size:13.5px!important;text-align:left;font-weight:600}",
      " .nav>* svg,.nav>* img{width:19px;height:19px;flex:0 0 19px}",
      " #screen{padding-left:calc(232px + 28px)!important;padding-right:28px!important;padding-bottom:48px!important}",
      "}",
      /* ---------- wide desktop: calmer reading measure ---------- */
      "@media (min-width:1440px){",
      " #screen{padding-left:calc(232px + 44px)!important;padding-right:44px!important}",
      "}",
      /* ---------- phones: original bottom bar, untouched ---------- */
      "@media (max-width:767px){",
      " .nav{position:fixed!important;left:10px;right:10px;bottom:calc(10px + env(safe-area-inset-bottom,0px))}",
      "}",
      /* touch targets */
      "@media (pointer:coarse){.nav>*{min-height:48px}}"
    ].join("\n");
    document.head.appendChild(s);
  }

  function addExtras() {
    var nav = document.getElementById("nav");
    if (!nav || nav.querySelector(".sknavx")) return;
    EXTRA.forEach(function (e) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "sknavx";
      b.setAttribute("data-sknav", e.tab);
      b.innerHTML = '<span aria-hidden="true" style="font-size:15px">' + icon(e.tab === "Video Learning" ? "Video" : e.tab) + "</span>" +
        '<span class="sknavx-l">' + esc(e.label) + "</span>";
      b.setAttribute("aria-label", e.label);
      nav.appendChild(b);
    });
  }

  function markActive() {
    var nav = document.getElementById("nav");
    if (!nav) return;
    var cur = st && st.tab;
    var nodes = nav.querySelectorAll("[data-sknav]");
    for (var i = 0; i < nodes.length; i++) {
      var on = nodes[i].getAttribute("data-sknav") === cur;
      nodes[i].style.background = on ? "var(--sk-actink,#528DBB)" : "";
      nodes[i].style.color = on ? "#fff" : "";
    }
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest("[data-sknav]") : null;
    if (!t) return;
    ev.preventDefault();
    try {
      st.tab = t.getAttribute("data-sknav");
      if (typeof closeSheet === "function") closeSheet();
    } catch (e) {}
    if (typeof render === "function") render();
  }, true);

  var _r = window.render;
  window.render = function () {
    try { if (typeof _r === "function") _r.apply(this, arguments); } catch (e) {}
    try { addExtras(); markActive(); } catch (e) {}
  };

  function boot() {
    css();
    try { addExtras(); markActive(); } catch (e) {}
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.SKPlatform = {
    mode: function () {
      var w = window.innerWidth;
      return w >= 1024 ? "desktop" : w >= 768 ? "tablet" : "mobile";
    },
    extras: EXTRA.map(function (e) { return e.tab; })
  };
})();
