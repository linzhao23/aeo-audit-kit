/**
 * src/worker.js
 * Cloudflare Workers entrypoint for AEO Audit Kit.
 * Handles /api/audit with structured JSON logging and serves static frontend from ./public via ASSETS binding.
 */

import { runAeoAudit } from "./audit-engine.js";

const ROBOTS_TXT = `User-agent: *
Allow: /

User-agent: Googlebot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: ClaudeBot
Allow: /

Sitemap: https://aeo.leanutils.com/sitemap.xml
`;

const SITEMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://aeo.leanutils.com/</loc>
    <lastmod>2026-12-30</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://aeo.leanutils.com/llms-txt-file-generator</loc>
    <lastmod>2026-12-30</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>https://aeo.leanutils.com/about</loc>
    <lastmod>2026-12-30</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>
  <url>
    <loc>https://aeo.leanutils.com/privacy</loc>
    <lastmod>2026-12-30</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.4</priority>
  </url>
  <url>
    <loc>https://aeo.leanutils.com/terms</loc>
    <lastmod>2026-12-30</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.4</priority>
  </url>
</urlset>
`;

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

    // Explicit crawler metadata routes with structured logging for Search Console diagnostics
    if (url.pathname === "/robots.txt" || url.pathname === "/sitemap.xml") {
      const isRobots = url.pathname === "/robots.txt";
      console.log(
        JSON.stringify({
          event: "crawler_file_served",
          path: url.pathname,
          method: request.method,
          userAgent: (request.headers.get("user-agent") || "").slice(0, 160),
          colo: request.cf?.colo || "unknown"
        })
      );
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
      }
      return new Response(request.method === "HEAD" ? null : isRobots ? ROBOTS_TXT : SITEMAP_XML, {
        status: 200,
        headers: {
          "Content-Type": isRobots ? "text/plain; charset=utf-8" : "application/xml; charset=utf-8",
          "Cache-Control": "public, max-age=300",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }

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
