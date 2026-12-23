/**
 * dev-server.js
 * Zero-dependency local Node.js preview server mirroring src/worker.js + ./public static assets.
 * Run with: npm run dev (http://localhost:8788)
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAeoAudit } from "./src/audit-engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "public");
const PORT = Number(process.env.PORT || 8788);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(payload));
}

function readBodyLimited(req, maxBytes = 4096) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Request body too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/api/health") {
    return sendJson(res, 200, { ok: true, mode: "local-node-dev" });
  }

  if (url.pathname === "/api/audit") {
    if (req.method !== "POST" && req.method !== "GET") {
      return sendJson(res, 405, { error: "Method not allowed." });
    }

    let targetUrl = "";
    try {
      if (req.method === "GET") {
        targetUrl = url.searchParams.get("url") || "";
      } else {
        const raw = await readBodyLimited(req, 4096);
        const parsed = JSON.parse(raw || "{}");
        targetUrl = parsed?.url || "";
      }
    } catch (err) {
      return sendJson(res, 400, { error: err?.message || "Invalid JSON payload." });
    }

    try {
      const result = await runAeoAudit(targetUrl);
      console.log(
        JSON.stringify({
          event: "aeo_audit_success",
          targetOrigin: result.meta.origin,
          score: result.score,
          grade: result.grade,
          durationMs: result.meta.durationMs
        })
      );
      return sendJson(res, 200, result);
    } catch (err) {
      const message = err?.message || "Audit failed.";
      const status = /invalid url|please enter|not allowed|cannot be audited|too long/i.test(message)
        ? 400
        : 502;
      console.error(JSON.stringify({ event: "aeo_audit_error", targetUrl, status, error: message }));
      return sendJson(res, status, { error: message });
    }
  }

  // Static files strictly inside ./public
  const safePath = decodeURIComponent(url.pathname);
  const rel = safePath === "/" ? "index.html" : safePath.replace(/^\/+/, "");
  const fullPath = path.resolve(PUBLIC_DIR, rel);

  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("403 Forbidden");
    return;
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 Not Found");
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(content);
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`AEO Audit Kit local server running at http://localhost:${PORT}`);
});
