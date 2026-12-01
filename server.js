/* SKIPPER server.
   Serves the single-file app and its asset modules, proxies AI chat to a
   configured provider, forwards audio for transcription, and keeps a small
   per-instance sync store. API keys stay on the server and are never sent to
   the browser. */
var http = require("http");
var fs = require("fs");
var path = require("path");
var os = require("os");

var ROOT = __dirname;
var PORT = Number(process.env.PORT || 3000);
var ENTRY = "SKIPPER_Academic_Fixed_Admin.html";
var DATA = process.env.DATA_DIR || path.join(ROOT, "data");
/* The runtime user may not own the app directory (the image runs as non-root),
   so resolve the first writable location instead of assuming one. */
var DATA_CANDIDATES = [DATA, path.join(os.tmpdir(), "skipper-sync")];
function writableDir(d) {
  try {
    fs.mkdirSync(d, { recursive: true });
    fs.accessSync(d, fs.constants.W_OK);
    return true;
  } catch (e) {
    return false;
  }
}
function dataDir() {
  for (var i = 0; i < DATA_CANDIDATES.length; i++) {
    if (writableDir(DATA_CANDIDATES[i])) return DATA_CANDIDATES[i];
  }
  return DATA_CANDIDATES[DATA_CANDIDATES.length - 1];
}
var MAX_BODY = 12 * 1024 * 1024;

var MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".vtt": "text/vtt; charset=utf-8",
  ".srt": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon"
};

/* Providers are only advertised when the server actually holds a key. */
var PROVIDERS = [
  {
    id: "openrouter",
    name: "OpenRouter",
    base: "https://openrouter.ai/api/v1",
    key: process.env.OPENROUTER_API_KEY || "",
    models: ["nvidia/nemotron-3.5-super-vl:free", "nvidia/nemotron-3.5-lightning:free", "google/gemma-4-26b-a4b-it:free"]
  },
  {
    id: "openai",
    name: "OpenAI",
    base: "https://api.openai.com/v1",
    key: process.env.OPENAI_API_KEY || "",
    models: ["gpt-4o-mini", "gpt-4.1-mini"]
  },
  {
    id: "groq",
    name: "Groq",
    base: "https://api.groq.com/openai/v1",
    key: process.env.GROQ_API_KEY || "",
    models: ["llama-3.3-70b-versatile"]
  }
];

function live() {
  return PROVIDERS.filter(function (p) { return !!p.key; });
}
function pick(id) {
  var list = live();
  if (!list.length) return null;
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return list[0];
}
function json(res, code, obj) {
  var body = JSON.stringify(obj);
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}
function readBody(req) {
  return new Promise(function (resolve, reject) {
    var chunks = [], size = 0, done = false;
    req.on("data", function (c) {
      if (done) return;
      size += c.length;
      if (size > MAX_BODY) {
        done = true;
        reject(new Error("too large"));
        return;
      }
      chunks.push(c);
    });
    req.on("end", function () {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", function (e) {
      if (!done) { done = true; reject(e); }
    });
  });
}
function parseJson(text) {
  try { return JSON.parse(text || "{}"); } catch (e) { return null; }
}
function safeHandle(h) {
  return String(h || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
}

/* ---- AI chat proxy ------------------------------------------------------ */
async function chat(req, res) {
  var raw = await readBody(req);
  var body = parseJson(raw);
  if (!body) return json(res, 400, { error: "invalid JSON body" });
  var p = pick(body.provider);
  if (!p) {
    return json(res, 503, {
      error: "No AI provider is connected on the server yet. Add OPENROUTER_API_KEY, OPENAI_API_KEY or GROQ_API_KEY in the app settings.",
      code: "nocfg"
    });
  }
  var prompt = String(body.prompt || "").slice(0, 24000);
  if (!prompt.trim()) return json(res, 400, { error: "prompt is required" });
  var first = String(body.model || p.models[0]);
  /* Free models get rate-limited or retired, so try the remaining models
     before reporting a failure to the learner. */
  var candidates = [first].concat(p.models.filter(function (m) { return m !== first; })).slice(0, 3);
  var lastErr = null;
  var msgs = [];
  if (body.system) msgs.push({ role: "system", content: String(body.system).slice(0, 4000) });
  msgs.push({ role: "user", content: prompt });

  for (var ci = 0; ci < candidates.length; ci++) {
    var model = candidates[ci];
    var payload = {
      model: model,
      messages: msgs,
      max_tokens: Math.max(32, Math.min(4000, Number(body.max) || 1200)),
      temperature: typeof body.temp === "number" ? body.temp : 0.4
    };
    if (body.json) payload.response_format = { type: "json_object" };

    var ctl = new AbortController();
    var to = setTimeout(function () { ctl.abort(); }, 60000);
    try {
      var r = await fetch(p.base + "/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + p.key,
          "HTTP-Referer": "https://skipper.app",
          "X-Title": "SKIPPER"
        },
        body: JSON.stringify(payload),
        signal: ctl.signal
      });
      var text = await r.text();
      var data = parseJson(text) || {};
      if (!r.ok) {
        var msg = (data.error && (data.error.message || data.error)) || ("provider returned HTTP " + r.status);
        lastErr = { status: 502, error: String(msg).slice(0, 300) };
        continue;
      }
      var out = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!out) {
        lastErr = { status: 502, error: "the model returned an empty answer" };
        continue;
      }
      return json(res, 200, { text: String(out).trim(), provider: p.id, model: model });
    } catch (e) {
      if (e && e.name === "AbortError") return json(res, 504, { error: "the model took too long to answer" });
      lastErr = { status: 502, error: "could not reach the AI provider" };
    } finally {
      clearTimeout(to);
    }
  }
  return json(res, (lastErr && lastErr.status) || 502, {
    error: (lastErr && lastErr.error) || "the AI provider did not answer",
    provider: p.id,
    models_tried: candidates
  });
}

/* ---- Audio transcription (Whisper-compatible) --------------------------- */
async function transcribe(req, res) {
  var raw = await readBody(req);
  var body = parseJson(raw);
  if (!body || !body.audioBase64) return json(res, 400, { error: "audioBase64 is required" });
  var key = process.env.OPENAI_API_KEY || "";
  if (!key) {
    return json(res, 503, {
      error: "No transcription provider is connected. Add OPENAI_API_KEY to enable audio transcription, or paste a transcript or upload a .srt/.vtt file.",
      code: "nocfg"
    });
  }
  var buf;
  try { buf = Buffer.from(String(body.audioBase64), "base64"); } catch (e) { return json(res, 400, { error: "invalid audio data" }); }
  if (!buf.length) return json(res, 400, { error: "empty audio" });
  if (buf.length > 24 * 1024 * 1024) return json(res, 413, { error: "audio is larger than 24 MB; trim it or paste a transcript" });

  var form = new FormData();
  form.append("file", new Blob([buf], { type: String(body.mime || "audio/webm") }), String(body.name || "audio.webm"));
  form.append("model", "whisper-1");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");

  var ctl = new AbortController();
  var to = setTimeout(function () { ctl.abort(); }, 120000);
  try {
    var r = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: "Bearer " + key },
      body: form,
      signal: ctl.signal
    });
    var data = parseJson(await r.text()) || {};
    if (!r.ok) {
      var msg = (data.error && data.error.message) || ("transcription returned HTTP " + r.status);
      return json(res, 502, { error: String(msg).slice(0, 300) });
    }
    var segs = (data.segments || []).map(function (s) {
      return { t: Math.round(Number(s.start) || 0), x: String(s.text || "").trim() };
    }).filter(function (s) { return s.x; });
    var text = String(data.text || "").trim();
    if (!text && !segs.length) return json(res, 502, { error: "no speech was detected in that audio" });
    return json(res, 200, { text: text, segments: segs, provider: "openai" });
  } catch (e) {
    if (e && e.name === "AbortError") return json(res, 504, { error: "transcription took too long" });
    return json(res, 502, { error: "could not reach the transcription provider" });
  } finally {
    clearTimeout(to);
  }
}

/* ---- Sync store (per instance, file backed) ----------------------------- */
function syncPath(h) {
  return path.join(dataDir(), safeHandle(h) + ".json");
}
function syncCandidates(h) {
  var id = safeHandle(h), out = [];
  for (var i = 0; i < DATA_CANDIDATES.length; i++) out.push(path.join(DATA_CANDIDATES[i], id + ".json"));
  return out;
}
async function syncPost(req, res, h) {
  var id = safeHandle(h);
  if (!id) return json(res, 400, { error: "handle is required" });
  var raw = await readBody(req);
  var body = parseJson(raw);
  if (!body) return json(res, 400, { error: "invalid JSON body" });
  try {
    var dir = dataDir();
    fs.mkdirSync(dir, { recursive: true });
    var tmp = syncPath(id) + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ at: Date.now(), data: body }));
    fs.renameSync(tmp, syncPath(id));
    return json(res, 200, { ok: true, at: Date.now() });
  } catch (e) {
    return json(res, 500, { error: "could not store the sync payload" });
  }
}
function syncGet(res, h) {
  var id = safeHandle(h);
  if (!id) return json(res, 400, { error: "handle is required" });
  var paths = syncCandidates(id);
  for (var i = 0; i < paths.length; i++) {
    try {
      var txt = fs.readFileSync(paths[i], "utf8");
      var row = parseJson(txt);
      if (row) return json(res, 200, row.data || {});
    } catch (e) {}
  }
  return json(res, 404, { error: "no saved data for that handle" });
}

/* ---- HTTP --------------------------------------------------------------- */
var server = http.createServer(function (req, res) {
  var full = decodeURIComponent(String(req.url || "/"));
  var url = full.split("?")[0];

  if (url === "/api/ai/status") {
    var list = live();
    return json(res, 200, {
      providers: list.map(function (p) { return { id: p.id, name: p.name, models: p.models }; }),
      default: list.length ? { provider: list[0].id, model: list[0].models[0] } : null
    });
  }
  if (url === "/api/ai/chat") {
    if (req.method !== "POST") return json(res, 405, { error: "POST only" });
    return chat(req, res).catch(function () { json(res, 500, { error: "chat proxy failed" }); });
  }
  if (url === "/api/video/transcribe") {
    if (req.method !== "POST") return json(res, 405, { error: "POST only" });
    return transcribe(req, res).catch(function () { json(res, 500, { error: "transcription proxy failed" }); });
  }
  if (url.indexOf("/api/sync/") === 0) {
    var h = url.slice("/api/sync/".length);
    if (req.method === "POST") return syncPost(req, res, h).catch(function () { json(res, 500, { error: "sync failed" }); });
    return syncGet(res, h);
  }
  if (url === "/api/thumb") return thumbHandler(res, req.url);
  if (url.indexOf("/api/") === 0) return json(res, 404, { error: "unknown endpoint" });

  if (url === "/" || url === "") url = "/" + ENTRY;
  var file = path.join(ROOT, url.replace(/^\/+/, ""));
  if (file.indexOf(ROOT) !== 0 || file.indexOf(DATA) === 0) {
    res.statusCode = 403;
    res.end("forbidden");
    return;
  }
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("not found");
      return;
    }
    res.setHeader("Content-Type", MIME[path.extname(file).toLowerCase()] || "application/octet-stream");
    res.setHeader("Cache-Control", "no-cache");
    fs.createReadStream(file).pipe(res);
  });
});

server.listen(PORT, "0.0.0.0", function () {
  console.log("SKIPPER listening on 0.0.0.0:" + PORT + " · AI providers: " + (live().map(function (p) { return p.id; }).join(", ") || "none configured"));
});

/* ==========================================================================
   Video previews — oEmbed / Open Graph metadata for lesson links.
   No API key is needed. Results are cached in memory so a lesson list never
   re-fetches the same link, and private hosts are refused.
   ========================================================================== */
var THUMB_CACHE = Object.create(null);
var THUMB_TTL = 24 * 60 * 60 * 1000;

function ytId(u) {
  var m = String(u || "").match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/);
  return m ? m[1] : "";
}
function vimeoId(u) {
  var m = String(u || "").match(/vimeo\.com\/(?:video\/)?(\d{4,12})/);
  return m ? m[1] : "";
}
function privateHost(host) {
  host = String(host || "").toLowerCase();
  if (!host) return true;
  if (host === "localhost" || /\.(local|internal|localdomain)$/.test(host)) return true;
  var m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  var a = +m[1], b = +m[2];
  return a === 0 || a === 10 || a === 127 || (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}
async function fetchSoon(url, ms) {
  var ctl = new AbortController();
  var to = setTimeout(function () { ctl.abort(); }, ms || 6000);
  try {
    var r = await fetch(url, {
      signal: ctl.signal,
      redirect: "follow",
      headers: { "User-Agent": "SKIPPER/1.0 (+preview)", Accept: "application/json,text/html;q=0.9" }
    });
    if (!r.ok) return null;
    return (await r.text()).slice(0, 200000);
  } catch (e) {
    return null;
  } finally {
    clearTimeout(to);
  }
}
function metaContent(html, prop) {
  var s = String(html || "");
  var re1 = new RegExp("<meta[^>]+property=[\"']" + prop + "[\"'][^>]+content=[\"']([^\"']+)[\"']", "i");
  var re2 = new RegExp("<meta[^>]+content=[\"']([^\"']+)[\"'][^>]+property=[\"']" + prop + "[\"']", "i");
  var m = s.match(re1) || s.match(re2);
  return m ? m[1] : "";
}
async function thumbHandler(res, reqUrl) {
  var target = "";
  try { target = new URL(reqUrl, "http://local").searchParams.get("url") || ""; } catch (e) { target = ""; }
  target = String(target).trim().slice(0, 600);
  if (!/^https?:\/\//i.test(target)) {
    return json(res, 400, { ok: false, error: "a full http(s) video link is required" });
  }
  var hit = THUMB_CACHE[target];
  if (hit && Date.now() - hit.at < THUMB_TTL) return json(res, 200, hit.value);

  var out = { ok: false, url: target, provider: "link", id: "", thumb: "", title: "", embed: "", source: "" };
  var yt = ytId(target), vm = vimeoId(target);

  if (yt) {
    out.provider = "youtube";
    out.id = yt;
    out.source = "youtube-oembed";
    out.thumb = "https://i.ytimg.com/vi/" + yt + "/hqdefault.jpg";
    out.embed = "https://www.youtube-nocookie.com/embed/" + yt;
    var yj = await fetchSoon("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + yt));
    if (yj) {
      try {
        var yd = JSON.parse(yj);
        if (yd.title) out.title = String(yd.title).slice(0, 160);
        if (yd.thumbnail_url) out.thumb = String(yd.thumbnail_url);
      } catch (e) { /* keep the predictable thumbnail */ }
    }
    out.ok = !!out.thumb;
  } else if (vm) {
    out.provider = "vimeo";
    out.id = vm;
    out.source = "vimeo-oembed";
    var vj = await fetchSoon("https://vimeo.com/api/oembed.json?url=" + encodeURIComponent("https://vimeo.com/" + vm));
    if (vj) {
      try {
        var vd = JSON.parse(vj);
        if (vd.title) out.title = String(vd.title).slice(0, 160);
        if (vd.thumbnail_url) out.thumb = String(vd.thumbnail_url);
        if (vd.embed_url) out.embed = String(vd.embed_url);
      } catch (e) { /* leave empty */ }
    }
    out.ok = !!out.thumb;
  } else {
    var host = "";
    try { host = new URL(target).hostname; } catch (e) { host = ""; }
    if (privateHost(host)) return json(res, 400, { ok: false, error: "this link is not a public video page" });
    out.source = "open-graph";
    var page = await fetchSoon(target, 7000);
    if (page) {
      out.thumb = metaContent(page, "og:image");
      out.title = (metaContent(page, "og:title") || (page.match(/<title>([^<]{1,160})<\/title>/i) || [])[1] || "")
        .replace(/\s+/g, " ").trim();
      out.ok = !!out.thumb;
    }
  }

  if (out.thumb) out.thumb = String(out.thumb).replace(/^\/\//, "https://").slice(0, 500);
  THUMB_CACHE[target] = { at: Date.now(), value: out };
  return json(res, 200, out);
}
