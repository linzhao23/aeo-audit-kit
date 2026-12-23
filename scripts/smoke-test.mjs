/**
 * scripts/smoke-test.mjs
 * Verifies SSRF URL rejection + live real-world AEO audit + Fix Kit JSON-LD validity.
 */

import assert from "node:assert/strict";
import { normalizeAndValidateUrl, runAeoAudit } from "../src/audit-engine.js";

// 1. SSRF & invalid URL security tests
const forbiddenUrls = [
  "http://localhost:8788",
  "http://127.0.0.1/admin",
  "http://169.254.169.254/latest/meta-data/",
  "http://192.168.1.1",
  "http://10.0.0.5",
  "http://[::1]/",
  "file:///etc/passwd",
  "https://user:pass@example.com",
  "http://intranet/"
];

for (const bad of forbiddenUrls) {
  assert.throws(
    () => normalizeAndValidateUrl(bad),
    `Expected SSRF/validation guard to reject: ${bad}`
  );
}
console.log(`✅ SSRF & URL guard passed (${forbiddenUrls.length} attack vectors blocked).`);

// 2. Live audit smoke test against example.com and stripe.com
for (const target of ["https://example.com", "https://stripe.com"]) {
  const report = await runAeoAudit(target);
  assert.equal(report.checks.length, 12, "Must return 12 checks");
  assert.equal(report.botMatrix.length, 6, "Must return 6 AI bots");
  assert.ok(report.score >= 0 && report.score <= 100, "Score must be 0..100");
  assert.ok(report.fixKit.llmsTxt.startsWith("# "), "llms.txt must start with H1");
  assert.ok(report.fixKit.robotsSearchOnly.includes("OAI-SearchBot"), "robots search policy missing OAI-SearchBot");
  assert.ok(report.fixKit.robotsSearchOnly.includes("GPTBot"), "robots search policy missing GPTBot");

  // Validate generated JSON-LD parses cleanly
  const jsonText = report.fixKit.jsonLd
    .replace(/^<script[^>]*>/i, "")
    .replace(/<\/script>$/i, "")
    .trim();
  const parsedSchema = JSON.parse(jsonText);
  assert.equal(parsedSchema["@context"], "https://schema.org");

  console.log(
    `✅ Live audit passed for ${target}: Score ${report.score}/100 (Grade ${report.grade}, ${report.meta.durationMs}ms, ${report.pageSnapshot.wordCount} HTML words, llms=${report.pageSnapshot.llmsPresent}, sitemapUrls=${report.pageSnapshot.sitemapUrlCount})`
  );
}
