/*!
 * SKIPPER video previews.
 *
 * Lesson links get a real thumbnail from the backend oEmbed/Open Graph
 * endpoint (/api/thumb) instead of a broken placeholder icon, and local
 * video files get a poster frame generated from the file itself.
 */
(function () {
  "use strict";
  if (window.__skThumb) return;
  window.__skThumb = true;

  var doc = document;
  var CKEY = "sk.thumb.cache";
  var cache = {};
  try { cache = JSON.parse(localStorage.getItem(CKEY) || "{}") || {}; } catch (e) { cache = {}; }

  function persist() { try { localStorage.setItem(CKEY, JSON.stringify(cache)); } catch (e) { /* full */ } }
  function qa(s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  function lessons() {
    try { if (window.SKVideo && typeof SKVideo.list === "function") return SKVideo.list() || []; } catch (e) { /* ignore */ }
    return [];
  }
  function urlOf(r) {
    if (!r) return "";
    if (r.kind === "file") return "";
    return String(r.src || r.url || r.embed || "");
  }

  var pending = {};
  function request(url, cb) {
    if (!url) return cb(null);
    if (cache[url] && cache[url].thumb) return cb(cache[url]);
    if (pending[url]) { pending[url].push(cb); return; }
    pending[url] = [cb];
    fetch("/api/thumb?url=" + encodeURIComponent(url), { headers: { Accept: "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        var good = d && d.ok && d.thumb ? d : null;
        if (good) { cache[url] = good; persist(); }
        var list = pending[url] || [];
        delete pending[url];
        list.forEach(function (fn) { try { fn(good); } catch (e) { /* ignore */ } });
      })
      .catch(function () {
        var list = pending[url] || [];
        delete pending[url];
        list.forEach(function (fn) { try { fn(null); } catch (e) { /* ignore */ } });
      });
  }

  var css = doc.createElement("style");
  css.id = "sk-thumb-css";
  css.textContent = [
    ".skvprev{width:66px;height:46px;border-radius:10px;overflow:hidden;background:#E8F3FC;",
    "flex:0 0 auto;display:block;position:relative}",
    ".skvprev img{width:100%;height:100%;object-fit:cover;display:block}",
    ".skvprev::after{content:\"\";position:absolute;inset:0;border-radius:10px;",
    "box-shadow:inset 0 0 0 1px rgba(23,43,64,.10)}",
    ".skvitem .skvprev+.skvttl,.skvitem .skvprev+.skvt{margin-left:2px}",
    ".skvprev.is-empty{display:none}"
  ].join("");
  doc.head.appendChild(css);

  /* ---- lesson list thumbnails ---- */
  function paintList() {
    var list = lessons();
    var byId = {};
    list.forEach(function (r) { if (r && r.id) byId[r.id] = r; });

    qa(".skvitem[data-id]").forEach(function (row) {
      if (row.querySelector(".skvprev")) return;
      var rec = byId[row.getAttribute("data-id")];
      var url = urlOf(rec);
      if (!url) return;

      var box = doc.createElement("span");
      box.className = "skvprev";
      var img = doc.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", function () { box.className = "skvprev is-empty"; });
      box.appendChild(img);
      row.insertBefore(box, row.firstChild);

      request(url, function (d) {
        if (!d || !d.thumb) { box.className = "skvprev is-empty"; return; }
        img.src = d.thumb;
        img.alt = d.title ? esc(d.title) : "Video preview";
        box.title = d.title || "";
      });
    });
  }

  /* ---- poster frame for local / direct video files ---- */
  function posterFor(v) {
    if (!v || v.dataset.skPoster) return;
    v.dataset.skPoster = "1";
    var src = v.currentSrc || v.getAttribute("src") || "";
    if (!src) return;
    if (v.getAttribute("poster")) return;

    try {
      var probe = doc.createElement("video");
      probe.preload = "metadata";
      probe.muted = true;
      probe.playsInline = true;
      probe.src = src;

      probe.addEventListener("loadeddata", function () {
        try {
          var d = probe.duration;
          probe.currentTime = isFinite(d) && d > 2 ? Math.min(2, d / 3) : 0.1;
        } catch (e) { /* some sources refuse seeking */ }
      }, { once: true });

      probe.addEventListener("seeked", function () {
        try {
          var w = probe.videoWidth || 0;
          var h = probe.videoHeight || 0;
          if (!w || !h) return;
          var cw = Math.min(640, w);
          var ch = Math.round(cw * h / w);
          var c = doc.createElement("canvas");
          c.width = cw;
          c.height = ch;
          c.getContext("2d").drawImage(probe, 0, 0, cw, ch);
          v.setAttribute("poster", c.toDataURL("image/jpeg", 0.6));
        } catch (e) { /* tainted canvas or unsupported codec */ }
      }, { once: true });
    } catch (e) { /* ignore */ }
  }

  function paint() {
    paintList();
    qa("video").forEach(function (v) {
      if (v.closest && v.closest(".skvprev")) return;
      posterFor(v);
    });
  }

  var timer = null;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(paint, 180);
  }

  try {
    new MutationObserver(schedule).observe(doc.documentElement, { childList: true, subtree: true });
  } catch (e) { /* ignore */ }

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", paint);
  else paint();
  setTimeout(paint, 900);
  setTimeout(paint, 2500);

  window.SKThumb = { refresh: paint, urlFor: function (u, cb) { request(u, cb); } };
})();
