/**
 * scripts/test-llms-generator.mjs
 * Verifies /llms-txt-file-generator SEO metadata, JSON-LD, cross-links, and 5-URL sitemap.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const genHtml = fs.readFileSync(path.join(rootDir, "public/llms-txt-file-generator.html"), "utf8");
const genJs = fs.readFileSync(path.join(rootDir, "public/llms-generator.js"), "utf8");
const homeHtml = fs.readFileSync(path.join(rootDir, "public/index.html"), "utf8");

assert.ok(genHtml.includes('<link rel="canonical" href="https://aeo.leanutils.com/llms-txt-file-generator" />'));
assert.ok(genHtml.includes("llms.txt File Generator"));
assert.ok(!genHtml.includes("\u00B7"), "No middle dot allowed in generator HTML");
assert.ok(!genJs.includes("\u00B7"), "No middle dot allowed in generator JS");
assert.ok(homeHtml.includes('href="/llms-txt-file-generator"'), "Homepage must cross-link to /llms-txt-file-generator");
assert.ok(genHtml.includes('href="/"'), "Generator page must cross-link back to homepage");

// Parse embedded JSON-LD
const ldMatch = genHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
assert.ok(ldMatch, "Missing JSON-LD block");
const parsed = JSON.parse(ldMatch[1]);
assert.equal(parsed["@context"], "https://schema.org");
assert.equal(parsed["@graph"].length, 2);

// Verify Worker /sitemap.xml includes the new URL
const workerModule = await import("../src/worker.js");
const smResp = await workerModule.default.fetch(new Request("https://aeo.leanutils.com/sitemap.xml"), {});
assert.equal(smResp.status, 200);
const smText = await smResp.text();
assert.ok(smText.includes("<loc>https://aeo.leanutils.com/llms-txt-file-generator</loc>"));
const urlCount = (smText.match(/<url>/g) || []).length;
assert.equal(urlCount, 5, `Expected 5 sitemap URLs, got ${urlCount}`);

console.log("ALL LLMS-TXT-FILE-GENERATOR TESTS PASSED (canonical, JSON-LD, cross-links, 5-URL sitemap).");
