/* SKIPPER · Video Learning engine.
   Real ingest (file / direct URL / YouTube embed), timestamped transcript,
   analysis, flashcards, quiz, and document-grounded questions.

   Honesty rules baked in:
   - Nothing is claimed to be watched unless a transcript or the media exists.
   - When no AI key is configured the analysis is labelled "on-device" and is
     computed from the actual transcript (extractive), never invented.
   - YouTube captions are not fetched: the UI says so and offers transcript
     paste / subtitle upload instead of pretending. */
(function () {
  "use strict";
  if (typeof window === "undefined" || typeof document === "undefined") return;

  var KEY = "skvid";
  var V = { list: [], cur: "", tab: "notes", q: "", busy: "", err: "", aiOk: null, ask: "" };

  function load() {
    var v = null;
    try { v = ls(KEY); } catch (e) { v = null; }
    V.list = Array.isArray(v) ? v : [];
  }
  function save() {
    try { ls(KEY, V.list); } catch (e) {}
  }
  function rec(id) {
    for (var i = 0; i < V.list.length; i++) if (V.list[i].id === id) return V.list[i];
    return null;
  }
  function current() { return V.cur ? rec(V.cur) : null; }
  function esc2(s) { return esc(String(s == null ? "" : s)); }

  /* ---------- time helpers ---------- */
  function mmss(t) {
    t = Math.max(0, Math.round(Number(t) || 0));
    var m = Math.floor(t / 60), s = t % 60;
    if (m >= 60) {
      var h = Math.floor(m / 60);
      return h + ":" + String(m % 60).padStart(2, "0") + ":" + String(s).padStart(2, "0");
    }
    return m + ":" + String(s).padStart(2, "0");
  }
  function toSec(str) {
    var p = String(str).trim().split(":");
    if (p.length === 3) return (+p[0]) * 3600 + (+p[1]) * 60 + (+p[2] || 0);
    if (p.length === 2) return (+p[0]) * 60 + (+p[1] || 0);
    return +p[0] || 0;
  }

  /* ---------- transcript parsing ---------- */
  function parseSubtitle(text) {
    var rows = String(text).replace(/\r/g, "").split("\n");
    var out = [], seen = {};
    for (var i = 0; i < rows.length; i++) {
      var line = rows[i];
      var m = line.match(/(\d{1,2}:\d{2}(?::\d{2})?)[.,]?\d*\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?)/);
      if (!m) continue;
      var t = Math.round(toSec(m[1]));
      var buf = [];
      for (var j = i + 1; j < rows.length && rows[j].trim() && !/\d{1,2}:\d{2}.*-->/.test(rows[j]); j++) {
        buf.push(rows[j].replace(/<[^>]+>/g, "").trim());
      }
      var x = buf.join(" ").replace(/\s+/g, " ").trim();
      if (x && !seen[t]) { seen[t] = 1; out.push({ t: t, x: x }); }
    }
    return out;
  }
  function parsePlain(text) {
    var lines = String(text).replace(/\r/g, "").split("\n");
    var out = [], clock = 0;
    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i].trim();
      if (!raw) continue;
      var m = raw.match(/^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?[\s\-–:]*([\s\S]*)$/);
      if (m && m[2].trim()) {
        clock = Math.round(toSec(m[1]));
        out.push({ t: clock, x: m[2].trim() });
        continue;
      }
      var words = raw.split(/\s+/).length;
      out.push({ t: clock, x: raw });
      clock += Math.max(1, Math.round(words / 2.5));
    }
    return out;
  }
  function parseTranscript(text) {
    var t = String(text || "");
    if (!t.trim()) return [];
    if (/\d{1,2}:\d{2}.*-->/.test(t)) return parseSubtitle(t);
    return parsePlain(t);
  }

  /* ---------- on-device analysis (no AI key needed) ---------- */
  var STOP = ("a an the and or but if then than that this these those of in on at to for from by with without into onto as is are was were be been being it its it's you your we our they their he she his her i me my not no do does did so such very can could should would may might will just also more most much many about after before over under between during while when where which who whom what how why all any each other some there here up down out off again own same too only own"
  ).split(/\s+/);
  var STOPSET = {};
  STOP.forEach(function (w) { STOPSET[w] = 1; });

  function words(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9\s'-]/g, " ").split(/\s+/).filter(function (w) {
      return w.length > 2 && !STOPSET[w];
    });
  }
  function sentencesOf(segs) {
    var out = [];
    segs.forEach(function (s) {
      var parts = String(s.x).split(/(?<=[.!?])\s+/);
      parts.forEach(function (p) {
        var t = p.trim();
        if (t.length > 24) out.push({ t: s.t, x: t });
      });
    });
    return out;
  }
  function analyseOnDevice(title, segs) {
    var all = segs.map(function (s) { return s.x; }).join(" ");
    var freq = {};
    words(all).forEach(function (w) { freq[w] = (freq[w] || 0) + 1; });
    var terms = Object.keys(freq).sort(function (a, b) { return freq[b] - freq[a]; }).slice(0, 40);

    var sents = sentencesOf(segs);
    var scored = sents.map(function (s, i) {
      var ws = words(s.x), sc = 0;
      ws.forEach(function (w) { sc += Math.min(freq[w] || 0, 12); });
      sc = sc / Math.sqrt(ws.length + 3);
      if (i < 2) sc *= 1.15;
      return { s: s, sc: sc, i: i };
    }).sort(function (a, b) { return b.sc - a.sc; });

    var summary = scored.slice(0, 5).sort(function (a, b) { return a.i - b.i; })
      .map(function (r) { return r.s.x; }).join(" ");

    var concepts = [], used = {};
    terms.forEach(function (term) {
      if (concepts.length >= 8 || used[term]) return;
      var host = null;
      for (var i = 0; i < sents.length; i++) {
        if (sents[i].x.toLowerCase().indexOf(term) >= 0) { host = sents[i]; break; }
      }
      if (!host) return;
      used[term] = 1;
      concepts.push({ term: term, explain: host.x, t: host.t });
    });

    var moments = scored.slice(0, 6).sort(function (a, b) { return a.s.t - b.s.t; })
      .map(function (r) {
        var label = r.s.x.split(/\s+/).slice(0, 9).join(" ");
        return { t: r.s.t, label: label + (r.s.x.split(/\s+/).length > 9 ? "…" : "") };
      });

    var cards = concepts.slice(0, 8).map(function (c) {
      var re = new RegExp("\\b" + c.term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i");
      return { q: c.explain.replace(re, "_____"), a: c.term, t: c.t };
    });

    var quiz = [];
    var pool = concepts.map(function (c) { return c.term; });
    concepts.slice(0, 5).forEach(function (c, i) {
      var distract = pool.filter(function (x) { return x !== c.term; });
      var opts = [c.term];
      for (var k = 0; k < 3 && distract.length; k++) {
        opts.push(distract.splice((i + k * 3) % distract.length, 1)[0]);
      }
      var correct = opts.indexOf(c.term);
      var re = new RegExp("\\b" + c.term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i");
      quiz.push({ q: c.explain.replace(re, "_____"), options: opts, correct: correct, t: c.t });
    });

    var defs = sents.filter(function (s) { return /\b(is|are|means|refers to|defined as)\b/i.test(s.x); }).slice(0, 4);
    var steps = sents.filter(function (s) { return /\b(first|then|next|finally|step|because|therefore)\b/i.test(s.x); }).slice(0, 4);

    return {
      engine: "on-device",
      summary: summary,
      notes: [
        { h: "Key ideas", items: scored.slice(0, 5).sort(function (a, b) { return a.i - b.i; }).map(function (r) { return r.s.x; }) },
        { h: "Definitions", items: defs.map(function (s) { return s.x; }) },
        { h: "Process and reasoning", items: steps.map(function (s) { return s.x; }) }
      ].filter(function (s) { return s.items.length; }),
      concepts: concepts,
      moments: moments,
      cards: cards,
      quiz: quiz,
      nextSteps: []
    };
  }

  /* ---------- AI analysis ---------- */
  function aiReady() {
    if (V.aiOk !== null) return Promise.resolve(V.aiOk);
    return fetch("/api/ai/status", { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        V.aiOk = !!(j && ((j.providers && j.providers.length) || j.default));
        return V.aiOk;
      })
      .catch(function () { V.aiOk = false; return false; });
  }

  function transcriptText(r, cap) {
    var out = "", n = cap || 12000;
    for (var i = 0; i < r.transcript.length; i++) {
      var line = "[" + mmss(r.transcript[i].t) + "] " + r.transcript[i].x + "\n";
      if (out.length + line.length > n) break;
      out += line;
    }
    return out;
  }

  function normaliseAI(j, segs) {
    if (!j || typeof j !== "object") return null;
    var out = { engine: "ai", summary: String(j.summary || "").trim(), notes: [], concepts: [], moments: [], cards: [], quiz: [], nextSteps: [] };
    (Array.isArray(j.notes) ? j.notes : []).forEach(function (n) {
      if (n && n.h && Array.isArray(n.items)) out.notes.push({ h: String(n.h).slice(0, 80), items: n.items.slice(0, 8).map(function (x) { return String(x).slice(0, 400); }) });
    });
    (Array.isArray(j.concepts) ? j.concepts : []).forEach(function (c) {
      if (c && c.term) out.concepts.push({ term: String(c.term).slice(0, 60), explain: String(c.explain || "").slice(0, 400), t: Math.max(0, Number(c.t) || 0) });
    });
    (Array.isArray(j.moments) ? j.moments : []).forEach(function (m) {
      if (m) out.moments.push({ t: Math.max(0, Number(m.t) || 0), label: String(m.label || "").slice(0, 120) });
    });
    (Array.isArray(j.cards) ? j.cards : []).forEach(function (c) {
      if (c && c.q && c.a) out.cards.push({ q: String(c.q).slice(0, 300), a: String(c.a).slice(0, 300), t: Math.max(0, Number(c.t) || 0) });
    });
    (Array.isArray(j.quiz) ? j.quiz : []).forEach(function (q) {
      if (q && q.q && Array.isArray(q.options) && q.options.length >= 2) {
        out.quiz.push({ q: String(q.q).slice(0, 300), options: q.options.slice(0, 5).map(function (o) { return String(o).slice(0, 160); }), correct: Math.max(0, Math.min(q.options.length - 1, Number(q.correct) || 0)), t: Math.max(0, Number(q.t) || 0) });
      }
    });
    (Array.isArray(j.nextSteps) ? j.nextSteps : []).forEach(function (s) {
      if (s) out.nextSteps.push(String(s).slice(0, 200));
    });
    if (!out.summary && !out.notes.length && !out.concepts.length) return null;
    if (!out.moments.length && out.concepts.length) {
      out.moments = out.concepts.slice(0, 5).map(function (c) { return { t: c.t, label: c.term }; });
    }
    return out;
  }

  function analyseAI(r) {
    var prompt = "Video title: " + r.title + "\nTranscript with [mm:ss] timestamps:\n" + transcriptText(r) +
      "\n\nReturn ONLY JSON with this shape: {\"summary\":string,\"notes\":[{\"h\":string,\"items\":[string]}],\"concepts\":[{\"term\":string,\"explain\":string,\"t\":number}],\"moments\":[{\"t\":number,\"label\":string}],\"cards\":[{\"q\":string,\"a\":string,\"t\":number}],\"quiz\":[{\"q\":string,\"options\":[string],\"correct\":number,\"t\":number}],\"nextSteps\":[string]}. " +
      "Use only facts present in the transcript. Timestamps must be seconds taken from the transcript.";
    return fetch("/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system: "You turn lecture transcripts into accurate study material. Never invent content that is not in the transcript. Answer with JSON only.",
        prompt: prompt,
        json: true,
        max: 2600,
        temp: 0.2
      })
    }).then(function (res) {
      return res.json().then(function (j) {
        if (!res.ok) throw new Error((j && j.error) || ("AI returned HTTP " + res.status));
        var parsed = null;
        try { parsed = JSON.parse(String(j.text || "").replace(/^```(?:json)?/i, "").replace(/```$/, "").trim()); } catch (e) { parsed = null; }
        var norm = normaliseAI(parsed, r.transcript);
        if (!norm) throw new Error("the model did not return usable study material");
        return norm;
      });
    });
  }

  /* ---------- storage of media blobs ---------- */
  var DB = { db: null, ok: false, tried: false };
  function openDB() {
    return new Promise(function (res) {
      if (DB.ok) return res(DB.db);
      if (!window.indexedDB || DB.tried) return res(null);
      DB.tried = true;
      var rq;
      try { rq = indexedDB.open("skipper-video", 1); } catch (e) { return res(null); }
      rq.onupgradeneeded = function () {
        var db = rq.result;
        if (!db.objectStoreNames.contains("files")) db.createObjectStore("files", { keyPath: "id" });
      };
      rq.onsuccess = function () { DB.db = rq.result; DB.ok = true; res(DB.db); };
      rq.onerror = function () { res(null); };
    });
  }
  function putBlob(id, blob) {
    return openDB().then(function (db) {
      if (!db) return false;
      return new Promise(function (res) {
        try {
          var t = db.transaction("files", "readwrite");
          t.objectStore("files").put({ id: id, blob: blob, at: Date.now() });
          t.oncomplete = function () { res(true); };
          t.onerror = function () { res(false); };
        } catch (e) { res(false); }
      });
    });
  }
  function getBlob(id) {
    return openDB().then(function (db) {
      if (!db) return null;
      return new Promise(function (res) {
        try {
          var t = db.transaction("files", "readonly");
          var rq = t.objectStore("files").get(id);
          rq.onsuccess = function () { res(rq.result ? rq.result.blob : null); };
          rq.onerror = function () { res(null); };
        } catch (e) { res(null); }
      });
    });
  }
  function delBlob(id) {
    return openDB().then(function (db) {
      if (!db) return false;
      try { db.transaction("files", "readwrite").objectStore("files").delete(id); } catch (e) {}
      return true;
    });
  }

  var urls = {};
  function mediaUrl(r, cb) {
    if (r.kind !== "file") return cb(r.src);
    if (urls[r.id]) return cb(urls[r.id]);
    getBlob(r.id).then(function (b) {
      if (!b) return cb("");
      try { urls[r.id] = URL.createObjectURL(b); } catch (e) { return cb(""); }
      cb(urls[r.id]);
    });
  }

  /* ---------- styles ---------- */
  function css() {
    if (document.getElementById("skvCss")) return;
    var s = document.createElement("style");
    s.id = "skvCss";
    s.textContent = [
      ".skv{display:block;max-width:100%}",
      ".skvhead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px}",
      ".skvhead h1{font-size:26px;line-height:1.1;margin:0 0 4px}",
      ".skvcard{background:var(--card,#fff);border:1px solid var(--line,rgba(23,43,64,.1));border-radius:18px;padding:14px;margin-bottom:12px;max-width:100%;box-sizing:border-box}",
      ".skvrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}",
      ".skvin,.skvta{width:100%;box-sizing:border-box;border:1px solid var(--line,rgba(23,43,64,.14));border-radius:12px;padding:10px 12px;font:inherit;background:var(--field,#fff);color:inherit}",
      ".skvta{min-height:90px;resize:vertical}",
      ".skvbtn{border:1px solid var(--line,rgba(23,43,64,.14));background:var(--chip,rgba(82,141,187,.1));color:inherit;border-radius:999px;padding:9px 14px;font:inherit;font-weight:600;cursor:pointer}",
      ".skvbtn.cta{background:var(--sk-actink,#528DBB);color:#fff;border-color:transparent}",
      ".skvbtn:disabled{opacity:.55;cursor:default}",
      ".skvlist{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;margin-bottom:16px}",
      ".skvitem{display:flex;gap:10px;align-items:center;border:1px solid var(--line,rgba(23,43,64,.1));border-radius:14px;padding:10px;cursor:pointer;background:var(--card,#fff);text-align:left}",
      ".skvitem.on{outline:2px solid var(--sk-actink,#528DBB)}",
      ".skvitem .nm{font-weight:650;font-size:13.5px;line-height:1.25;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}",
      ".skvitem .mt{font-size:11.5px;color:var(--muted,#64748B)}",
      ".skvplayer{width:100%;max-width:100%;border-radius:14px;background:#0b1622;display:block}",
      ".skvframe{position:relative;width:100%;padding-top:56.25%;border-radius:14px;overflow:hidden;background:#0b1622}",
      ".skvframe iframe{position:absolute;inset:0;width:100%;height:100%;border:0}",
      ".skvtabs{display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;margin:12px 0}",
      ".skvtab{white-space:nowrap;border-radius:999px;padding:7px 12px;font-size:12.5px;font-weight:650;border:1px solid var(--line,rgba(23,43,64,.12));background:transparent;color:inherit;cursor:pointer}",
      ".skvtab.on{background:var(--sk-actink,#528DBB);color:#fff;border-color:transparent}",
      ".skvseg{display:flex;gap:10px;padding:8px 0;border-bottom:1px solid var(--line,rgba(23,43,64,.08));cursor:pointer}",
      ".skvseg .tm{font-variant-numeric:tabular-nums;font-size:11.5px;color:var(--sk-actink,#528DBB);font-weight:700;min-width:44px}",
      ".skvseg .tx{font-size:13px;line-height:1.45}",
      ".skvchip{display:inline-block;font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;background:rgba(82,141,187,.12);color:var(--sk-actink,#528DBB)}",
      ".skvnote h4{margin:12px 0 6px;font-size:13px;letter-spacing:.02em}",
      ".skvnote ul{margin:0;padding-left:18px}.skvnote li{font-size:13px;line-height:1.5;margin-bottom:6px}",
      ".skvopt{display:block;width:100%;text-align:left;margin-bottom:6px;border:1px solid var(--line,rgba(23,43,64,.14));border-radius:10px;padding:9px 11px;background:transparent;color:inherit;font:inherit;cursor:pointer}",
      ".skvopt.ok{border-color:#2f9e63;background:rgba(47,158,99,.12)}",
      ".skvopt.bad{border-color:#c0503f;background:rgba(192,80,63,.1)}",
      ".skvwarn{font-size:12.5px;line-height:1.5;color:#8a5a1e;background:rgba(233,184,91,.16);border:1px solid rgba(233,184,91,.45);border-radius:12px;padding:10px 12px;margin-bottom:12px}",
      ".skverr{font-size:12.5px;color:#a3342a;background:rgba(192,80,63,.1);border:1px solid rgba(192,80,63,.3);border-radius:12px;padding:10px 12px;margin-bottom:12px}",
      ".skvgrid{display:grid;grid-template-columns:1fr;gap:14px}",
      "@media(min-width:1024px){.skvgrid{grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);align-items:start}.skvhead h1{font-size:30px}}",
      ".skvmini{font-size:11.5px;color:var(--muted,#64748B)}"
    ].join("");
    document.head.appendChild(s);
  }

  /* ---------- render ---------- */
  function ingestHtml() {
    return '<div class="skvcard">' +
      '<div class="skvrow" style="justify-content:space-between"><strong style="font-size:14px">Add a lesson</strong><span class="skvmini">Video file, direct link, or YouTube</span></div>' +
      '<div class="skvrow" style="margin-top:10px">' +
        '<label class="skvbtn" for="skvFile">Upload video file</label>' +
        '<input id="skvFile" type="file" accept="video/*" hidden>' +
      '</div>' +
      '<div class="skvrow" style="margin-top:10px">' +
        '<input class="skvin" id="skvUrl" placeholder="https://… video link or YouTube URL" style="flex:1;min-width:180px">' +
        '<button class="skvbtn" data-sk="addurl">Add link</button>' +
      '</div>' +
      '<div style="margin-top:12px"><div class="skvmini" style="margin-bottom:6px">Transcript (needed for notes, flashcards and quizzes). Paste it, or upload a .srt / .vtt / .txt file.</div>' +
        '<textarea class="skvta" id="skvTr" placeholder="[00:00] Welcome to this lecture on…&#10;[01:20] The first concept is…"></textarea>' +
        '<div class="skvrow" style="margin-top:8px">' +
          '<label class="skvbtn" for="skvSub">Upload subtitles</label>' +
          '<input id="skvSub" type="file" accept=".srt,.vtt,.txt,text/plain" hidden>' +
          '<button class="skvbtn cta" data-sk="addpaste">Add with transcript</button>' +
        '</div>' +
      '</div>' +
      '<div class="skvwarn" style="margin-top:12px">SKIPPER cannot download YouTube captions automatically. Upload the video file or paste the transcript and everything below works on the real text — nothing is invented.</div>' +
    '</div>';
  }

  function listHtml() {
    if (!V.list.length) {
      return '<div class="skvcard" style="text-align:center"><div style="font-size:14px;font-weight:650;margin-bottom:6px">No lessons yet</div>' +
        '<div class="skvmini">Add a lecture recording, tutorial or transcript to build notes, flashcards and quizzes from it.</div></div>';
    }
    return '<div class="skvlist">' + V.list.map(function (r) {
      var bits = [];
      bits.push(r.transcript && r.transcript.length ? (r.transcript.length + " lines") : "no transcript");
      if (r.analysis) bits.push(r.analysis.engine === "ai" ? "AI analysed" : "analysed on-device");
      return '<button class="skvitem' + (V.cur === r.id ? " on" : "") + '" data-sk="open" data-id="' + esc2(r.id) + '">' +
        '<span class="skvchip">' + (r.kind === "youtube" ? "YT" : r.kind === "file" ? "FILE" : "URL") + '</span>' +
        '<span style="min-width:0"><span class="nm">' + esc2(r.title) + '</span><span class="mt">' + esc2(bits.join(" · ")) + '</span></span>' +
      '</button>';
    }).join("") + '</div>';
  }

  function playerHtml(r) {
    if (r.kind === "youtube" && r.embed) {
      return '<div class="skvframe"><iframe src="' + esc2(r.embed) + '" title="' + esc2(r.title) + '" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen loading="lazy"></iframe></div>';
    }
    if (r.kind === "file" && !urls[r.id]) {
      return '<div class="skvcard"><div class="skvmini">Loading the saved video…</div></div>';
    }
    var src = r.kind === "file" ? urls[r.id] : r.src;
    if (!src) return '<div class="skvwarn">This video file is no longer stored on this device. Add it again to play it here; your notes and transcript are still saved.</div>';
    return '<video class="skvplayer" id="skvPlayer" controls preload="metadata" src="' + esc2(src) + '"></video>';
  }

  function notesHtml(r) {
    var a = r.analysis;
    if (!a) return emptyAnalysis(r);
    var h = '<div class="skvcard"><div class="skvrow" style="justify-content:space-between;margin-bottom:8px">' +
      '<span class="skvchip">' + (a.engine === "ai" ? "AI analysis" : "On-device analysis") + '</span>' +
      '<span class="skvmini">from ' + r.transcript.length + ' transcript lines</span></div>' +
      (a.engine === "ai" ? "" : '<div class="skvwarn" style="margin-bottom:10px">No AI key is connected, so these notes are extracted directly from the transcript by SKIPPER on your device. Connect a provider in Settings for written explanations.</div>');
    if (a.summary) h += '<div class="skvnote"><h4>Summary</h4><div style="font-size:13.5px;line-height:1.6">' + esc2(a.summary) + '</div></div>';
    (a.notes || []).forEach(function (sec) {
      h += '<div class="skvnote"><h4>' + esc2(sec.h) + '</h4><ul>' + sec.items.map(function (i) { return '<li>' + esc2(i) + '</li>'; }).join("") + '</ul></div>';
    });
    h += '</div>';
    h += '<div class="skvcard"><div class="skvrow" style="justify-content:space-between"><strong style="font-size:13.5px">Key moments</strong><span class="skvmini">tap to jump</span></div>' +
      (a.moments || []).map(function (m) {
        return '<div class="skvseg" data-sk="seek" data-t="' + (m.t || 0) + '"><span class="tm">' + mmss(m.t) + '</span><span class="tx">' + esc2(m.label) + '</span></div>';
      }).join("") + '</div>';
    if ((a.nextSteps || []).length) {
      h += '<div class="skvcard"><strong style="font-size:13.5px">What to study next</strong><ul class="skvnote" style="padding-left:18px;margin-top:8px">' +
        a.nextSteps.map(function (s) { return '<li>' + esc2(s) + '</li>'; }).join("") + '</ul></div>';
    }
    h += '<div class="skvrow"><button class="skvbtn" data-sk="tonotes">Save summary to Notes</button>' +
      '<button class="skvbtn" data-sk="toflash">Send cards to Practice</button>' +
      '<button class="skvbtn" data-sk="reanalyse">Re-analyse</button></div>';
    return h;
  }

  function emptyAnalysis(r) {
    if (!r.transcript || !r.transcript.length) {
      return '<div class="skvcard"><div style="font-weight:650;margin-bottom:6px">A transcript is needed</div>' +
        '<div class="skvmini" style="margin-bottom:10px">SKIPPER will not guess what a video says. Paste the transcript or upload a .srt/.vtt file, then analyse.</div>' +
        '<textarea class="skvta" id="skvTr2" placeholder="Paste the transcript here…"></textarea>' +
        '<div class="skvrow" style="margin-top:8px"><button class="skvbtn cta" data-sk="savetr">Save transcript</button>' +
        '<label class="skvbtn" for="skvSub2">Upload subtitles</label><input id="skvSub2" type="file" accept=".srt,.vtt,.txt,text/plain" hidden></div></div>';
    }
    return '<div class="skvcard"><div style="font-weight:650;margin-bottom:6px">Ready to analyse</div>' +
      '<div class="skvmini" style="margin-bottom:10px">' + r.transcript.length + ' transcript lines. SKIPPER will build notes, key concepts, flashcards and a quiz from this text.</div>' +
      '<button class="skvbtn cta" data-sk="analyse">Analyse this lesson</button></div>';
  }

  function transcriptHtml(r) {
    if (!r.transcript || !r.transcript.length) return emptyAnalysis(r);
    return '<div class="skvcard"><div class="skvrow" style="justify-content:space-between;margin-bottom:6px"><strong style="font-size:13.5px">Transcript</strong><span class="skvmini">tap a line to jump</span></div>' +
      r.transcript.map(function (s) {
        return '<div class="skvseg" data-sk="seek" data-t="' + (s.t || 0) + '"><span class="tm">' + mmss(s.t) + '</span><span class="tx">' + esc2(s.x) + '</span></div>';
      }).join("") + '</div>';
  }

  function conceptsHtml(r) {
    var a = r.analysis;
    if (!a || !(a.concepts || []).length) return '<div class="skvcard"><div class="skvmini">Concepts appear here after analysis.</div></div>';
    return '<div class="skvcard">' + a.concepts.map(function (c) {
      return '<div style="padding:9px 0;border-bottom:1px solid var(--line,rgba(23,43,64,.08))">' +
        '<div class="skvrow" style="justify-content:space-between"><strong style="font-size:13.5px">' + esc2(c.term) + '</strong>' +
        '<span class="skvchip" data-sk="seek" data-t="' + (c.t || 0) + '" style="cursor:pointer">' + mmss(c.t) + '</span></div>' +
        '<div style="font-size:12.5px;line-height:1.5;margin-top:4px;color:var(--muted,#64748B)">' + esc2(c.explain) + '</div></div>';
    }).join("") + '</div>';
  }

  function cardsHtml(r) {
    var a = r.analysis;
    if (!a || !(a.cards || []).length) return '<div class="skvcard"><div class="skvmini">Flashcards appear here after analysis.</div></div>';
    return '<div class="skvcard"><div class="skvmini" style="margin-bottom:8px">' + a.cards.length + ' cards from this lesson</div>' +
      a.cards.map(function (c, i) {
        return '<div style="padding:9px 0;border-bottom:1px solid var(--line,rgba(23,43,64,.08))">' +
          '<div style="font-size:13px;line-height:1.5">' + esc2(c.q) + '</div>' +
          '<button class="skvbtn" style="margin-top:6px;font-size:12px" data-sk="flip" data-i="' + i + '">Show answer</button>' +
          '<div class="skvmini" data-ans="' + i + '" hidden style="margin-top:6px;font-weight:650">' + esc2(c.a) + '</div></div>';
      }).join("") + '</div>';
  }

  function quizHtml(r) {
    var a = r.analysis;
    if (!a || !(a.quiz || []).length) return '<div class="skvcard"><div class="skvmini">A quiz appears here after analysis.</div></div>';
    var score = r.quizScore;
    return '<div class="skvcard"><div class="skvrow" style="justify-content:space-between;margin-bottom:8px"><strong style="font-size:13.5px">Check your understanding</strong>' +
      (typeof score === "number" ? '<span class="skvchip">' + score + ' / ' + a.quiz.length + '</span>' : "") + '</div>' +
      a.quiz.map(function (q, qi) {
        return '<div style="padding:10px 0;border-bottom:1px solid var(--line,rgba(23,43,64,.08))">' +
          '<div style="font-size:13px;line-height:1.5;margin-bottom:7px">' + (qi + 1) + '. ' + esc2(q.q) + '</div>' +
          q.options.map(function (o, oi) {
            return '<button class="skvopt" data-sk="quiz" data-q="' + qi + '" data-o="' + oi + '">' + esc2(o) + '</button>';
          }).join("") + '</div>';
      }).join("") + '</div>';
  }

  function askHtml(r) {
    var log = r.chat || [];
    return '<div class="skvcard"><div style="font-weight:650;font-size:13.5px;margin-bottom:8px">Ask SKIPPER about this video</div>' +
      (log.length ? log.map(function (m) {
        return '<div style="margin-bottom:9px"><div class="skvmini" style="font-weight:700">' + (m.role === "you" ? "You" : "SKIPPER") + '</div>' +
          '<div style="font-size:13px;line-height:1.55">' + esc2(m.x) + '</div>' +
          ((m.refs || []).length ? '<div class="skvmini" style="margin-top:4px">From the transcript: ' + m.refs.map(function (t) { return mmss(t); }).join(", ") + '</div>' : "") + '</div>';
      }).join("") : '<div class="skvmini" style="margin-bottom:10px">Answers use this video\'s transcript and cite timestamps.</div>') +
      '<div class="skvrow"><input class="skvin" id="skvAsk" placeholder="What does the video say about…" style="flex:1;min-width:160px">' +
      '<button class="skvbtn cta" data-sk="ask">Ask</button></div>' +
      (V.err ? '<div class="skverr" style="margin-top:10px">' + esc2(V.err) + '</div>' : "") + '</div>';
  }

  function workHtml(r) {
    var tabs = [["notes", "Notes"], ["transcript", "Transcript"], ["concepts", "Concepts"], ["cards", "Flashcards"], ["quiz", "Quiz"], ["ask", "Ask"]];
    var body = V.tab === "transcript" ? transcriptHtml(r) : V.tab === "concepts" ? conceptsHtml(r) :
      V.tab === "cards" ? cardsHtml(r) : V.tab === "quiz" ? quizHtml(r) : V.tab === "ask" ? askHtml(r) : notesHtml(r);
    return '<div class="skvrow" style="justify-content:space-between;margin-bottom:8px">' +
        '<button class="skvbtn" data-sk="back" style="font-size:12px">‹ All lessons</button>' +
        '<div class="skvrow"><span class="skvmini">' + esc2(r.kind === "youtube" ? "YouTube" : r.kind === "file" ? "Your file" : "Link") + '</span>' +
        '<button class="skvbtn" data-sk="del" style="font-size:12px">Delete</button></div></div>' +
      '<div class="skvgrid"><div><div class="skvcard" style="padding:10px">' + playerHtml(r) + '</div>' +
        (V.busy ? '<div class="skvmini" style="margin:8px 2px">' + esc2(V.busy) + '</div>' : "") +
        (V.err ? '<div class="skverr">' + esc2(V.err) + '</div>' : "") + '</div>' +
      '<div><div class="skvtabs">' + tabs.map(function (t) {
        return '<button class="skvtab' + (V.tab === t[0] ? " on" : "") + '" data-sk="tab" data-t="' + t[0] + '">' + t[1] + '</button>';
      }).join("") + '</div>' + body + '</div></div>';
  }

  function html() {
    css();
    var r = current();
    return '<div class="skv">' +
      '<div class="skvhead"><div><h1>Video Learning</h1><div class="skvmini">Turn lectures and tutorials into notes, flashcards and quizzes.</div></div>' +
      (r ? '' : '<span class="skvchip">' + V.list.length + ' saved</span>') + '</div>' +
      (r ? workHtml(r) : ingestHtml() + listHtml()) + '</div>';
  }

  /* ---------- behaviour ---------- */
  function refresh() {
    try { render(); } catch (e) {}
  }

  function addRecord(rec2) {
    V.list.unshift(rec2);
    V.cur = rec2.id;
    V.tab = rec2.transcript && rec2.transcript.length ? "notes" : "transcript";
    save();
    refresh();
  }

  function youtubeId(u) {
    var m = String(u).match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
    return m ? m[1] : "";
  }

  function addUrl() {
    var el = document.getElementById("skvUrl");
    var u = el ? String(el.value || "").trim() : "";
    if (!u) return toast("Paste a video link first");
    if (!/^https?:\/\//i.test(u)) return toast("Links must start with http:// or https://");
    var yt = youtubeId(u);
    var rec2 = {
      id: uid(), title: yt ? ("YouTube lesson " + yt.slice(0, 6)) : (u.split("/").pop() || "Video link").slice(0, 70),
      kind: yt ? "youtube" : "url", src: u, added: Date.now(),
      embed: yt ? "https://www.youtube-nocookie.com/embed/" + yt : "",
      transcript: [], analysis: null, chat: [], progress: 0
    };
    addRecord(rec2);
    toast("Lesson added — add a transcript to analyse it");
  }

  function addFile(file) {
    if (!file) return;
    if (!/^video\//.test(file.type) && !/\.(mp4|webm|ogg|mov|m4v)$/i.test(file.name)) {
      return toast("That is not a video file");
    }
    if (file.size > 200 * 1024 * 1024) {
      return toast("Videos up to 200 MB are supported on this device");
    }
    var id = uid();
    var rec2 = {
      id: id, title: file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 80), kind: "file",
      fileName: file.name, size: file.size, added: Date.now(),
      transcript: [], analysis: null, chat: [], progress: 0
    };
    var url = "";
    try { url = URL.createObjectURL(file); urls[id] = url; } catch (e) {}
    addRecord(rec2);
    putBlob(id, file).then(function (ok) {
      var r = rec(id);
      if (r) { r.stored = !!ok; save(); }
      if (!ok) toast("Video plays now, but this browser could not store the file — your notes still save");
    });
  }

  function attachTranscript(text, from) {
    var r = current();
    if (!r) return toast("Add a lesson first");
    var segs = parseTranscript(text);
    if (!segs.length) return toast("That transcript had no readable lines");
    r.transcript = segs;
    r.transcriptFrom = from || "pasted";
    r.analysis = null;
    save();
    refresh();
    toast(segs.length + " transcript lines saved");
  }

  function analyse() {
    var r = current();
    if (!r) return;
    if (!r.transcript || !r.transcript.length) return toast("Add a transcript first");
    V.err = ""; V.busy = "Analysing the transcript…"; refresh();
    aiReady().then(function (ok) {
      var local = function () {
        r.analysis = analyseOnDevice(r.title, r.transcript);
        r.analysis.at = Date.now();
        save(); V.busy = ""; refresh();
        toast(ok ? "AI was unavailable — analysed on-device instead" : "Analysed on-device from the transcript");
      };
      if (!ok) return local();
      analyseAI(r).then(function (a) {
        r.analysis = a; r.analysis.at = Date.now(); save();
        V.busy = ""; refresh(); toast("AI analysis ready");
      }).catch(function (e) {
        V.err = String(e.message || e);
        local();
      });
    });
  }

  function ask() {
    var r = current();
    var el = document.getElementById("skvAsk");
    var q = el ? String(el.value || "").trim() : "";
    if (!q) return toast("Type a question first");
    if (!r || !r.transcript || !r.transcript.length) return toast("This video has no transcript yet");
    V.err = "";
    r.chat = r.chat || [];
    r.chat.push({ role: "you", x: q });
    var terms = words(q);
    var ranked = r.transcript.map(function (s) {
      var ws = words(s.x), hit = 0;
      terms.forEach(function (t) { if (ws.indexOf(t) >= 0) hit += 2; });
      return { s: s, sc: hit };
    }).filter(function (x) { return x.sc > 0; }).sort(function (a, b) { return b.sc - a.sc; }).slice(0, 4);
    var refs = ranked.map(function (x) { return x.s.t; });
    var ctx = ranked.length ? ranked.map(function (x) { return "[" + mmss(x.s.t) + "] " + x.s.x; }).join("\n") : transcriptText(r, 6000);
    V.busy = "Checking the transcript…"; save(); refresh();

    aiReady().then(function (ok) {
      if (!ok) {
        var msg = ranked.length
          ? "No AI key is connected, so here are the transcript passages that answer this, with timestamps: " +
            ranked.map(function (x) { return "\n• " + mmss(x.s.t) + " — " + x.s.x; }).join("")
          : "No AI key is connected and no transcript line matched that question. Try different words, or connect an AI provider in Settings.";
        r.chat.push({ role: "skipper", x: msg, refs: refs });
        V.busy = ""; save(); refresh();
        return;
      }
      fetch("/api/ai/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system: "Answer only from the transcript excerpts given. If the answer is not there, say so. Mention timestamps like [1:20].",
          prompt: "Question: " + q + "\n\nTranscript excerpts:\n" + ctx, max: 700, temp: 0.3
        })
      }).then(function (res) { return res.json().then(function (j) { return { ok: res.ok, j: j }; }); })
        .then(function (o) {
          if (!o.ok) throw new Error((o.j && o.j.error) || "the AI service could not answer");
          r.chat.push({ role: "skipper", x: String(o.j.text || "").trim(), refs: refs });
          V.busy = ""; save(); refresh();
        }).catch(function (e) {
          V.err = String(e.message || e);
          r.chat.push({ role: "skipper", x: "I could not reach the AI service. The matching transcript passages are shown below.", refs: refs });
          V.busy = ""; save(); refresh();
        });
    });
  }

  function seek(t) {
    var r = current();
    var p = document.getElementById("skvPlayer");
    if (p) { try { p.currentTime = Math.max(0, Number(t) || 0); p.play && p.play().catch(function () {}); } catch (e) {} return; }
    if (r && r.kind === "youtube" && r.src) {
      var id = youtubeId(r.src);
      if (id) { window.open("https://www.youtube.com/watch?v=" + id + "&t=" + Math.round(Number(t) || 0) + "s", "_blank", "noopener"); return; }
    }
    toast("Jump to " + mmss(t));
  }

  function toNotes() {
    var r = current(); if (!r || !r.analysis) return toast("Analyse the video first");
    var body = r.analysis.summary + "\n\n" + (r.analysis.notes || []).map(function (s) {
      return s.h + ":\n" + s.items.map(function (i) { return "• " + i; }).join("\n");
    }).join("\n\n");
    st.notes.unshift({ id: uid(), x: "Video notes — " + r.title + "\n" + body, src: "video", vid: r.id });
    try { ls("notes", st.notes); } catch (e) {}
    toast("Summary saved to Notes");
  }

  function toFlash() {
    var r = current(); if (!r || !r.analysis || !(r.analysis.cards || []).length) return toast("No cards to send yet");
    st.notes.unshift({ id: uid(), x: "Flashcards — " + r.title + "\n" + r.analysis.cards.map(function (c, i) {
      return (i + 1) + ". " + c.q + "  →  " + c.a;
    }).join("\n"), src: "video", vid: r.id });
    try { ls("notes", st.notes); } catch (e) {}
    toast(r.analysis.cards.length + " cards saved to your Library");
  }

  function del() {
    var r = current(); if (!r) return;
    V.list = V.list.filter(function (x) { return x.id !== r.id; });
    if (r.kind === "file") delBlob(r.id);
    V.cur = ""; save(); refresh(); toast("Lesson removed");
  }

  function quizClick(qi, oi) {
    var r = current(); if (!r || !r.analysis) return;
    var q = r.analysis.quiz[qi]; if (!q) return;
    var nodes = document.querySelectorAll('[data-sk="quiz"][data-q="' + qi + '"]');
    var right = Number(oi) === Number(q.correct);
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (+n.dataset.o === q.correct) n.className = "skvopt ok";
      else if (+n.dataset.o === +oi) n.className = "skvopt bad";
      n.disabled = true;
    }
    r.quizAnswers = r.quizAnswers || {};
    if (!(qi in r.quizAnswers)) {
      r.quizAnswers[qi] = right;
      var got = 0;
      for (var k in r.quizAnswers) if (r.quizAnswers[k]) got++;
      r.quizScore = got;
      save();
    }
    if (!right) toast("Not quite — the correct answer is highlighted");
  }

  /* delegated interaction (survives re-render) */
  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest("[data-sk]") : null;
    if (!t) return;
    var a = t.dataset.sk;
    if (a === "addurl") { ev.preventDefault(); addUrl(); return; }
    if (a === "addpaste") {
      ev.preventDefault();
      var ta = document.getElementById("skvTr");
      var text = ta ? ta.value : "";
      if (!String(text).trim()) return toast("Paste a transcript first");
      var r0 = { id: uid(), title: "Pasted lesson " + (V.list.length + 1), kind: "text", src: "", added: Date.now(), transcript: parseTranscript(text), transcriptFrom: "pasted", analysis: null, chat: [], progress: 0 };
      if (!r0.transcript.length) return toast("That transcript had no readable lines");
      addRecord(r0);
      return;
    }
    if (a === "open") { V.cur = t.dataset.id; V.tab = "notes"; V.err = ""; refresh(); return; }
    if (a === "back") { V.cur = ""; V.err = ""; refresh(); return; }
    if (a === "tab") { V.tab = t.dataset.t; V.err = ""; refresh(); return; }
    if (a === "analyse" || a === "reanalyse") { ev.preventDefault(); analyse(); return; }
    if (a === "savetr") {
      var ta2 = document.getElementById("skvTr2");
      if (ta2) attachTranscript(ta2.value, "pasted");
      return;
    }
    if (a === "seek") { seek(t.dataset.t); return; }
    if (a === "flip") {
      var box = document.querySelector('[data-ans="' + t.dataset.i + '"]');
      if (box) { box.hidden = !box.hidden; t.textContent = box.hidden ? "Show answer" : "Hide answer"; }
      return;
    }
    if (a === "quiz") { quizClick(+t.dataset.q, +t.dataset.o); return; }
    if (a === "ask") { ask(); return; }
    if (a === "tonotes") { toNotes(); return; }
    if (a === "toflash") { toFlash(); return; }
    if (a === "del") { del(); return; }
  }, true);

  document.addEventListener("change", function (ev) {
    var t = ev.target;
    if (!t || !t.id) return;
    if (t.id === "skvFile" && t.files && t.files[0]) { addFile(t.files[0]); t.value = ""; return; }
    if ((t.id === "skvSub" || t.id === "skvSub2") && t.files && t.files[0]) {
      var f = t.files[0];
      var rd = new FileReader();
      rd.onload = function () {
        if (t.id === "skvSub2") attachTranscript(String(rd.result), "subtitle");
        else {
          var r0 = { id: uid(), title: f.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 80), kind: "text", src: "", added: Date.now(), transcript: parseTranscript(String(rd.result)), transcriptFrom: "subtitle", analysis: null, chat: [], progress: 0 };
          if (!r0.transcript.length) return toast("No readable subtitle lines");
          addRecord(r0);
        }
      };
      rd.readAsText(f);
      t.value = "";
    }
  }, true);

  /* hook the screen into the app router */
  var _render = window.render;
  window.render = function () {
    try { if (typeof _render === "function") _render.apply(this, arguments); } catch (e) {}
    if (st && st.tab === "Video Learning") {
      var host = document.getElementById("screen");
      if (host) { try { host.innerHTML = html(); } catch (e) {} }
    }
  };

  load();

  /* ---------- cross-device sync ---------- */
  function exportData() {
    return V.list.map(function (r) { return r; });
  }
  function importData(rows) {
    if (!Array.isArray(rows) || !rows.length) return false;
    var byId = {}, changed = false;
    V.list.forEach(function (r) { if (r && r.id) byId[r.id] = r; });
    rows.forEach(function (r) {
      if (!r || !r.id) return;
      if (!byId[r.id]) { V.list.push(r); byId[r.id] = r; changed = true; return; }
      var a = byId[r.id];
      var ra = Number(r.at || r.ts || 0), aa = Number(a.at || a.ts || 0);
      if (ra > aa) {
        var i = V.list.indexOf(a);
        if (i >= 0) { V.list[i] = r; byId[r.id] = r; changed = true; }
      }
    });
    if (changed) { save(); refresh(); }
    return changed;
  }

  window.SKVideo = {
    open: function () { st.tab = "Video Learning"; V.cur = ""; refresh(); },
    openId: function (id, tab) {
      var r = rec(id);
      st.tab = "Video Learning";
      V.cur = r ? id : "";
      V.tab = tab || "notes";
      V.err = "";
      refresh();
      return !!r;
    },
    tab: function (t) { V.tab = t || "notes"; refresh(); },
    list: function () { return V.list; },
    count: function () { return V.list.length; },
    analyseLocal: function (title, text) { return analyseOnDevice(title, parseTranscript(text)); },
    parse: parseTranscript,
    mmss: mmss,
    exportData: exportData,
    importData: importData
  };
})();
