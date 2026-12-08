import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STUDIO_DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.TELELINK_STUDIO_PORT || 4321);
const HOST = "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml"
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  let relPath = decodeURIComponent(url.pathname);
  if (relPath === "/") relPath = "/index.html";

  // Serve gitignored local boot config ONLY on loopback 127.0.0.1
  if (relPath === "/local-boot.json") {
    const bootFile = path.join(STUDIO_DIR, ".local-config.json");
    if (!fs.existsSync(bootFile)) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end("{}");
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(fs.readFileSync(bootFile));
    return;
  }

  // Never serve hidden files (like .local-config.json) directly
  const base = path.basename(relPath);
  if (base.startsWith(".")) {
    res.writeHead(404);
    res.end("Not Found");
    return;
  }

  const filePath = path.resolve(STUDIO_DIR, "." + relPath);
  if (!filePath.startsWith(STUDIO_DIR + path.sep) && filePath !== STUDIO_DIR) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end("Not Found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-store"
  });
  fs.createReadStream(filePath).pipe(res);
});

server.on("error", err => {
  if (err.code === "EADDRINUSE") {
    console.log(`Telelink Studio já está rodando em http://${HOST}:${PORT}`);
    process.exit(0);
  }
  console.error(err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Telelink Studio ativo em http://${HOST}:${PORT}`);
});
