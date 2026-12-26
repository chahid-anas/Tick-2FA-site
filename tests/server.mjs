// Local test server. It runs the real worker.js, so the headers match production.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../worker.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../public");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".json": "application/json", ".txt": "text/plain", ".xml": "application/xml" };

const assets = {
  async fetch(request) {
    let p = decodeURIComponent(new URL(request.url).pathname);
    let file = path.join(root, p);
    if (!file.startsWith(root)) return new Response("no", { status: 400 });
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!p.endsWith("/")) return new Response(null, { status: 307, headers: { Location: p + "/" } });
      file = path.join(file, "index.html");
    }
    if (!existsSync(file)) return new Response(await readFile(path.join(root, "404.html")), { status: 404, headers: { "content-type": types[".html"] } });
    return new Response(await readFile(file), { headers: { "content-type": types[path.extname(file)] || "application/octet-stream" } });
  },
};

export function startServer(port = 0) {
  const server = http.createServer(async (req, res) => {
    const request = new Request("http://localhost:" + server.address().port + req.url, { method: req.method });
    const out = await worker.fetch(request, { ASSETS: assets });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await startServer(8787);
  console.log("http://localhost:" + s.address().port);
}
