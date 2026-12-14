import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../site", import.meta.url));
const entry = fileURLToPath(new URL("../index.html", import.meta.url));
const testRoot = fileURLToPath(new URL("../tests", import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".png": "image/png" };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const isTest = pathname.startsWith("/__tests/");
    const base = isTest ? testRoot : root;
    const rootFiles = { "/sw.js": "../sw.js", "/manifest.webmanifest": "../manifest.webmanifest" };
    const sitePath = pathname === "/site/" ? "/index.html" : pathname.startsWith("/site/") ? pathname.slice("/site".length) : pathname;
    const relative = isTest ? pathname.slice("/__tests/".length) : "." + sitePath;
    const file = rootFiles[pathname] ? fileURLToPath(new URL(rootFiles[pathname], import.meta.url)) : !isTest && (pathname === "/" || pathname === "/index.html") ? entry : path.resolve(base, relative);
    if (file !== entry && !rootFiles[pathname] && !file.startsWith(base + path.sep)) { res.writeHead(403); res.end("Forbidden"); return; }
    const content = await readFile(file);
    res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
    res.end(content);
  } catch (error) {
    res.writeHead(error.code === "ENOENT" ? 404 : 500);
    res.end(error.code === "ENOENT" ? "Not found" : "Server error");
    if (error.code !== "ENOENT") console.error(error.message);
  }
});
server.listen(4173, "127.0.0.1", () => console.log("Frontend ready: http://127.0.0.1:4173"));
