/* SKIPPER — Workspace Appearance (Phase 3 / Phase 10).
 * Curated wallpapers, personal photo upload, background blur + opacity,
 * accent choice and light/dark/auto — all persisted.
 *
 * Why this module exists: the app's original wallpaper stored a photo as a
 * base64 data URL in localStorage, which blows the ~5 MB quota on any real
 * phone photo ("Image too large to save"). Uploads now live in IndexedDB and
 * only a tiny settings object stays in localStorage.
 *
 * Reading surfaces stay distraction-free: the document reader paints its own
 * solid page background, so a wallpaper never bleeds into study text.
 */
(function () {
  "use strict";

  var CFG_KEY = "wpcfg";
  var ACCENT_KEY = "accent";

  var PRESETS = [
    { id: "harbour", n: "Harbour dawn", css: "linear-gradient(160deg,#F8FAFC 0%,#DCEBF7 42%,#B9D9F2 100%)" },
    { id: "ocean", n: "Ocean blue", css: "linear-gradient(160deg,#E8F3FC 0%,#B9D9F2 48%,#528DBB 100%)" },
    { id: "navy", n: "Deep navy", css: "linear-gradient(160deg,#172B40 0%,#24445F 55%,#3A6A8C 100%)" },
    { id: "sand", n: "Warm sand", css: "linear-gradient(160deg,#F8FAFC 0%,#F3E7D3 52%,#E9D3B0 100%)" },
    { id: "sage", n: "Quiet sage", css: "linear-gradient(160deg,#F1F6F1 0%,#D7E6DA 50%,#B9D3C2 100%)" },
    { id: "gold", n: "Gold hour", css: "linear-gradient(160deg,#FFF9EC 0%,#F7E3BC 52%,#E9B85B 100%)" }
  ];

  var ACCENTS = [
    { id: "default", n: "Default" },
    { id: "ocean", n: "Ocean", a: "#528DBB", soft: "rgba(82,141,187,.16)", line: "rgba(82,141,187,.34)" },
    { id: "navy", n: "Navy", a: "#172B40", soft: "rgba(23,43,64,.12)", line: "rgba(23,43,64,.30)" },
    { id: "gold", n: "Gold", a: "#B98A2E", soft: "rgba(233,184,91,.24)", line: "rgba(233,184,91,.46)" },
    { id: "sage", n: "Sage", a: "#3F7A5E", soft: "rgba(63,122,94,.15)", line: "rgba(63,122,94,.32)" },
    { id: "plum", n: "Plum", a: "#6A4CA8", soft: "rgba(106,76,168,.16)", line: "rgba(106,76,168,.34)" }
  ];

  /* ---------------- tiny storage helpers ---------------- */

  function read(key) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch (e) { return null; }
  }
  function write(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }

  function cfg() {
    var c = read(CFG_KEY) || {};
    return {
      kind: c.kind === "preset" || c.kind === "custom" ? c.kind : "none",
      id: typeof c.id === "string" ? c.id : "",
      blur: typeof c.blur === "number" ? c.blur : 0,
      dim: typeof c.dim === "number" ? c.dim : 55
    };
  }
  function saveCfg(next) {
    var c = cfg();
    for (var k in next) if (Object.prototype.hasOwnProperty.call(next, k)) c[k] = next[k];
    write(CFG_KEY, c);
    return c;
  }

  /* ---------------- wallpaper images (IndexedDB, no quota crash) -------- */

  function openDb() {
    return new Promise(function (res, rej) {
      var r;
      try { r = indexedDB.open("skipper_appearance", 1); } catch (e) { rej(e); return; }
      r.onupgradeneeded = function () {
        var d = r.result;
        if (!d.objectStoreNames.contains("wp")) d.createObjectStore("wp", { keyPath: "id" });
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function wpPut(rec) {
    return openDb().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction("wp", "readwrite");
        t.objectStore("wp").put(rec);
        t.oncomplete = function () { res(true); };
        t.onerror = function () { rej(t.error); };
      });
    });
  }
  function wpGet(id) {
    return openDb().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction("wp", "readonly");
        var q = t.objectStore("wp").get(id);
        q.onsuccess = function () { res(q.result || null); };
        q.onerror = function () { rej(q.error); };
      });
    });
  }
  function wpDel(id) {
    return openDb().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction("wp", "readwrite");
        t.objectStore("wp").delete(id);
        t.oncomplete = function () { res(true); };
        t.onerror = function () { rej(t.error); };
      });
    });
  }

  /* ---------------- applying the appearance ---------------- */

  function preset(id) {
    for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i];
    return null;
  }

  function applyWp() {
    var w = document.getElementById("wp");
    if (!w) return;
    var c = cfg();

    w.style.filter = c.blur ? "blur(" + c.blur + "px)" : "none";
    w.style.transform = c.blur ? "scale(1.04)" : "none";
    document.documentElement.style.setProperty("--skxa-dim", String((c.dim == null ? 55 : c.dim) / 100));

    function paint(img) {
      if (!img) {
        w.style.backgroundImage = "none";
        w.style.opacity = "0";
        return;
      }
      w.style.backgroundImage = img;
      w.style.opacity = "1";
    }

    if (c.kind === "preset") {
      var p = preset(c.id);
      if (p) { paint(p.css); return; }
    }

    if (c.kind === "custom") {
      /* legacy uploads wrote a data URL straight into localStorage */
      var legacy = read("wp");
      if (typeof legacy === "string" && legacy) { paint('url("' + legacy + '")'); return; }
      paint(null);
      wpGet("custom").then(function (rec) {
        paint(rec && rec.data ? 'url("' + rec.data + '")' : null);
      }).catch(function () { paint(null); });
      return;
    }

    paint(null);
  }

  function applyAccent() {
    var id = read(ACCENT_KEY) || "default";
    var root = document.documentElement;
    var acc = null;
    for (var i = 0; i < ACCENTS.length; i++) if (ACCENTS[i].id === id) acc = ACCENTS[i];
    if (!acc || acc.id === "default") {
      root.style.removeProperty("--accent");
      root.style.removeProperty("--accentSoft");
      root.style.removeProperty("--accentLine");
      root.style.removeProperty("--accent2");
      return;
    }
    root.style.setProperty("--accent", acc.a);
    root.style.setProperty("--accent2", acc.a);
    root.style.setProperty("--accentSoft", acc.soft);
    root.style.setProperty("--accentLine", acc.line);
  }

  function applyAll() { applyWp(); applyAccent(); }

  /* ---------------- public controls ---------------- */

  function setTheme(v) {
    if (v !== "light" && v !== "dark" && v !== "auto") return false;
    write("theme", v);
    try { if (typeof window.applyTheme === "function") window.applyTheme(); } catch (e) {}
    /* fall back to setting the attribute directly if the app helper is busy */
    if (v !== "auto") document.documentElement.setAttribute("data-theme", v);
    return true;
  }

  function setWallpaper(kind, id) {
    if (kind === "preset" && preset(id)) { saveCfg({ kind: "preset", id: id }); applyWp(); return true; }
    if (kind === "custom") { saveCfg({ kind: "custom", id: "custom" }); applyWp(); return true; }
    if (kind === "none") {
      try { localStorage.removeItem("wp"); } catch (e) {}
      saveCfg({ kind: "none", id: "" });
      wpDel("custom").catch(function () {});
      applyWp();
      return true;
    }
    return false;
  }

  function setBlur(px) {
    var n = Math.max(0, Math.min(16, Number(px) || 0));
    saveCfg({ blur: n });
    applyWp();
    return n;
  }
  function setDim(pct) {
    var n = Math.max(0, Math.min(100, Number(pct) || 0));
    saveCfg({ dim: n });
    applyWp();
    return n;
  }
  function setAccent(id) {
    var ok = false;
    for (var i = 0; i < ACCENTS.length; i++) if (ACCENTS[i].id === id) ok = true;
    if (!ok) return false;
    write(ACCENT_KEY, id);
    applyAccent();
    return true;
  }

  function uploadFile(file) {
    if (!file) return Promise.resolve({ ok: false, reason: "nofile" });
    if (!/^image\//.test(file.type || "")) return Promise.resolve({ ok: false, reason: "type" });
    return new Promise(function (res) {
      var r = new FileReader();
      r.onload = function () {
        var data = String(r.result || "");
        if (!data) { res({ ok: false, reason: "read" }); return; }
        wpPut({ id: "custom", data: data, at: Date.now() }).then(function () {
          saveCfg({ kind: "custom", id: "custom" });
          applyWp();
          res({ ok: true });
        }).catch(function () { res({ ok: false, reason: "storage" }); });
      };
      r.onerror = function () { res({ ok: false, reason: "read" }); };
      r.readAsDataURL(file);
    });
  }

  /* ---------------- panel ---------------- */

  var CSS = ""
    + ".skxa-sheet{position:fixed;inset:0;z-index:9997;display:flex;align-items:flex-end;justify-content:center;"
    + "background:rgba(8,14,24,.42);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}"
    + ".skxa-card{width:100%;max-width:560px;max-height:88vh;overflow:auto;-webkit-overflow-scrolling:touch;"
    + "background:var(--card,#fff);color:var(--ink,#172B40);border:1px solid var(--line,rgba(23,43,64,.12));"
    + "border-radius:20px 20px 0 0;padding:16px 16px calc(20px + env(safe-area-inset-bottom,0px));box-sizing:border-box}"
    + "@media(min-width:720px){.skxa-sheet{align-items:center;padding:24px}.skxa-card{border-radius:22px}}"
    + ".skxa-h{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 4px}"
    + ".skxa-h b{font-size:16px}"
    + ".skxa-x{width:32px;height:32px;border-radius:10px;border:1px solid var(--line,rgba(23,43,64,.12));"
    + "background:transparent;color:inherit;font-size:17px;line-height:1;cursor:pointer}"
    + ".skxa-s{margin:0 0 14px;color:var(--mut,#64748B);font-size:12.5px;line-height:1.5}"
    + ".skxa-lab{display:block;margin:14px 0 7px;font-size:12px;font-weight:600;letter-spacing:.02em;color:var(--mut,#64748B);text-transform:uppercase}"
    + ".skxa-seg{display:flex;gap:6px;flex-wrap:wrap}"
    + ".skxa-b{flex:1 1 auto;min-width:74px;padding:10px 12px;border-radius:12px;cursor:pointer;font:inherit;font-size:13px;"
    + "border:1px solid var(--line,rgba(23,43,64,.12));background:transparent;color:inherit}"
    + ".skxa-b.on{background:var(--accent,#528DBB);color:#fff;border-color:transparent}"
    + ".skxa-wps{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}"
    + ".skxa-wp{position:relative;aspect-ratio:4/3;border-radius:12px;border:2px solid transparent;cursor:pointer;padding:0;overflow:hidden}"
    + ".skxa-wp.on{border-color:var(--accent,#528DBB)}"
    + ".skxa-wp span{position:absolute;left:0;right:0;bottom:0;font-size:9.5px;padding:3px 4px;background:rgba(10,18,28,.55);color:#fff;text-align:center}"
    + ".skxa-range{width:100%;accent-color:var(--accent,#528DBB)}"
    + ".skxa-rowv{display:flex;justify-content:space-between;font-size:12px;color:var(--mut,#64748B);margin-top:4px}"
    + ".skxa-acc{display:flex;gap:8px;flex-wrap:wrap}"
    + ".skxa-dot{width:34px;height:34px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0}"
    + ".skxa-dot.on{border-color:var(--ink,#172B40)}"
    + "#wp{filter:blur(var(--skxa-blur,0px))}"
    + "#wp::after{opacity:var(--skxa-dim,.55)!important}";

  function style() {
    if (document.getElementById("skxa-style")) return;
    var s = document.createElement("style");
    s.id = "skxa-style";
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var sheet = null;

  function buildSheet() {
    var c = cfg();
    var theme = read("theme") || "auto";
    var accent = read(ACCENT_KEY) || "default";
    var el = document.createElement("div");
    el.className = "skxa-sheet";
    el.id = "skxa-sheet";

    var h = '<div class="skxa-card" role="dialog" aria-modal="true" aria-label="Workspace appearance">'
      + '<div class="skxa-h"><b>Workspace appearance</b>'
      + '<button class="skxa-x" data-skxa="close" aria-label="Close">&#10005;</button></div>'
      + '<p class="skxa-s">Make the workspace yours. Study text always stays on a clean page.</p>';

    h += '<span class="skxa-lab">Theme</span><div class="skxa-seg">';
    ["light", "dark", "auto"].forEach(function (t) {
      h += '<button class="skxa-b' + (theme === t ? " on" : "") + '" data-skxa-theme="' + t + '">'
        + (t === "auto" ? "Auto" : t.charAt(0).toUpperCase() + t.slice(1)) + "</button>";
    });
    h += "</div>";

    h += '<span class="skxa-lab">Wallpaper</span><div class="skxa-wps">';
    PRESETS.forEach(function (p) {
      var on = c.kind === "preset" && c.id === p.id ? " on" : "";
      h += '<button class="skxa-wp' + on + '" data-skxa-wp="' + p.id + '" aria-label="' + esc(p.n) + '"'
        + ' style="background:' + p.css + '"><span>' + esc(p.n) + "</span></button>";
    });
    h += "</div>";

    h += '<div class="skxa-seg" style="margin-top:10px">'
      + '<button class="skxa-b' + (c.kind === "custom" ? " on" : "") + '" data-skxa="upload">Upload photo</button>'
      + '<button class="skxa-b" data-skxa-wp="none">Remove</button></div>';

    h += '<span class="skxa-lab">Background blur</span>'
      + '<input class="skxa-range" type="range" min="0" max="16" step="1" value="' + c.blur + '" data-skxa-blur aria-label="Background blur">'
      + '<div class="skxa-rowv"><span>Sharp</span><span data-skxa-blurv>' + c.blur + ' px</span></div>';

    h += '<span class="skxa-lab">Background opacity</span>'
      + '<input class="skxa-range" type="range" min="0" max="100" step="5" value="' + c.dim + '" data-skxa-dim aria-label="Background opacity">'
      + '<div class="skxa-rowv"><span>Faint</span><span data-skxa-dimv>' + c.dim + ' %</span></div>';

    h += '<span class="skxa-lab">Accent</span><div class="skxa-acc">';
    ACCENTS.forEach(function (a) {
      var bg = a.id === "default" ? "linear-gradient(135deg,#E8F3FC,#B9D9F2)" : a.a;
      h += '<button class="skxa-dot' + (accent === a.id ? " on" : "") + '" data-skxa-accent="' + a.id
        + '" aria-label="' + esc(a.n) + '" title="' + esc(a.n) + '" style="background:' + bg + '"></button>';
    });
    h += "</div>";

    h += '<input type="file" accept="image/*" data-skxa-file hidden></div>';
    el.innerHTML = h;
    return el;
  }

  function open() {
    style();
    if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet);
    sheet = buildSheet();
    document.body.appendChild(sheet);
    sheet.addEventListener("click", onSheetClick);
    var inp = sheet.querySelector("[data-skxa-file]");
    if (inp) inp.addEventListener("change", function () {
      var f = inp.files && inp.files[0];
      uploadFile(f).then(function (r) {
        if (r.ok) { say("Wallpaper set"); refreshSheet(); }
        else if (r.reason === "type") say("That file is not an image");
        else say("Could not save that image");
      });
    });
    var bl = sheet.querySelector("[data-skxa-blur]");
    if (bl) bl.addEventListener("input", function () {
      var n = setBlur(bl.value);
      var out = sheet.querySelector("[data-skxa-blurv]");
      if (out) out.textContent = n + " px";
    });
    var dm = sheet.querySelector("[data-skxa-dim]");
    if (dm) dm.addEventListener("input", function () {
      var n = setDim(dm.value);
      var out = sheet.querySelector("[data-skxa-dimv]");
      if (out) out.textContent = n + " %";
    });
    return sheet;
  }

  function close() {
    if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet);
    sheet = null;
  }

  function refreshSheet() {
    if (!sheet) return;
    var keepScroll = sheet.querySelector(".skxa-card");
    var top = keepScroll ? keepScroll.scrollTop : 0;
    close();
    open();
    var card = sheet && sheet.querySelector(".skxa-card");
    if (card) card.scrollTop = top;
  }

  function say(msg) {
    try { if (typeof window.toast === "function") { window.toast(msg); return; } } catch (e) {}
    var t = document.getElementById("toast");
    if (t) { t.textContent = msg; t.classList.add("show"); setTimeout(function () { t.classList.remove("show"); }, 2600); }
  }

  function onSheetClick(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;

    if (t.closest('[data-skxa="close"]')) { close(); return; }

    if (t.closest('[data-skxa="upload"]')) {
      var inp = sheet && sheet.querySelector("[data-skxa-file]");
      if (inp) inp.click();
      return;
    }

    var th = t.closest("[data-skxa-theme]");
    if (th) {
      setTheme(th.getAttribute("data-skxa-theme"));
      refreshSheet();
      say("Theme: " + th.getAttribute("data-skxa-theme"));
      return;
    }

    var wp = t.closest("[data-skxa-wp]");
    if (wp) {
      var id = wp.getAttribute("data-skxa-wp");
      if (id === "none") { setWallpaper("none"); say("Wallpaper removed"); }
      else { setWallpaper("preset", id); say("Wallpaper set"); }
      refreshSheet();
      return;
    }

    var ac = t.closest("[data-skxa-accent]");
    if (ac) {
      setAccent(ac.getAttribute("data-skxa-accent"));
      refreshSheet();
      say("Accent updated");
      return;
    }
  }

  /* ---------------- Settings entry ---------------- */

  function inject() {
    try {
      if (!window.st || window.st.tab !== "Settings") return;
      var sc = document.getElementById("screen");
      if (!sc || sc.querySelector("#skxa-entry")) return;

      var wrap = document.createElement("div");
      wrap.id = "skxa-entry";
      wrap.innerHTML = '<h2>Workspace appearance</h2><div class="card"><div class="rows">'
        + '<div class="srow" data-skxa="open" role="button" tabindex="0">'
        + '<div class="stx"><div class="t">Workspace appearance</div>'
        + '<div class="s">Wallpaper, blur, opacity, accent and theme</div></div>'
        + '<span class="sv">Open</span></div></div></div>';

      var placed = false;
      var heads = sc.querySelectorAll("h2");
      for (var i = 0; i < heads.length; i++) {
        if ((heads[i].textContent || "").trim() === "Appearance") {
          var anchor = heads[i].nextElementSibling || heads[i];
          anchor.parentNode.insertBefore(wrap, anchor.nextSibling);
          placed = true;
          break;
        }
      }
      if (!placed) sc.appendChild(wrap);
    } catch (e) {}
  }

  /* keep the entry present whenever Settings re-renders */
  try {
    var prevRender = window.render;
    if (typeof prevRender === "function") {
      window.render = function () {
        var r = prevRender.apply(this, arguments);
        inject();
        return r;
      };
    }
  } catch (e) {}

  document.addEventListener("click", function (ev) {
    var t = ev.target;
    if (t && t.closest && t.closest('[data-skxa="open"]')) { ev.preventDefault(); open(); }
  });
  document.addEventListener("keydown", function (ev) {
    var t = ev.target;
    if (t && t.closest && t.closest('[data-skxa="open"]') && (ev.key === "Enter" || ev.key === " ")) {
      ev.preventDefault();
      open();
    }
    if (ev.key === "Escape" && sheet) close();
  });

  /* ---------------- boot ---------------- */

  function boot() {
    style();
    /* take over the app's wallpaper painter so its own calls honour our config */
    try { window.applyWp = applyWp; } catch (e) {}
    applyAll();
    inject();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.SKAppearance = {
    open: open,
    close: close,
    cfg: cfg,
    setTheme: setTheme,
    setWallpaper: setWallpaper,
    setBlur: setBlur,
    setDim: setDim,
    setAccent: setAccent,
    uploadFile: uploadFile,
    apply: applyAll,
    presets: PRESETS.map(function (p) { return p.id; }),
    accents: ACCENTS.map(function (a) { return a.id; })
  };
})();
