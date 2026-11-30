// Local dev server: serves /public and runs api/index.js (same code Vercel runs).
const http = require("http"), fs = require("fs"), path = require("path");
const handler = require("./api/index.js");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
http.createServer((req, res) => {
  if (req.url.startsWith("/api")) {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = {}; }
      res.status = (c) => { res.statusCode = c; return res; };
      res.json = (o) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
      handler(req, res);
    });
    return;
  }
  const f = path.join(__dirname, "public", req.url === "/" ? "index.html" : path.normalize(req.url.split("?")[0]));
  if (!f.startsWith(path.join(__dirname, "public")) || !fs.existsSync(f)) { res.statusCode = 404; return res.end("Not found"); }
  res.setHeader("Content-Type", types[path.extname(f)] || "application/octet-stream");
  fs.createReadStream(f).pipe(res);
}).listen(process.env.PORT || 3000, () => console.log("Egg Ledger on http://localhost:" + (process.env.PORT || 3000)));
