/**
 * src/worker.js
 * Cloudflare Workers entrypoint for AEO Audit Kit.
 * Handles /api/audit with structured JSON logging and serves static frontend from ./public via ASSETS binding.
 */

import { runAeoAudit } from "./audit-engine.js";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

export default {
  async fetch(request, env, _ctx) {
    const url = new URL(request.url);

    // Health check endpoint
    if (url.pathname === "/api/health") {
      return jsonResponse({ ok: true, service: "aeo-audit-kit", timestamp: new Date().toISOString() });
    }

    // Core AEO Audit & Fix Kit API
    if (url.pathname === "/api/audit") {
      if (request.method !== "POST" && request.method !== "GET") {
        return jsonResponse({ error: "Method not allowed. Use GET or POST." }, 405);
      }

      let targetUrl = "";
      try {
        if (request.method === "GET") {
          targetUrl = url.searchParams.get("url") || "";
        } else {
          const contentLength = Number(request.headers.get("content-length") || 0);
          if (contentLength > 4096) {
            return jsonResponse({ error: "Request body too large." }, 413);
          }
          const body = await request.json();
          targetUrl = body?.url || "";
        }
      } catch {
        return jsonResponse({ error: "Invalid JSON payload. Expected { \"url\": \"https://example.com\" }." }, 400);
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
        return jsonResponse(result, 200);
      } catch (err) {
        const message = err?.message || "Audit failed.";
        const status = /invalid url|please enter|not allowed|cannot be audited|too long/i.test(message)
          ? 400
          : 502;
        console.error(
          JSON.stringify({
            event: "aeo_audit_error",
            targetInput: String(targetUrl).slice(0, 120),
            status,
            error: message
          })
        );
        return jsonResponse({ error: message }, status);
      }
    }

    // Delegate all non-API requests to Cloudflare Workers Static Assets (./public)
    if (env && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  }
};
