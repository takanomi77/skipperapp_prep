/* Minimal static server for the SKIPPER single-file app. */
var http = require("http");
var fs = require("fs");
var path = require("path");

var ROOT = __dirname;
var PORT = Number(process.env.PORT || 3000);
var ENTRY = "SKIPPER_Academic_Fixed_Admin.html";

var MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

http.createServer(function (req, res) {
  var url = decodeURIComponent(String(req.url || "/").split("?")[0]);
  if (url === "/" || url === "") url = "/" + ENTRY;

  var file = path.join(ROOT, url.replace(/^\/+/, ""));
  if (file.indexOf(ROOT) !== 0) {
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
}).listen(PORT, "0.0.0.0", function () {
  console.log("SKIPPER listening on 0.0.0.0:" + PORT);
});
