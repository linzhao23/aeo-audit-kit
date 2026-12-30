/**
 * public/llms-generator.js
 * Interactive controller for https://aeo.leanutils.com/llms-txt-file-generator
 * Supports live URL extraction via /api/audit, 4 starter presets, dynamic
 * section/link editing, real-time 5-point llms.txt spec validation, copy & download.
 */

(function () {
  const PRESETS = {
    saas: {
      name: "Acme Analytics",
      origin: "https://acme-analytics.example",
      summary:
        "Privacy-first web analytics platform helping SaaS and e-commerce teams track real-time traffic, conversions, and Core Web Vitals without cookies.",
      details:
        "Pricing starts at $0/month for up to 10,000 events. Full REST API and GDPR-compliant EU hosting included.",
      sections: [
        {
          title: "Core Product",
          links: [
            { label: "Product Overview", url: "https://acme-analytics.example/", desc: "Real-time dashboard features, funnel tracking, and Core Web Vitals monitoring" },
            { label: "Pricing Plans", url: "https://acme-analytics.example/pricing", desc: "Free tier, Pro ($19/mo), and Enterprise custom event quotas" },
            { label: "Live Demo", url: "https://acme-analytics.example/demo", desc: "Interactive public dashboard with zero signup required" }
          ]
        },
        {
          title: "Documentation",
          links: [
            { label: "Quickstart Script", url: "https://acme-analytics.example/docs/quickstart", desc: "Install the 1 KB cookie-less tracking snippet in 2 minutes" },
            { label: "REST API Reference", url: "https://acme-analytics.example/docs/api", desc: "Query pageviews, referrers, and custom events programmatically" }
          ]
        },
        {
          title: "Policies",
          links: [
            { label: "Privacy Policy", url: "https://acme-analytics.example/privacy", desc: "Zero cookies, GDPR & CCPA compliance details" }
          ]
        }
      ]
    },
    ecommerce: {
      name: "Northwind Coffee Roasters",
      origin: "https://northwind-coffee.example",
      summary:
        "Small-batch specialty coffee roaster shipping fresh single-origin beans roasted to order across the United States and Canada.",
      details:
        "Free shipping on orders over $45. Subscriptions save 15% with skip-anytime flexibility.",
      sections: [
        {
          title: "Shop & Best Sellers",
          links: [
            { label: "Single-Origin Coffees", url: "https://northwind-coffee.example/collections/single-origin", desc: "Current seasonal harvests from Ethiopia, Colombia, and Guatemala" },
            { label: "Espresso Blends", url: "https://northwind-coffee.example/collections/espresso", desc: "Balanced medium-roast blends dialed in for home espresso machines" },
            { label: "Coffee Subscriptions", url: "https://northwind-coffee.example/subscriptions", desc: "Flexible bi-weekly or monthly delivery with 15% member discount" }
          ]
        },
        {
          title: "Shipping & Policies",
          links: [
            { label: "Shipping & Roast Schedule", url: "https://northwind-coffee.example/shipping", desc: "Roasting days, transit times, and free-shipping thresholds" },
            { label: "Returns & Freshness Guarantee", url: "https://northwind-coffee.example/returns", desc: "30-day satisfaction guarantee and order support" }
          ]
        }
      ]
    },
    docs: {
      name: "EdgeKit Open Source",
      origin: "https://edgekit.example",
      summary:
        "Zero-dependency TypeScript toolkit for building sub-10ms edge APIs, structured logging, and static asset routing on Cloudflare Workers.",
      details:
        "MIT Licensed. Compatible with Node.js 22+, Bun, and Cloudflare Workers runtime.",
      sections: [
        {
          title: "Getting Started",
          links: [
            { label: "Installation & CLI", url: "https://edgekit.example/docs/install", desc: "Scaffold a new worker project in 30 seconds" },
            { label: "Routing & Middleware", url: "https://edgekit.example/docs/routing", desc: "Typed route handlers, CORS, and bounded request body limits" }
          ]
        },
        {
          title: "Reference",
          links: [
            { label: "API Reference", url: "https://edgekit.example/docs/api", desc: "Full TypeScript signatures and runtime examples" },
            { label: "GitHub Repository", url: "https://github.com/example/edgekit", desc: "Source code, issue tracker, and release changelog" }
          ]
        }
      ]
    },
    directory: {
      name: "LeanUtils",
      origin: "https://leanutils.com",
      summary:
        "Independent utility hub and curated bilingual web tools directory for e-commerce operators, SEO/AEO practitioners, and AI power users.",
      details:
        "All flagship tools run deterministically on Cloudflare Workers with zero login walls.",
      sections: [
        {
          title: "Flagship Tools",
          links: [
            { label: "TikMargin Calculator", url: "https://tikmargin.leanutils.com/", desc: "2026 US (6%) & UK (9%) TikTok Shop fee and GMV Max True Break-Even ROAS calculator" },
            { label: "AEO Audit Kit", url: "https://aeo.leanutils.com/", desc: "12-point Answer Engine Optimization auditor, 6-bot crawler matrix, and llms.txt generator" },
            { label: "AI Price Radar", url: "https://prices.leanutils.com/", desc: "Global multi-tier AI subscription pricing tracker in CNY and USD" }
          ]
        },
        {
          title: "Directory & Info",
          links: [
            { label: "Curated Tools Directory", url: "https://leanutils.com/", desc: "30 vetted free and zero-login utilities across AI, SEO, e-commerce, and micro tools" },
            { label: "About & Privacy", url: "https://leanutils.com/about", desc: "Engineering principles, curation criteria, and changelog" }
          ]
        }
      ]
    }
  };

  let state = structuredClone(PRESETS.saas);

  const siteNameEl = document.getElementById("genSiteName");
  const originEl = document.getElementById("genOrigin");
  const summaryEl = document.getElementById("genSummary");
  const detailsEl = document.getElementById("genDetails");
  const sectionsEditorEl = document.getElementById("sectionsEditor");
  const outputEl = document.getElementById("llmsOutput");
  const byteCounterEl = document.getElementById("byteCounter");
  const specChecksEl = document.getElementById("specChecks");
  const actionNoteEl = document.getElementById("genActionNote");
  const autofillForm = document.getElementById("autofillForm");
  const autofillUrlEl = document.getElementById("autofillUrl");
  const autofillBtn = document.getElementById("autofillBtn");
  const autofillStatus = document.getElementById("autofillStatus");

  function cleanSingleLine(text) {
    return String(text || "").replace(/\r?\n+/g, " ").trim();
  }

  function buildLlmsMarkdown(data) {
    const lines = [];
    const name = cleanSingleLine(data.name) || "My Website";
    const summary = cleanSingleLine(data.summary);
    const origin = cleanSingleLine(data.origin).replace(/\/+$/, "");
    const details = String(data.details || "").trim();

    lines.push(`# ${name}`);
    lines.push("");
    if (summary) {
      lines.push(`> ${summary}`);
      lines.push("");
    }
    if (origin) {
      lines.push(`Canonical URL: ${origin}/`);
      lines.push("");
    }
    if (details) {
      lines.push(details);
      lines.push("");
    }

    for (const sec of data.sections) {
      const secTitle = cleanSingleLine(sec.title);
      const validLinks = (sec.links || []).filter((l) => cleanSingleLine(l.label) && cleanSingleLine(l.url));
      if (!secTitle && validLinks.length === 0) continue;
      lines.push(`## ${secTitle || "Links"}`);
      for (const link of validLinks) {
        const label = cleanSingleLine(link.label);
        const url = cleanSingleLine(link.url);
        const desc = cleanSingleLine(link.desc);
        lines.push(desc ? `- [${label}](${url}): ${desc}` : `- [${label}](${url})`);
      }
      lines.push("");
    }

    return lines.join("\n").trimEnd() + "\n";
  }

  function validateLlmsText(text) {
    const bytes = new Blob([text]).size;
    const kb = (bytes / 1024).toFixed(1);
    byteCounterEl.textContent = `${kb} KB`;

    const checks = [
      { label: "Starts with # H1", pass: /^#\s+\S+/.test(text.trim()) },
      { label: "Has > Summary", pass: /^>\s+\S+/m.test(text) },
      { label: "Has ## Section", pass: /^##\s+\S+/m.test(text) },
      { label: "HTTPS Markdown Links", pass: /-\s+\[[^\]]+\]\(https?:\/\/[^\s)]+\)/.test(text) },
      { label: "Concise (< 20 KB)", pass: bytes > 0 && bytes <= 20480 }
    ];

    specChecksEl.innerHTML = checks
      .map(
        (c) =>
          `<span class="spec-pill ${c.pass ? "is-pass" : "is-warn"}">${c.pass ? "✓" : "!"} ${c.label}</span>`
      )
      .join("");
  }

  function syncOutputFromState() {
    const md = buildLlmsMarkdown(state);
    outputEl.value = md;
    validateLlmsText(md);
  }

  function syncInputsFromState() {
    siteNameEl.value = state.name;
    originEl.value = state.origin;
    summaryEl.value = state.summary;
    detailsEl.value = state.details;
  }

  function escapeAttr(val) {
    return String(val || "")
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }

  function renderSectionsEditor() {
    sectionsEditorEl.innerHTML = state.sections
      .map((sec, sIdx) => {
        const linksHtml = (sec.links || [])
          .map(
            (link, lIdx) => `
          <div class="gen-link-row" data-s="${sIdx}" data-l="${lIdx}">
            <div class="gen-link-top">
              <input type="text" class="js-link-label" value="${escapeAttr(link.label)}" placeholder="Link title" aria-label="Link title" />
              <input type="url" class="js-link-url" value="${escapeAttr(link.url)}" placeholder="https://example.com/page" aria-label="Link URL" />
              <button type="button" class="gen-del-btn js-del-link" title="Remove link" aria-label="Remove link">&times;</button>
            </div>
            <input type="text" class="js-link-desc" value="${escapeAttr(link.desc)}" placeholder="One-line description for AI models (optional)" aria-label="Link description" />
          </div>`
          )
          .join("");

        return `
        <div class="gen-sec-card" data-s="${sIdx}">
          <div class="gen-sec-head">
            <input type="text" class="js-sec-title" value="${escapeAttr(sec.title)}" placeholder="Section heading (e.g. Documentation)" aria-label="Section heading" />
            <div class="gen-sec-actions">
              <button type="button" class="btn-outline btn-xs js-add-link">+ Link</button>
              <button type="button" class="gen-del-btn js-del-sec" title="Remove section" aria-label="Remove section">&times;</button>
            </div>
          </div>
          <div class="gen-links-wrap">${linksHtml}</div>
        </div>`;
      })
      .join("");
  }

  function parseLlmsIntoState(rawText, fallbackUrl) {
    const lines = String(rawText || "").split(/\r?\n/);
    let name = "";
    let summary = "";
    let origin = fallbackUrl || "";
    const detailLines = [];
    const sections = [];
    let currentSec = null;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (!name && trimmed.startsWith("# ")) {
        name = trimmed.slice(2).trim();
      } else if (!summary && trimmed.startsWith("> ")) {
        summary = trimmed.slice(2).trim();
      } else if (/^Canonical URL:\s*/i.test(trimmed)) {
        origin = trimmed.replace(/^Canonical URL:\s*/i, "").trim().replace(/\/+$/, "");
      } else if (trimmed.startsWith("## ")) {
        currentSec = { title: trimmed.slice(3).trim(), links: [] };
        sections.push(currentSec);
      } else if (trimmed.startsWith("- [")) {
        const m = trimmed.match(/^-\s+\[([^\]]+)\]\(([^)]+)\)(?::\s*(.*))?$/);
        if (m) {
          if (!currentSec) {
            currentSec = { title: "Key Pages", links: [] };
            sections.push(currentSec);
          }
          currentSec.links.push({ label: m[1].trim(), url: m[2].trim(), desc: (m[3] || "").trim() });
        }
      } else if (!currentSec) {
        detailLines.push(trimmed);
      }
    }

    if (sections.length === 0) {
      sections.push({
        title: "Core Pages",
        links: [{ label: name || "Homepage", url: origin ? `${origin}/` : "https://example.com/", desc: summary || "Primary landing page" }]
      });
    }

    return {
      name: name || "My Website",
      origin: origin || "https://example.com",
      summary: summary || "",
      details: detailLines.join("\n"),
      sections
    };
  }

  // Event wiring: top-level fields
  [siteNameEl, originEl, summaryEl, detailsEl].forEach((el) => {
    el.addEventListener("input", () => {
      state.name = siteNameEl.value;
      state.origin = originEl.value;
      state.summary = summaryEl.value;
      state.details = detailsEl.value;
      syncOutputFromState();
    });
  });

  // Event wiring: delegated section & link editor
  sectionsEditorEl.addEventListener("input", (e) => {
    const secCard = e.target.closest(".gen-sec-card");
    if (!secCard) return;
    const sIdx = Number(secCard.getAttribute("data-s"));
    if (e.target.classList.contains("js-sec-title")) {
      state.sections[sIdx].title = e.target.value;
      syncOutputFromState();
      return;
    }
    const row = e.target.closest(".gen-link-row");
    if (!row) return;
    const lIdx = Number(row.getAttribute("data-l"));
    const link = state.sections[sIdx].links[lIdx];
    if (e.target.classList.contains("js-link-label")) link.label = e.target.value;
    if (e.target.classList.contains("js-link-url")) link.url = e.target.value;
    if (e.target.classList.contains("js-link-desc")) link.desc = e.target.value;
    syncOutputFromState();
  });

  sectionsEditorEl.addEventListener("click", (e) => {
    const secCard = e.target.closest(".gen-sec-card");
    if (!secCard) return;
    const sIdx = Number(secCard.getAttribute("data-s"));
    if (e.target.classList.contains("js-add-link")) {
      const base = cleanSingleLine(state.origin).replace(/\/+$/, "") || "https://example.com";
      state.sections[sIdx].links.push({ label: "New Page", url: `${base}/page`, desc: "Short description for AI assistants" });
      renderSectionsEditor();
      syncOutputFromState();
    } else if (e.target.classList.contains("js-del-sec")) {
      state.sections.splice(sIdx, 1);
      renderSectionsEditor();
      syncOutputFromState();
    } else if (e.target.classList.contains("js-del-link")) {
      const row = e.target.closest(".gen-link-row");
      const lIdx = Number(row.getAttribute("data-l"));
      state.sections[sIdx].links.splice(lIdx, 1);
      renderSectionsEditor();
      syncOutputFromState();
    }
  });

  document.getElementById("addSectionBtn").addEventListener("click", () => {
    const base = cleanSingleLine(state.origin).replace(/\/+$/, "") || "https://example.com";
    state.sections.push({
      title: "Additional Resources",
      links: [{ label: "Guide", url: `${base}/guide`, desc: "Key reference page" }]
    });
    renderSectionsEditor();
    syncOutputFromState();
  });

  // Live direct manual edits on right textarea still re-run spec validation
  outputEl.addEventListener("input", () => {
    validateLlmsText(outputEl.value);
  });

  // Starter preset buttons
  document.querySelectorAll(".gen-preset").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-preset");
      if (!PRESETS[key]) return;
      document.querySelectorAll(".gen-preset").forEach((b) => b.classList.toggle("active", b === btn));
      state = structuredClone(PRESETS[key]);
      syncInputsFromState();
      renderSectionsEditor();
      syncOutputFromState();
    });
  });

  // Copy & Download buttons
  document.getElementById("copyLlmsBtn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(outputEl.value);
      actionNoteEl.textContent = "Copied llms.txt to clipboard. Upload it to your site root as /llms.txt.";
    } catch {
      outputEl.select();
      actionNoteEl.textContent = "Selected generated text — press Ctrl+C / Cmd+C to copy.";
    }
  });

  document.getElementById("downloadLlmsBtn").addEventListener("click", () => {
    const blob = new Blob([outputEl.value], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "llms.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    actionNoteEl.textContent = "Downloaded llms.txt! Place it at /public/llms.txt or your domain root.";
  });

  // Auto-fill from Live URL via /api/audit
  autofillForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const rawUrl = autofillUrlEl.value.trim();
    if (!rawUrl) {
      autofillStatus.textContent = "Enter a public URL such as https://leanutils.com first.";
      autofillStatus.className = "gen-status is-err";
      return;
    }

    const spinner = autofillBtn.querySelector(".btn-spinner");
    const label = autofillBtn.querySelector(".btn-text");
    autofillBtn.disabled = true;
    spinner.classList.remove("hidden");
    label.textContent = "Extracting...";
    autofillStatus.className = "gen-status";
    autofillStatus.textContent = "Fetching live metadata and XML sitemap via AEO Audit Kit...";

    try {
      const resp = await fetch("/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: rawUrl })
      });
      const data = await resp.json();
      if (!resp.ok || !data?.fixKit?.llmsTxt) {
        throw new Error(data?.error || `Extraction failed (HTTP ${resp.status})`);
      }

      state = parseLlmsIntoState(data.fixKit.llmsTxt, data.meta?.origin || rawUrl);
      document.querySelectorAll(".gen-preset").forEach((b) => b.classList.remove("active"));
      syncInputsFromState();
      renderSectionsEditor();
      outputEl.value = data.fixKit.llmsTxt;
      validateLlmsText(outputEl.value);

      autofillStatus.className = "gen-status is-ok";
      autofillStatus.textContent = `Auto-filled from ${data.meta?.origin || rawUrl} (AEO Score ${data.score}/100, ${data.pageSnapshot?.sitemapUrlCount || 0} sitemap URLs scanned). Edit any field below or download immediately.`;
    } catch (err) {
      autofillStatus.className = "gen-status is-err";
      autofillStatus.textContent = err?.message || "Could not extract URL. You can still build llms.txt manually below.";
    } finally {
      autofillBtn.disabled = false;
      spinner.classList.add("hidden");
      label.textContent = "Auto-Fill from URL";
    }
  });

  // Initial render
  syncInputsFromState();
  renderSectionsEditor();
  syncOutputFromState();
})();
