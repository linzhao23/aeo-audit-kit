/**
 * src/audit-engine.js
 * Deterministic, zero-LLM-cost AEO & AI Crawler Readiness Audit Engine.
 * Runs identically in Cloudflare Workers and Node.js (>=18) with zero third-party packages.
 */

const USER_AGENT =
  "AEOAuditKitBot/1.0 (+https://aeo-audit-kit.1159882124.workers.dev; deterministic AEO checker)";

const AI_BOTS = [
  {
    id: "OAI-SearchBot",
    label: "OAI-SearchBot",
    vendor: "OpenAI",
    purpose: "ChatGPT Search & Citations",
    category: "search"
  },
  {
    id: "GPTBot",
    label: "GPTBot",
    vendor: "OpenAI",
    purpose: "OpenAI Model Training",
    category: "training"
  },
  {
    id: "PerplexityBot",
    label: "PerplexityBot",
    vendor: "Perplexity",
    purpose: "Perplexity Search & Citations",
    category: "search"
  },
  {
    id: "ClaudeBot",
    label: "ClaudeBot",
    vendor: "Anthropic",
    purpose: "Claude Web Crawling",
    category: "training"
  },
  {
    id: "Google-Extended",
    label: "Google-Extended",
    vendor: "Google",
    purpose: "Gemini & Vertex AI Grounding",
    category: "training"
  },
  {
    id: "Applebot-Extended",
    label: "Applebot-Extended",
    vendor: "Apple",
    purpose: "Apple Intelligence Training",
    category: "training"
  }
];

/**
 * SSRF protection: block private, loopback, link-local, metadata, and non-HTTP(S) hosts.
 */
function isPrivateOrForbiddenHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::"
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local / CGNAT check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = ipv4Match.slice(1).map(Number);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    ) {
      return true;
    }
  }

  // IPv6 private / link-local prefixes
  if (
    host.includes(":") &&
    (host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe80") ||
      host.startsWith("::ffff:127.") ||
      host.startsWith("::ffff:10.") ||
      host.startsWith("::ffff:192.168."))
  ) {
    return true;
  }

  // Must contain at least one dot for a public domain (blocks bare intranet hostnames)
  if (!host.includes(".")) return true;

  return false;
}

export function normalizeAndValidateUrl(rawInput) {
  let candidate = String(rawInput || "").trim();
  if (!candidate) {
    throw new Error("Please enter a website URL (for example, example.com).");
  }
  if (candidate.length > 512) {
    throw new Error("URL is too long.");
  }
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("Invalid URL format. Try entering a domain like stripe.com.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are not allowed.");
  }
  if (isPrivateOrForbiddenHost(parsed.hostname)) {
    throw new Error("Private, local, or non-public hostnames cannot be audited.");
  }

  // Strip fragment for clean fetching
  parsed.hash = "";
  return parsed;
}

/**
 * Bounded stream reader to prevent unbounded body buffering / Worker OOM.
 */
async function readTextBounded(response, maxBytes) {
  if (!response.body) return { text: "", truncated: false, byteLength: 0 };
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    // Return partial content gracefully if stream aborts early
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder("utf-8", { fatal: false }).decode(combined);
  return { text, truncated, byteLength: total };
}

/**
 * Fetch with manual redirect validation (SSRF-safe), timeout, and bounded body read.
 */
async function safeFetchText(initialUrl, { maxBytes = 262144, timeoutMs = 7000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let currentUrl = initialUrl;

  try {
    for (let redirects = 0; redirects <= 3; redirects++) {
      const parsed = normalizeAndValidateUrl(currentUrl);
      const res = await fetch(parsed.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,text/plain,application/xml,text/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9"
        }
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (res.body) {
          try {
            await res.body.cancel();
          } catch {
            // ignore
          }
        }
        if (!loc) {
          return { ok: false, status: res.status, finalUrl: parsed.toString(), text: "", contentType: "", error: "Empty redirect location" };
        }
        currentUrl = new URL(loc, parsed).toString();
        continue;
      }

      const contentType = res.headers.get("content-type") || "";
      const { text, truncated, byteLength } = await readTextBounded(res, maxBytes);
      return {
        ok: res.ok,
        status: res.status,
        finalUrl: parsed.toString(),
        contentType,
        text,
        truncated,
        byteLength,
        error: res.ok ? null : `HTTP ${res.status}`
      };
    }

    return { ok: false, status: 0, finalUrl: currentUrl, text: "", contentType: "", error: "Too many redirects" };
  } catch (err) {
    const msg = err?.name === "AbortError" ? "Request timed out" : (err?.message || "Network error");
    return { ok: false, status: 0, finalUrl: currentUrl, text: "", contentType: "", error: msg };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decode basic HTML entities cleanly.
 */
function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return n > 0 && n < 65536 ? String.fromCharCode(n) : " ";
    })
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || "").replace(/<[^>]+>/g, " "));
}

/**
 * Parse robots.txt groups and evaluate access for major AI bots + Sitemap declarations.
 */
function parseRobotsTxt(rawText) {
  const groups = [];
  const sitemaps = [];
  let currentAgents = [];
  let currentRules = [];
  let seenRuleInGroup = false;

  const flush = () => {
    if (currentAgents.length > 0) {
      groups.push({ agents: currentAgents, rules: currentRules });
    }
    currentAgents = [];
    currentRules = [];
    seenRuleInGroup = false;
  };

  for (const rawLine of String(rawText || "").split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();

    if (key === "sitemap" && val) {
      sitemaps.push(val);
    } else if (key === "user-agent") {
      if (seenRuleInGroup) flush();
      currentAgents.push(val.toLowerCase());
    } else if (key === "disallow" || key === "allow") {
      seenRuleInGroup = true;
      currentRules.push({ type: key, path: val });
    }
  }
  flush();

  function evaluateBot(botName) {
    const target = botName.toLowerCase();
    // Exact bot group overrides wildcard "*"
    let matchedRules = [];
    let matchedScope = "default";

    for (const g of groups) {
      if (g.agents.includes(target)) {
        matchedRules.push(...g.rules);
        matchedScope = "specific";
      }
    }

    if (matchedScope === "default") {
      for (const g of groups) {
        if (g.agents.includes("*")) {
          matchedRules.push(...g.rules);
          matchedScope = "wildcard";
        }
      }
    }

    if (matchedRules.length === 0) {
      return { status: "allowed", source: "default", detail: "No blocking rule" };
    }

    // Evaluate root path "/" using RFC 9309 longest-match precedence (Allow beats Disallow on tie)
    let bestRule = null;
    let bestLen = -1;

    for (const r of matchedRules) {
      if (r.type === "disallow" && r.path === "") {
        // Empty Disallow means allow everything
        if (bestLen < 0) {
          bestRule = { type: "allow", path: "" };
          bestLen = 0;
        }
        continue;
      }
      if (r.path === "/" || r.path === "/*") {
        const len = r.path.length;
        if (len > bestLen || (len === bestLen && r.type === "allow")) {
          bestLen = len;
          bestRule = r;
        }
      }
    }

    if (!bestRule || bestRule.type === "allow") {
      return {
        status: "allowed",
        source: matchedScope,
        detail: matchedScope === "specific" ? "Explicitly allowed" : "Allowed by wildcard"
      };
    }

    return {
      status: "blocked",
      source: matchedScope,
      detail: matchedScope === "specific" ? `Disallowed for ${botName}` : "Blocked by global Disallow: /"
    };
  }

  const botMatrix = AI_BOTS.map((bot) => {
    const evalResult = evaluateBot(bot.id);
    return {
      ...bot,
      status: evalResult.status,
      source: evalResult.source,
      detail: evalResult.detail
    };
  });

  return { botMatrix, sitemaps: [...new Set(sitemaps)], rawLength: String(rawText || "").length };
}

/**
 * Validate llms.txt according to llmstxt.org specification.
 */
function analyzeLlmsTxt(res) {
  if (!res.ok) {
    return {
      present: false,
      status: res.status,
      validSpec: false,
      isHtmlFallback: false,
      hasH1: false,
      hasBlockquote: false,
      linkCount: 0,
      preview: ""
    };
  }

  const text = res.text || "";
  const trimmed = text.trim();
  const isHtmlFallback =
    /text\/html/i.test(res.contentType) ||
    /^<!doctype\s+html/i.test(trimmed) ||
    /^<html[\s>]/i.test(trimmed);

  if (isHtmlFallback || trimmed.length === 0) {
    return {
      present: false,
      status: res.status,
      validSpec: false,
      isHtmlFallback,
      hasH1: false,
      hasBlockquote: false,
      linkCount: 0,
      preview: ""
    };
  }

  const hasH1 = /^#\s+\S+/m.test(trimmed);
  const hasBlockquote = /^>\s+\S+/m.test(trimmed);
  const links = trimmed.match(/\[[^\]]+\]\(https?:\/\/[^)]+\)/g) || [];
  const validSpec = hasH1 && links.length >= 1;

  return {
    present: true,
    status: res.status,
    validSpec,
    isHtmlFallback: false,
    hasH1,
    hasBlockquote,
    linkCount: links.length,
    preview: trimmed.slice(0, 600)
  };
}

/**
 * Extract URLs from XML sitemap (supports basic <urlset> and detects <sitemapindex>).
 */
function extractSitemapLocs(xmlText) {
  const text = String(xmlText || "");
  const isSitemapIndex = /<sitemapindex[\s>]/i.test(text);
  const locs = [];
  const regex = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let m;
  while ((m = regex.exec(text)) !== null && locs.length < 40) {
    const loc = decodeHtmlEntities(m[1]).trim();
    if (/^https?:\/\//i.test(loc)) {
      locs.push(loc);
    }
  }
  return { isSitemapIndex, locs: [...new Set(locs)] };
}

/**
 * Fast linear tag-block stripper (avoids regex backtracking on huge HTML pages in Workers 10ms CPU budget).
 */
function stripTagBlocks(html, tagName) {
  const lower = html.toLowerCase();
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let out = "";
  let cursor = 0;

  while (cursor < html.length) {
    const start = lower.indexOf(openToken, cursor);
    if (start === -1) {
      out += html.slice(cursor);
      break;
    }
    const nextChar = lower[start + openToken.length];
    if (nextChar && nextChar !== ">" && nextChar !== " " && nextChar !== "\t" && nextChar !== "\n" && nextChar !== "\r" && nextChar !== "/") {
      out += html.slice(cursor, start + openToken.length);
      cursor = start + openToken.length;
      continue;
    }
    out += html.slice(cursor, start) + " ";
    const end = lower.indexOf(closeToken, start + openToken.length);
    if (end === -1) {
      break;
    }
    cursor = end + closeToken.length;
  }
  return out;
}

/**
 * Parse HTML for structured data, semantic hierarchy, answerability, and internal links.
 * Optimized for Cloudflare Workers 10ms CPU budget by scoping head regexes and using linear stripping.
 */
function analyzeHtml(html, finalUrl) {
  const source = String(html || "");
  const parsedBase = new URL(finalUrl);
  const lowerSource = source.toLowerCase();

  // Slice <head> once so title/meta/canonical lookups run on ~10-20KB instead of full HTML
  const headEndIdx = lowerSource.indexOf("</head>");
  const headHtml = headEndIdx !== -1 ? source.slice(0, headEndIdx + 7) : source.slice(0, 24000);

  const titleMatch = headHtml.match(/<title[^>]*>([^<]{0,300})<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]) : "";

  const metaTags = headHtml.match(/<meta\b[^>]{1,600}>/gi) || [];
  const metaMap = new Map();
  for (const tag of metaTags) {
    const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!contentMatch) continue;
    const contentVal = decodeHtmlEntities(contentMatch[1] ?? contentMatch[2] ?? "");
    const nameMatch = tag.match(/\b(?:name|property)\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!nameMatch) continue;
    const key = (nameMatch[1] ?? nameMatch[2] ?? "").toLowerCase().trim();
    if (key && !metaMap.has(key)) metaMap.set(key, contentVal);
  }

  const description = metaMap.get("description") || "";
  const ogTitle = metaMap.get("og:title") || "";
  const ogDescription = metaMap.get("og:description") || "";
  const ogImage = metaMap.get("og:image") || "";
  const ogType = metaMap.get("og:type") || "";
  const authorMeta = metaMap.get("author") || "";
  const modifiedMeta =
    metaMap.get("article:modified_time") || metaMap.get("article:published_time") || "";

  let canonical = "";
  const linkTags = headHtml.match(/<link\b[^>]{1,500}>/gi) || [];
  for (const tag of linkTags) {
    if (/\brel\s*=\s*(?:"canonical"|'canonical')/i.test(tag)) {
      const hrefMatch = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      if (hrefMatch) {
        canonical = decodeHtmlEntities(hrefMatch[1] ?? hrefMatch[2] ?? "");
        break;
      }
    }
  }

  // JSON-LD Structured Data parsing (fast indexOf scan — zero regex backtracking)
  const jsonLdScripts = [];
  const jsonLdTypes = new Set();
  let jsonLdErrors = 0;
  let hasDateInSchema = false;

  let ldPos = 0;
  while (ldPos < lowerSource.length) {
    const found = lowerSource.indexOf("application/ld+json", ldPos);
    if (found === -1) break;
    const tagClose = source.indexOf(">", found);
    if (tagClose === -1) break;
    const scriptClose = lowerSource.indexOf("</script>", tagClose);
    if (scriptClose === -1) break;
    const rawJson = source.slice(tagClose + 1, scriptClose).trim();
    ldPos = scriptClose + 9;
    if (!rawJson || rawJson.length > 50000) continue;
    try {
      const parsed = JSON.parse(rawJson);
      jsonLdScripts.push(parsed);
      const collectTypes = (node) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          node.forEach(collectTypes);
          return;
        }
        if (node["@type"]) {
          const types = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
          types.forEach((t) => jsonLdTypes.add(String(t)));
        }
        if (node.dateModified || node.datePublished) {
          hasDateInSchema = true;
        }
        if (node["@graph"]) collectTypes(node["@graph"]);
        if (node.mainEntity) collectTypes(node.mainEntity);
      };
      collectTypes(parsed);
    } catch {
      jsonLdErrors++;
    }
  }

  // Extract body slice and strip script/style/svg/noscript linearly (O(n), zero backtracking)
  const bodyOpenIdx = lowerSource.indexOf("<body");
  const bodySlice =
    bodyOpenIdx !== -1 ? source.slice(bodyOpenIdx, bodyOpenIdx + 100000) : source.slice(0, 100000);

  let cleanedBody = stripTagBlocks(bodySlice, "script");
  cleanedBody = stripTagBlocks(cleanedBody, "style");
  cleanedBody = stripTagBlocks(cleanedBody, "svg");
  cleanedBody = stripTagBlocks(cleanedBody, "noscript");

  // Headings (bounded scan on cleaned body without scripts/svgs)
  const extractTags = (tag) => {
    const items = [];
    const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]{1,400}?)<\\/${tag}>`, "gi");
    let m;
    while ((m = re.exec(cleanedBody)) !== null && items.length < 30) {
      const cleaned = stripTags(m[1]);
      if (cleaned) items.push(cleaned);
    }
    return items;
  };

  const h1s = extractTags("h1");
  const h2s = extractTags("h2");
  const h3s = extractTags("h3");

  const questionHeadings = [...h2s, ...h3s].filter((h) =>
    /\?$|^(what|how|why|when|where|who|which|can|does|is|are)\b/i.test(h)
  );

  const visibleText = stripTags(cleanedBody.slice(0, 65000));
  const wordCount = visibleText ? visibleText.split(/\s+/).filter(Boolean).length : 0;

  const hasListOrTable = /<(ul|ol|table|dl)[\s>]/i.test(cleanedBody);
  const hasTimeTag = /<time[\s>]/i.test(cleanedBody);
  const looksLikeSpaShell =
    wordCount < 120 &&
    /<div[^>]+id=["'](root|app|__next|__nuxt)["'][^>]*>/i.test(bodySlice.slice(0, 6000));

  // Extract internal same-origin links from cleaned body (fast bounded scan)
  const internalLinks = [];
  const seenHref = new Set();
  const aRegex = /<a\b[^>]{0,300}\bhref=["']([^"'#]{1,250})["'][^>]{0,200}>([^<]{0,120})/gi;
  let aMatch;
  while ((aMatch = aRegex.exec(cleanedBody)) !== null && internalLinks.length < 25) {
    const rawHref = aMatch[1].trim();
    if (/^(mailto:|tel:|javascript:)/i.test(rawHref)) continue;
    try {
      const resolved = new URL(rawHref, parsedBase);
      if (resolved.origin !== parsedBase.origin) continue;
      if (/\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|pdf|zip|woff2?)$/i.test(resolved.pathname)) {
        continue;
      }
      resolved.hash = "";
      resolved.search = "";
      const key = resolved.toString();
      if (seenHref.has(key) || resolved.pathname === "/") continue;
      seenHref.add(key);
      const anchorText = decodeHtmlEntities(aMatch[2]).slice(0, 80);
      internalLinks.push({ url: key, label: anchorText || slugToTitle(resolved.pathname) });
    } catch {
      // ignore invalid href
    }
  }

  return {
    title,
    description,
    canonical,
    isHttps: parsedBase.protocol === "https:",
    og: { title: ogTitle, description: ogDescription, image: ogImage, type: ogType },
    h1s,
    h2s,
    h3s,
    questionHeadings,
    jsonLdCount: jsonLdScripts.length,
    jsonLdTypes: [...jsonLdTypes],
    jsonLdErrors,
    wordCount,
    hasListOrTable,
    looksLikeSpaShell,
    freshness: {
      hasDate: Boolean(modifiedMeta || hasDateInSchema || hasTimeTag),
      hasAuthor: Boolean(authorMeta)
    },
    internalLinks
  };
}

function slugToTitle(pathname) {
  const segs = String(pathname || "")
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean);
  if (segs.length === 0) return "Home";
  const last = segs[segs.length - 1]
    .replace(/\.(html?|php|aspx)$/i, "")
    .replace(/[-_]+/g, " ");
  return last.replace(/\b\w/g, (c) => c.toUpperCase());
}

function categorizeUrl(urlStr) {
  const path = new URL(urlStr).pathname.toLowerCase();
  if (/\/(docs|doc|documentation|api|guide|guides|reference|developer|sdk)/.test(path)) {
    return "Documentation & Guides";
  }
  if (/\/(pricing|plans|billing|enterprise)/.test(path)) {
    return "Product & Pricing";
  }
  if (/\/(features|product|products|solutions|tools|tool|platform|templates|integrations)/.test(path)) {
    return "Product & Pricing";
  }
  if (/\/(blog|articles|news|resources|learn|changelog|updates|case-studies)/.test(path)) {
    return "Resources & Blog";
  }
  if (/\/(about|company|contact|careers|faq|help|support|security|privacy|terms)/.test(path)) {
    return "Company & Support";
  }
  return "Key Pages";
}

/**
 * Generate ready-to-deploy Fix Kit: llms.txt, AI robots.txt presets, and JSON-LD starter snippet.
 */
function buildFixKit({ origin, htmlInfo, sitemapUrls, robotsData }) {
  const hostname = new URL(origin).hostname.replace(/^www\./, "");
  const siteTitle = htmlInfo.title
    ? htmlInfo.title.split(/\s*[|\-–—:]\s*/)[0].trim() || hostname
    : hostname;
  const summary =
    htmlInfo.description ||
    htmlInfo.og.description ||
    `${siteTitle} official website, core products, documentation, and key resources.`;

  // Combine sitemap URLs and discovered internal links (prioritize sitemap)
  const linkPool = [];
  const seen = new Set([`${origin}/`, origin]);

  for (const u of sitemapUrls) {
    try {
      const clean = u.replace(/\/$/, "");
      if (seen.has(clean) || seen.has(u)) continue;
      seen.add(clean);
      linkPool.push({ url: u, label: slugToTitle(new URL(u).pathname) });
    } catch {
      // ignore
    }
  }

  for (const item of htmlInfo.internalLinks) {
    const clean = item.url.replace(/\/$/, "");
    if (seen.has(clean) || seen.has(item.url)) continue;
    seen.add(clean);
    linkPool.push(item);
  }

  const grouped = new Map();
  const order = [
    "Product & Pricing",
    "Documentation & Guides",
    "Resources & Blog",
    "Key Pages",
    "Company & Support"
  ];

  for (const entry of linkPool.slice(0, 28)) {
    const cat = categorizeUrl(entry.url);
    if (!grouped.has(cat)) grouped.set(cat, []);
    if (grouped.get(cat).length < 8) {
      grouped.get(cat).push(entry);
    }
  }

  const llmsLines = [
    `# ${siteTitle}`,
    "",
    `> ${summary}`,
    "",
    `Canonical URL: ${htmlInfo.canonical || `${origin}/`}`,
    ""
  ];

  let addedAnySection = false;
  for (const sec of order) {
    const list = grouped.get(sec);
    if (!list || list.length === 0) continue;
    addedAnySection = true;
    llmsLines.push(`## ${sec}`);
    for (const item of list) {
      llmsLines.push(`- [${item.label}](${item.url})`);
    }
    llmsLines.push("");
  }

  if (!addedAnySection) {
    llmsLines.push("## Core Pages");
    llmsLines.push(`- [${siteTitle} Home](${origin}/)`);
    llmsLines.push(`- [Pricing](${origin}/pricing): Plans and billing overview`);
    llmsLines.push(`- [Documentation](${origin}/docs): Guides and reference`);
    llmsLines.push("");
  }

  const sitemapLine =
    (robotsData.sitemaps && robotsData.sitemaps[0]) || `${origin}/sitemap.xml`;

  const robotsSearchOnly = [
    `# AI Crawler Policy for ${hostname} (Allow AI Search Citations, Block Model Training)`,
    "User-agent: *",
    "Allow: /",
    "",
    "# Allow live AI search & citation bots",
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "",
    "User-agent: PerplexityBot",
    "Allow: /",
    "",
    "User-agent: Claude-SearchBot",
    "Allow: /",
    "",
    "# Block bulk LLM pre-training scrapers",
    "User-agent: GPTBot",
    "Disallow: /",
    "",
    "User-agent: Google-Extended",
    "Disallow: /",
    "",
    "User-agent: Applebot-Extended",
    "Disallow: /",
    "",
    "User-agent: CCBot",
    "Disallow: /",
    "",
    `Sitemap: ${sitemapLine}`
  ].join("\n");

  const robotsAllowAll = [
    `# AI Crawler Policy for ${hostname} (Maximum AI Search & Assistant Visibility)`,
    "User-agent: *",
    "Allow: /",
    "",
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "",
    "User-agent: GPTBot",
    "Allow: /",
    "",
    "User-agent: PerplexityBot",
    "Allow: /",
    "",
    "User-agent: ClaudeBot",
    "Allow: /",
    "",
    "User-agent: Google-Extended",
    "Allow: /",
    "",
    `Sitemap: ${sitemapLine}`
  ].join("\n");

  const schemaObj = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        name: siteTitle,
        url: `${origin}/`,
        description: summary
      },
      {
        "@type": "WebSite",
        name: siteTitle,
        url: `${origin}/`,
        description: summary
      }
    ]
  };

  if (htmlInfo.questionHeadings.length > 0) {
    schemaObj["@graph"].push({
      "@type": "FAQPage",
      mainEntity: htmlInfo.questionHeadings.slice(0, 3).map((q) => ({
        "@type": "Question",
        name: q,
        acceptedAnswer: {
          "@type": "Answer",
          text: "Add a concise 2-3 sentence direct answer here for AI answer engines."
        }
      }))
    });
  }

  const jsonLd = `<script type="application/ld+json">\n${JSON.stringify(schemaObj, null, 2)}\n</script>`;

  return {
    siteTitle,
    summary,
    llmsTxt: llmsLines.join("\n").trim() + "\n",
    robotsSearchOnly,
    robotsAllowAll,
    jsonLd
  };
}

function gradeFromScore(score) {
  if (score >= 92) return "A+";
  if (score >= 84) return "A";
  if (score >= 74) return "B";
  if (score >= 60) return "C";
  if (score >= 45) return "D";
  return "F";
}

/**
 * Main entry: run the full 12-point AEO & AI Crawler Readiness Audit on any public URL.
 */
export async function runAeoAudit(rawUrl) {
  const startedAt = Date.now();
  const targetUrl = normalizeAndValidateUrl(rawUrl);
  const origin = targetUrl.origin;

  // Fetch homepage, robots.txt, llms.txt, and default sitemap.xml in parallel (CPU-lean bounded streams)
  const [pageRes, robotsRes, llmsRes, defaultSitemapRes] = await Promise.all([
    safeFetchText(targetUrl.toString(), { maxBytes: 140000, timeoutMs: 7000 }),
    safeFetchText(`${origin}/robots.txt`, { maxBytes: 32768, timeoutMs: 5000 }),
    safeFetchText(`${origin}/llms.txt`, { maxBytes: 32768, timeoutMs: 5000 }),
    safeFetchText(`${origin}/sitemap.xml`, { maxBytes: 65536, timeoutMs: 5000 })
  ]);

  if (!pageRes.ok && !pageRes.text) {
    throw new Error(
      `Could not fetch ${targetUrl.toString()} (${pageRes.error || `HTTP ${pageRes.status}`}). Check that the site is publicly accessible.`
    );
  }

  const finalOrigin = new URL(pageRes.finalUrl).origin;
  const robotsData = robotsRes.ok
    ? parseRobotsTxt(robotsRes.text)
    : {
        botMatrix: AI_BOTS.map((b) => ({
          ...b,
          status: "allowed",
          source: "default",
          detail: "No robots.txt (allowed by default)"
        })),
        sitemaps: [],
        rawLength: 0
      };

  // Discover sitemap URLs (fall back to robots.txt Sitemap directive if /sitemap.xml 404s)
  let sitemapFound = defaultSitemapRes.ok && /<(urlset|sitemapindex)[\s>]/i.test(defaultSitemapRes.text);
  let sitemapInfo = sitemapFound
    ? extractSitemapLocs(defaultSitemapRes.text)
    : { isSitemapIndex: false, locs: [] };

  if (!sitemapFound && robotsData.sitemaps.length > 0) {
    const altRes = await safeFetchText(robotsData.sitemaps[0], { maxBytes: 65536, timeoutMs: 4500 });
    if (altRes.ok && /<(urlset|sitemapindex)[\s>]/i.test(altRes.text)) {
      sitemapFound = true;
      sitemapInfo = extractSitemapLocs(altRes.text);
    }
  }

  // If sitemap is an index, pull the first child sitemap to enrich llms.txt links
  let sitemapUrls = sitemapInfo.locs;
  if (sitemapFound && sitemapInfo.isSitemapIndex && sitemapInfo.locs.length > 0) {
    const childRes = await safeFetchText(sitemapInfo.locs[0], { maxBytes: 40000, timeoutMs: 4000 });
    if (childRes.ok && /<urlset[\s>]/i.test(childRes.text)) {
      const childInfo = extractSitemapLocs(childRes.text);
      if (childInfo.locs.length > 0) sitemapUrls = childInfo.locs;
    }
  }

  const llmsInfo = analyzeLlmsTxt(llmsRes);
  const htmlInfo = analyzeHtml(pageRes.text, pageRes.finalUrl);

  // Build 12 deterministic AEO checks (Total = 100 pts)
  const searchBotsBlocked = robotsData.botMatrix.filter(
    (b) => b.category === "search" && b.status === "blocked"
  );
  const allBotsBlocked = robotsData.botMatrix.filter((b) => b.status === "blocked");

  const checks = [
    // Pillar 1: AI Crawler Access (34 pts)
    {
      id: "ai_search_bots",
      pillar: "AI Crawler Access",
      label: "AI Search & Citation Bots Allowed (OAI-SearchBot, PerplexityBot)",
      weight: 14,
      earned: searchBotsBlocked.length === 0 ? 14 : searchBotsBlocked.length === 1 ? 6 : 0,
      status: searchBotsBlocked.length === 0 ? "pass" : "fail",
      summary:
        searchBotsBlocked.length === 0
          ? "Both live AI citation crawlers (OAI-SearchBot & PerplexityBot) can access your site."
          : `Blocked in robots.txt: ${searchBotsBlocked.map((b) => b.id).join(", ")}. Blocking search bots prevents live ChatGPT/Perplexity citations.`,
      fixHint: "Allow OAI-SearchBot and PerplexityBot in robots.txt even if you choose to block GPTBot training."
    },
    {
      id: "llms_txt",
      pillar: "AI Crawler Access",
      label: "llms.txt Present & Spec-Compliant (llmstxt.org)",
      weight: 12,
      earned: llmsInfo.validSpec ? 12 : llmsInfo.present ? 7 : 0,
      status: llmsInfo.validSpec ? "pass" : llmsInfo.present ? "warn" : "fail",
      summary: llmsInfo.validSpec
        ? `Valid /llms.txt found (${llmsInfo.linkCount} structured Markdown links).`
        : llmsInfo.isHtmlFallback
          ? "/llms.txt returned an HTML page instead of plain Markdown text (common SPA fallback bug)."
          : llmsInfo.present
            ? "/llms.txt exists but is missing standard # H1 title or [Label](URL) links."
            : "No /llms.txt file found at the site root.",
      fixHint: "Download the auto-generated llms.txt in the Fix Kit tab below and publish it at /llms.txt."
    },
    {
      id: "xml_sitemap",
      pillar: "AI Crawler Access",
      label: "XML Sitemap Discoverable",
      weight: 8,
      earned: sitemapFound ? 8 : robotsData.sitemaps.length > 0 ? 4 : 0,
      status: sitemapFound ? "pass" : "warn",
      summary: sitemapFound
        ? `Valid XML sitemap detected (${sitemapUrls.length}+ indexed URLs extracted).`
        : "No valid /sitemap.xml found or declared in robots.txt.",
      fixHint: "Publish /sitemap.xml and declare `Sitemap: https://yourdomain.com/sitemap.xml` inside robots.txt."
    },

    // Pillar 2: Structured Entity & Schema (34 pts)
    {
      id: "json_ld",
      pillar: "Structured Data",
      label: "Valid JSON-LD Structured Data",
      weight: 14,
      earned:
        htmlInfo.jsonLdCount > 0 && htmlInfo.jsonLdErrors === 0
          ? 14
          : htmlInfo.jsonLdCount > 0
            ? 8
            : 0,
      status:
        htmlInfo.jsonLdCount > 0 && htmlInfo.jsonLdErrors === 0
          ? "pass"
          : htmlInfo.jsonLdCount > 0
            ? "warn"
            : "fail",
      summary:
        htmlInfo.jsonLdCount > 0
          ? `Found ${htmlInfo.jsonLdCount} JSON-LD block(s): ${htmlInfo.jsonLdTypes.slice(0, 6).join(", ") || "Generic"}${htmlInfo.jsonLdErrors > 0 ? ` (${htmlInfo.jsonLdErrors} syntax error)` : ""}.`
          : "No JSON-LD schema found. Answer engines rely heavily on Organization, Product, and FAQPage JSON-LD for entity grounding.",
      fixHint: "Paste the generated JSON-LD starter snippet from the Fix Kit tab into your <head>."
    },
    {
      id: "faq_signals",
      pillar: "Structured Data",
      label: "FAQ / Direct Question-Answer Signals",
      weight: 8,
      earned:
        htmlInfo.jsonLdTypes.includes("FAQPage") || htmlInfo.questionHeadings.length >= 2
          ? 8
          : htmlInfo.questionHeadings.length === 1
            ? 4
            : 0,
      status:
        htmlInfo.jsonLdTypes.includes("FAQPage") || htmlInfo.questionHeadings.length >= 2
          ? "pass"
          : "warn",
      summary: htmlInfo.jsonLdTypes.includes("FAQPage")
        ? `FAQPage JSON-LD detected alongside ${htmlInfo.questionHeadings.length} question-style heading(s).`
        : htmlInfo.questionHeadings.length >= 2
          ? `Detected ${htmlInfo.questionHeadings.length} question-style headings (good AEO extractability; consider adding FAQPage schema).`
          : "Few or no question-style headings / FAQ blocks detected.",
      fixHint: "Add 3-5 buyer-intent H2/H3 questions answered directly in 2-3 concise sentences."
    },
    {
      id: "canonical_https",
      pillar: "Structured Data",
      label: "HTTPS & Canonical URL Hygiene",
      weight: 6,
      earned: htmlInfo.isHttps && htmlInfo.canonical ? 6 : htmlInfo.isHttps ? 3 : 0,
      status: htmlInfo.isHttps && htmlInfo.canonical ? "pass" : "warn",
      summary:
        htmlInfo.isHttps && htmlInfo.canonical
          ? `HTTPS active with canonical URL: ${htmlInfo.canonical}`
          : !htmlInfo.isHttps
            ? "Site loaded over insecure HTTP."
            : "HTTPS active, but missing <link rel=\"canonical\"> tag.",
      fixHint: "Add <link rel=\"canonical\" href=\"...\"> so LLMs consolidate citations to one URL."
    },
    {
      id: "open_graph",
      pillar: "Structured Data",
      label: "Open Graph Entity Metadata",
      weight: 6,
      earned:
        htmlInfo.og.title && htmlInfo.og.description
          ? 6
          : htmlInfo.og.title || htmlInfo.og.description
            ? 3
            : 0,
      status: htmlInfo.og.title && htmlInfo.og.description ? "pass" : "warn",
      summary:
        htmlInfo.og.title && htmlInfo.og.description
          ? "og:title and og:description are configured cleanly."
          : "Incomplete Open Graph metadata (missing og:title or og:description).",
      fixHint: "Add og:title, og:description, and og:image to strengthen citation preview cards."
    },

    // Pillar 3: Extractability & Content Readiness (32 pts)
    {
      id: "ssr_extractability",
      pillar: "AI Extractability",
      label: "Server-Rendered Text Readability (No Empty JS Shell)",
      weight: 10,
      earned: htmlInfo.looksLikeSpaShell ? 0 : htmlInfo.wordCount >= 200 ? 10 : htmlInfo.wordCount >= 60 ? 6 : 2,
      status: htmlInfo.looksLikeSpaShell ? "fail" : htmlInfo.wordCount >= 200 ? "pass" : "warn",
      summary: htmlInfo.looksLikeSpaShell
        ? `Thin JS SPA shell detected (only ${htmlInfo.wordCount} raw HTML words). Many AI crawlers do not execute client-side JavaScript.`
        : `Raw HTML contains ~${htmlInfo.wordCount} readable words without requiring JS execution.`,
      fixHint: "Ensure core copy, pricing, and FAQs render in initial HTML (SSR or static pre-rendering)."
    },
    {
      id: "meta_title_desc",
      pillar: "AI Extractability",
      label: "Title & Meta Description Clarity",
      weight: 7,
      earned:
        htmlInfo.title.length >= 15 && htmlInfo.description.length >= 50
          ? 7
          : htmlInfo.title.length > 0
            ? 4
            : 0,
      status: htmlInfo.title.length >= 15 && htmlInfo.description.length >= 50 ? "pass" : "warn",
      summary:
        htmlInfo.title && htmlInfo.description
          ? `Title (${htmlInfo.title.length} chars) and meta description (${htmlInfo.description.length} chars) present.`
          : !htmlInfo.title
            ? "Missing <title> tag."
            : "Meta description is missing or too short (<50 chars).",
      fixHint: "Write a clear 45-60 char title and 110-155 char value-proposition description."
    },
    {
      id: "heading_structure",
      pillar: "AI Extractability",
      label: "Clean H1 & Subheading Hierarchy",
      weight: 6,
      earned:
        htmlInfo.h1s.length === 1 && htmlInfo.h2s.length >= 2
          ? 6
          : htmlInfo.h1s.length >= 1
            ? 3
            : 0,
      status: htmlInfo.h1s.length === 1 && htmlInfo.h2s.length >= 2 ? "pass" : "warn",
      summary: `Found ${htmlInfo.h1s.length} H1, ${htmlInfo.h2s.length} H2, and ${htmlInfo.h3s.length} H3 headings.`,
      fixHint: "Use exactly one descriptive H1 and structure sections with clear H2/H3 subheadings."
    },
    {
      id: "structured_formatting",
      pillar: "AI Extractability",
      label: "Machine-Extractable Lists or Tables",
      weight: 5,
      earned: htmlInfo.hasListOrTable ? 5 : 0,
      status: htmlInfo.hasListOrTable ? "pass" : "warn",
      summary: htmlInfo.hasListOrTable
        ? "Contains semantic lists or comparison tables that LLMs extract cleanly."
        : "No semantic <ul>/<ol>/<table> blocks found in primary body markup.",
      fixHint: "Break dense paragraphs into bulleted key takeaways or feature comparison tables."
    },
    {
      id: "freshness_signals",
      pillar: "AI Extractability",
      label: "Freshness & Authorship Signals",
      weight: 4,
      earned: htmlInfo.freshness.hasDate || htmlInfo.freshness.hasAuthor ? 4 : 0,
      status: htmlInfo.freshness.hasDate || htmlInfo.freshness.hasAuthor ? "pass" : "warn",
      summary:
        htmlInfo.freshness.hasDate || htmlInfo.freshness.hasAuthor
          ? "Freshness date or authorship metadata detected."
          : "No dateModified, <time>, or author metadata detected.",
      fixHint: "Add dateModified in JSON-LD or visible <time> tags so AI engines trust content freshness."
    }
  ];

  const totalScore = checks.reduce((sum, c) => sum + c.earned, 0);
  const grade = gradeFromScore(totalScore);

  const fixKit = buildFixKit({
    origin: finalOrigin,
    htmlInfo,
    sitemapUrls,
    robotsData
  });

  return {
    meta: {
      requestedUrl: targetUrl.toString(),
      finalUrl: pageRes.finalUrl,
      origin: finalOrigin,
      auditedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt
    },
    score: totalScore,
    grade,
    summaryCounts: {
      passed: checks.filter((c) => c.status === "pass").length,
      warnings: checks.filter((c) => c.status === "warn").length,
      failed: checks.filter((c) => c.status === "fail").length,
      blockedAiBots: allBotsBlocked.length
    },
    pageSnapshot: {
      title: htmlInfo.title,
      description: htmlInfo.description,
      h1: htmlInfo.h1s[0] || "",
      wordCount: htmlInfo.wordCount,
      jsonLdTypes: htmlInfo.jsonLdTypes,
      sitemapUrlCount: sitemapUrls.length,
      llmsPresent: llmsInfo.present,
      llmsLinkCount: llmsInfo.linkCount,
      robotsPresent: robotsRes.ok
    },
    botMatrix: robotsData.botMatrix,
    checks,
    fixKit
  };
}
