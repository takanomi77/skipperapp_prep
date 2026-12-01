/* SKIPPER · Cross-platform shell.
   Desktop gets a real labelled sidebar and a wider workspace; tablet gets a
   compact icon rail; the phone keeps its original bottom bar untouched.
   The sidebar is its own element so the mobile shell is never stretched. */
(function () {
  "use strict";
  if (typeof window === "undefined" || typeof document === "undefined") return;

  var ITEMS = [
    { tab: "Home", label: "Home", icon: "Home" },
    { tab: "Study AI", label: "Study AI", icon: "Study AI" },
    { tab: "Video Learning", label: "Video Learning", icon: "Video" },
    { tab: "Library", label: "Library", icon: "Library" },
    { tab: "Practice", label: "Practice", icon: "Practice" },
    { tab: "Planner", label: "Planner", icon: "Planner" },
    { tab: "Stats", label: "Statistics", icon: "Stats" },
    { tab: "Settings", label: "Settings", icon: "Settings" }
  ];

  function css() {
    if (document.getElementById("skpCss")) return;
    var s = document.createElement("style");
    s.id = "skpCss";
    s.textContent = [
      "html,body{max-width:100%}",
      "#screen{overflow-x:hidden}",
      "#skSide{display:none}",
      ".sksd-b{display:flex;align-items:center;gap:11px;width:100%;min-height:44px;padding:0 12px;",
      " border:0;border-radius:12px;background:transparent;color:var(--txt,#172B40);cursor:pointer;",
      " font:600 13.5px/1.2 inherit;text-align:left}",
      ".sksd-b:hover{background:rgba(82,141,187,.12)}",
      ".sksd-b.on{background:var(--sk-act,#528DBB);color:#fff}",
      ".sksd-b.on .sksd-i svg{stroke:#fff}",
      ".sksd-i{flex:0 0 20px;display:flex;align-items:center;justify-content:center}",
      ".sksd-i svg{width:19px;height:19px}",
      ".sksd-l{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".sksd-brand{display:none}",
      /* ---------- tablet rail ---------- */
      "@media (min-width:768px){",
      " body{padding-left:84px}",
      " .nav{display:none!important}",
      " #skSide{display:flex;position:fixed;left:0;top:0;bottom:0;width:84px;z-index:60;",
      "  flex-direction:column;align-items:stretch;gap:4px;overflow-y:auto;",
      "  padding:calc(14px + env(safe-area-inset-top,0px)) 8px 14px;",
      "  background:var(--nav,#fff);border-right:1px solid var(--line,rgba(23,43,64,.10));",
      "  backdrop-filter:blur(22px) saturate(1.5);-webkit-backdrop-filter:blur(22px) saturate(1.5)}",
      " .sksd-b{flex-direction:column;justify-content:center;gap:3px;padding:0;min-height:54px;",
      "  font-size:10px;text-align:center;line-height:1.1}",
      " .sksd-l{white-space:normal;font-size:10px;max-width:100%}",
      "}",
      /* ---------- desktop sidebar ---------- */
      "@media (min-width:1024px){",
      " body{padding-left:232px}",
      " #skSide{width:232px;padding:calc(18px + env(safe-area-inset-top,0px)) 12px 18px;gap:3px}",
      " .sksd-b{flex-direction:row;justify-content:flex-start;gap:11px;padding:0 12px;min-height:44px;",
      "  font-size:13.5px;text-align:left}",
      " .sksd-l{white-space:nowrap;font-size:13.5px}",
      " .sksd-brand{display:flex;align-items:center;gap:9px;padding:2px 10px 14px;",
      "  font:800 16px/1 inherit;letter-spacing:.2px;color:var(--txt,#172B40)}",
      " .sksd-brand span.dot{width:9px;height:9px;border-radius:50%;background:#E9B85B;display:inline-block}",
      "}",
      /* ---------- phones: original bar only ---------- */
      "@media (max-width:767px){",
      " body{padding-left:0!important}",
      " #skSide{display:none!important}",
      "}",
      "@media (pointer:coarse){.sksd-b{min-height:50px}}"
    ].join("\n");
    document.head.appendChild(s);
  }

  function iconOf(name) {
    try { if (typeof icon === "function") return icon(name); } catch (e) {}
    return "";
  }
  function esc2(s) {
    try { if (typeof esc === "function") return esc(s); } catch (e) {}
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function build() {
    if (document.getElementById("skSide")) return;
    var side = document.createElement("nav");
    side.id = "skSide";
    side.setAttribute("aria-label", "Main navigation");
    var html = '<div class="sksd-brand"><span class="dot"></span>SKIPPER</div>';
    ITEMS.forEach(function (it) {
      html += '<button type="button" class="sksd-b" data-sknav="' + esc2(it.tab) + '" aria-label="' + esc2(it.label) + '">' +
        '<span class="sksd-i">' + iconOf(it.icon) + "</span>" +
        '<span class="sksd-l">' + esc2(it.label) + "</span></button>";
    });
    side.innerHTML = html;
    document.body.appendChild(side);
  }

  function current() {
    var t = st && st.tab;
    if (t === "Visual") return "Study AI";
    return t;
  }

  function mark() {
    var cur = current();
    var nodes = document.querySelectorAll("#skSide [data-sknav]");
    for (var i = 0; i < nodes.length; i++) {
      var on = nodes[i].getAttribute("data-sknav") === cur;
      nodes[i].classList.toggle("on", on);
      nodes[i].setAttribute("aria-current", on ? "page" : "false");
    }
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest("#skSide [data-sknav]") : null;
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
    try { build(); mark(); } catch (e) {}
  };

  function boot() {
    css();
    try { build(); mark(); } catch (e) {}
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.SKPlatform = {
    mode: function () {
      var w = window.innerWidth;
      return w >= 1024 ? "desktop" : w >= 768 ? "tablet" : "mobile";
    },
    items: ITEMS.map(function (i) { return i.tab; })
  };
})();
