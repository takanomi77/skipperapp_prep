/* SKIPPER · Unified Learning Library.
   One place for documents, video lessons, flashcards, quizzes, saved
   explanations and notes. It aggregates the real stores the app already uses
   (st.up documents, video lessons, st.notes) and never copies or fakes data. */
(function () {
  "use strict";
  if (typeof window === "undefined" || typeof document === "undefined") return;

  var ID = "skLib";
  var F = { q: "", type: "all" };

  function esc2(s) { return esc(String(s == null ? "" : s)); }
  function docs() { try { return Array.isArray(st.up) ? st.up : []; } catch (e) { return []; } }
  function vids() { try { return (window.SKVideo && SKVideo.list()) || []; } catch (e) { return []; } }
  function notes() { try { return Array.isArray(st.notes) ? st.notes : []; } catch (e) { return []; } }

  function items() {
    var out = [];
    docs().forEach(function (d) {
      out.push({
        type: "doc", id: d.id, title: String(d.t || d.name || "Document"),
        meta: String(d.c || "Document"), at: d.at || d.last || 0
      });
    });
    vids().forEach(function (v) {
      var bits = [];
      bits.push(v.kind === "youtube" ? "YouTube" : v.kind === "file" ? "Video file" : "Link");
      if (v.transcript && v.transcript.length) bits.push(v.transcript.length + " transcript lines");
      if (v.analysis) bits.push(v.analysis.engine === "ai" ? "AI notes" : "on-device notes");
      out.push({ type: "video", id: v.id, title: v.title, meta: bits.join(" · "), at: v.added || 0 });
    });
    vids().forEach(function (v) {
      if (!v.analysis) return;
      (v.analysis.cards || []).forEach(function (c, i) {
        out.push({ type: "card", id: v.id, vid: v.id, idx: i, title: c.q, meta: "Flashcard · " + v.title, at: v.added || 0 });
      });
      (v.analysis.quiz || []).forEach(function (q, i) {
        out.push({ type: "quiz", id: v.id, vid: v.id, idx: i, title: q.q, meta: "Quiz question · " + v.title, at: v.added || 0 });
      });
    });
    notes().forEach(function (n) {
      var x = String(n.x || "");
      out.push({
        type: "note", id: n.id, title: x.split("\n")[0].slice(0, 90) || "Note",
        meta: (n.src === "video" ? "Video notes" : "Note") + " · " + x.length + " chars",
        body: x, at: n.at || 0
      });
    });
    return out.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
  }

  function filtered() {
    var all = items();
    var q = F.q.trim().toLowerCase();
    return all.filter(function (i) {
      if (F.type !== "all" && i.type !== F.type) return false;
      if (!q) return true;
      return (i.title + " " + i.meta + " " + (i.body || "")).toLowerCase().indexOf(q) >= 0;
    });
  }

  function counts() {
    var c = { all: 0, doc: 0, video: 0, note: 0, card: 0, quiz: 0 };
    items().forEach(function (i) { c.all++; c[i.type] = (c[i.type] || 0) + 1; });
    return c;
  }

  var LABEL = { all: "Everything", doc: "Documents", video: "Videos", note: "Notes", card: "Flashcards", quiz: "Quizzes" };

  function html() {
    var c = counts(), list = filtered();
    return '<section id="' + ID + '" class="skl">' +
      '<div class="sklhead"><div><h2>All your learning</h2>' +
      '<p class="sklmeta">' + c.all + ' items · documents, videos, notes, flashcards and quizzes in one place</p></div></div>' +
      '<div class="sklbar">' +
        '<input class="sklin" id="sklq" type="search" placeholder="Search everything…" value="' + esc2(F.q) + '">' +
      '</div>' +
      '<div class="sklchips">' + Object.keys(LABEL).map(function (k) {
        return '<button class="sklchip' + (F.type === k ? " on" : "") + '" data-sklf="' + k + '">' + LABEL[k] + ' <span>' + (c[k] || 0) + '</span></button>';
      }).join("") + '</div>' +
      (list.length ? '<div class="skllist">' + list.slice(0, 120).map(function (i, idx) {
        var tag = i.type === "doc" ? "DOC" : i.type === "video" ? "VIDEO" : i.type === "note" ? "NOTE" : i.type === "card" ? "CARD" : "QUIZ";
        return '<div class="sklrow" data-skli="' + idx + '">' +
          '<span class="skltag ' + i.type + '">' + tag + '</span>' +
          '<span class="sklbody"><span class="sklt">' + esc2(i.title) + '</span><span class="sklm">' + esc2(i.meta) + '</span>' +
          (i.body ? '<span class="sklpre" data-preview="' + idx + '" hidden>' + esc2(i.body.slice(0, 900)) + '</span>' : '') +
          '</span>' +
          '<button class="sklgo" data-sklo="' + idx + '">Open</button></div>';
      }).join("") + '</div>'
        : '<div class="sklempty">Nothing matches that yet. Upload a document or add a video lesson to fill your Library.</div>') +
      '<div class="sklhidden" data-sklmap hidden></div>' +
    '</section>';
  }

  function css() {
    if (document.getElementById("sklCss")) return;
    var s = document.createElement("style");
    s.id = "sklCss";
    s.textContent = [
      ".skl{margin:18px 0 8px;padding:16px;border-radius:20px;border:1px solid var(--line,rgba(23,43,64,.1));background:var(--card,#fff);max-width:100%;box-sizing:border-box}",
      ".sklhead h2{margin:0;font-size:15px}",
      ".sklmeta{margin:3px 0 12px;font-size:11.5px;color:var(--muted,#64748B)}",
      ".sklbar{margin-bottom:10px}",
      ".sklin{width:100%;box-sizing:border-box;border:1px solid var(--line,rgba(23,43,64,.14));border-radius:12px;padding:10px 12px;font:inherit;background:var(--field,#fff);color:inherit}",
      ".sklchips{display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;margin-bottom:6px}",
      ".sklchip{white-space:nowrap;border:1px solid var(--line,rgba(23,43,64,.12));background:transparent;color:inherit;border-radius:999px;padding:6px 11px;font:inherit;font-size:12px;font-weight:650;cursor:pointer}",
      ".sklchip.on{background:var(--sk-actink,#528DBB);color:#fff;border-color:transparent}",
      ".sklchip span{opacity:.7;font-weight:800;margin-left:3px}",
      ".skllist{display:grid;gap:7px}",
      ".sklrow{display:flex;align-items:center;gap:9px;padding:9px 10px;border-radius:12px;border:1px solid var(--line,rgba(23,43,64,.07));background:var(--soft,rgba(232,243,252,.4));min-width:0}",
      ".skltag{flex:0 0 auto;font-size:9.5px;font-weight:800;letter-spacing:.06em;padding:3px 7px;border-radius:6px;background:rgba(82,141,187,.14);color:var(--sk-actink,#528DBB)}",
      ".skltag.video{background:rgba(233,184,91,.2);color:#8a5a1e}",
      ".skltag.note{background:rgba(47,158,99,.16);color:#22694a}",
      ".skltag.card,.skltag.quiz{background:rgba(100,116,139,.16);color:#475569}",
      ".sklbody{min-width:0;flex:1;display:block}",
      ".sklt{display:block;font-size:13px;font-weight:650;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".sklm{display:block;font-size:11px;color:var(--muted,#64748B);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      ".sklpre{display:block;white-space:pre-wrap;font-size:12px;line-height:1.5;margin-top:7px;padding:9px;border-radius:9px;background:rgba(23,43,64,.04);max-height:240px;overflow:auto}",
      ".sklgo{flex:0 0 auto;border:1px solid var(--line,rgba(23,43,64,.14));background:transparent;color:inherit;border-radius:999px;padding:6px 11px;font:inherit;font-size:11.5px;font-weight:700;cursor:pointer}",
      ".sklempty{font-size:12.5px;color:var(--muted,#64748B);padding:14px 4px}",
      "@media(min-width:768px){.skl{padding:18px}}"
    ].join("");
    document.head.appendChild(s);
  }

  function openItem(it) {
    try {
      if (it.type === "doc") {
        var row = document.querySelector('[data-l="doc"][data-v="' + it.id + '"]');
        if (row) { row.click(); return; }
        toast("Open the document from the grid above");
        return;
      }
      if (it.type === "video") { if (window.SKVideo) SKVideo.openId(it.id); return; }
      if (it.type === "card" || it.type === "quiz") {
        if (window.SKVideo) SKVideo.openId(it.vid, it.type === "card" ? "cards" : "quiz");
        return;
      }
      if (it.type === "note") { toast("Expanded below"); return; }
    } catch (e) { toast("Could not open that item"); }
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest("[data-sklf],[data-sklo]") : null;
    if (!t) return;
    if (t.dataset.sklf) {
      F.type = t.dataset.sklf;
      repaint();
      return;
    }
    if (t.dataset.sklo != null) {
      var list = filtered();
      var it = list[+t.dataset.sklo];
      if (!it) return;
      if (it.type === "note") {
        var pv = document.querySelector('[data-preview="' + t.dataset.sklo + '"]');
        if (pv) { pv.hidden = !pv.hidden; t.textContent = pv.hidden ? "Open" : "Close"; }
        return;
      }
      openItem(it);
    }
  }, true);

  var tmr = null;
  document.addEventListener("input", function (ev) {
    if (!ev.target || ev.target.id !== "sklq") return;
    F.q = ev.target.value || "";
    clearTimeout(tmr);
    tmr = setTimeout(function () {
      repaint();
      var box = document.getElementById("sklq");
      if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
    }, 220);
  }, true);

  function repaint() {
    var host = document.getElementById(ID);
    if (!host) return;
    var holder = document.createElement("div");
    holder.innerHTML = html();
    host.replaceWith(holder.firstChild);
  }

  var _r = window.render;
  window.render = function () {
    try { if (typeof _r === "function") _r.apply(this, arguments); } catch (e) {}
    try {
      if (!st || st.tab !== "Library") return;
      var host = document.getElementById("screen");
      if (!host || document.getElementById(ID)) return;
      css();
      var holder = document.createElement("div");
      holder.innerHTML = html();
      host.appendChild(holder.firstChild);
    } catch (e) {}
  };

  window.SKLibrary = {
    items: items,
    filtered: filtered,
    counts: counts,
    search: function (q) { F.q = q || ""; return filtered(); },
    filter: function (t) { F.type = t || "all"; return filtered(); }
  };
})();
