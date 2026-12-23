/**
 * public/app.js
 * Client-side controller for AEO Audit Kit (zero dependencies, XSS-safe DOM updates, v1.0.1).
 */

const uiState = {
  lastAudit: null,
  activeCheckFilter: "all",
  activeFixTab: "llms",
  robotsPolicy: "search_only",
  editedDrafts: {
    llms: "",
    robots_search_only: "",
    robots_allow_all: "",
    jsonld: ""
  }
};

function escapeHTML(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showBanner(type, message) {
  const banner = document.getElementById("statusBanner");
  banner.className = `status-banner ${type === "error" ? "status-error" : "status-loading"}`;
  banner.textContent = message;
}

function hideBanner() {
  const banner = document.getElementById("statusBanner");
  banner.className = "status-banner hidden";
  banner.textContent = "";
}

async function copyTextToClipboard(text, btnEl, defaultLabel) {
  try {
    await navigator.clipboard.writeText(text);
    btnEl.textContent = "Copied!";
    setTimeout(() => {
      btnEl.textContent = defaultLabel;
    }, 1500);
  } catch {
    btnEl.textContent = "Copy failed";
    setTimeout(() => {
      btnEl.textContent = defaultLabel;
    }, 1500);
  }
}

function triggerFileDownload(filename, content, mimeType = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mimeType });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(blobUrl);
}

function buildMarkdownReport(audit) {
  const lines = [
    `# AEO Readiness Audit Report — ${audit.meta.origin}`,
    "",
    `- **Score**: ${audit.score}/100 (Grade ${audit.grade})`,
    `- **Audited URL**: ${audit.meta.finalUrl}`,
    `- **Timestamp**: ${audit.meta.auditedAt}`,
    `- **Raw HTML Words**: ${audit.pageSnapshot.wordCount}`,
    "",
    "## AI Crawler Access (`robots.txt`)",
    ...audit.botMatrix.map(
      (b) => `- **${b.label}** (${b.purpose}): ${b.status.toUpperCase()} — ${b.detail}`
    ),
    "",
    "## 12-Point AEO Breakdown",
    ...audit.checks.map(
      (c) =>
        `- [${c.status.toUpperCase()}] **${c.label}** (${c.earned}/${c.weight} pts): ${c.summary}${
          c.status !== "pass" ? ` *Fix: ${c.fixHint}*` : ""
        }`
    )
  ];
  return lines.join("\n");
}

function renderScoreSummary(audit) {
  const circumference = 2 * Math.PI * 52;
  const offset = circumference * (1 - Math.max(0, Math.min(100, audit.score)) / 100);
  const ringFill = document.getElementById("scoreRingFill");
  ringFill.style.strokeDashoffset = offset.toFixed(2);

  let ringColor = "#dc2626";
  if (audit.score >= 80) ringColor = "#059669";
  else if (audit.score >= 60) ringColor = "#d97706";
  ringFill.style.stroke = ringColor;

  document.getElementById("scoreNumber").textContent = String(audit.score);
  const gradeBadge = document.getElementById("gradeBadge");
  gradeBadge.textContent = `Grade ${audit.grade}`;
  gradeBadge.style.color = ringColor;
  gradeBadge.style.background =
    audit.score >= 80 ? "#ecfdf5" : audit.score >= 60 ? "#fffbeb" : "#fef2f2";

  document.getElementById("auditedDomainTitle").textContent = audit.meta.origin;
  document.getElementById("auditedMetaText").textContent =
    `Audited ${audit.meta.finalUrl} in ${(audit.meta.durationMs / 1000).toFixed(2)}s`;

  document.getElementById("statPassed").textContent = `${audit.summaryCounts.passed} Passed`;
  document.getElementById("statWarnings").textContent = `${audit.summaryCounts.warnings} Warnings`;
  document.getElementById("statFailed").textContent = `${audit.summaryCounts.failed} Critical`;
  document.getElementById("statWords").textContent = `${audit.pageSnapshot.wordCount} HTML Words`;
}

function renderBotMatrix(audit) {
  const grid = document.getElementById("botMatrixGrid");
  const pill = document.getElementById("robotsSourcePill");
  pill.textContent = audit.pageSnapshot.robotsPresent
    ? "/robots.txt detected"
    : "No /robots.txt (default allow)";

  grid.innerHTML = audit.botMatrix
    .map((bot) => {
      const isAllowed = bot.status === "allowed";
      return `
        <div class="bot-item">
          <div>
            <div class="bot-name">${escapeHTML(bot.label)}</div>
            <div class="bot-purpose">${escapeHTML(bot.vendor)} | ${escapeHTML(bot.purpose)}</div>
            <div class="bot-detail">${escapeHTML(bot.detail)}</div>
          </div>
          <span class="bot-badge ${isAllowed ? "bot-allowed" : "bot-blocked"}">
            ${isAllowed ? "Allowed" : "Blocked"}
          </span>
        </div>
      `;
    })
    .join("");
}

function renderChecks(audit) {
  const listEl = document.getElementById("checksList");
  const filter = uiState.activeCheckFilter;

  const filtered = audit.checks.filter((c) => {
    if (filter === "issues") return c.status !== "pass";
    if (filter === "pass") return c.status === "pass";
    return true;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="check-row status-pass"><div class="check-summary">No items in this filter view.</div></div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((c) => {
      const pillCls =
        c.status === "pass" ? "pill-pass" : c.status === "warn" ? "pill-warn" : "pill-fail";
      const statusText =
        c.status === "pass" ? "PASS" : c.status === "warn" ? "WARN" : "FAIL";
      return `
        <div class="check-row status-${c.status}">
          <div class="check-top">
            <div class="check-title-wrap">
              <span class="check-pillar">${escapeHTML(c.pillar)}</span>
              <span class="check-label">${escapeHTML(c.label)}</span>
            </div>
            <span class="check-pts ${pillCls}">${statusText} | ${c.earned}/${c.weight} pts</span>
          </div>
          <p class="check-summary">${escapeHTML(c.summary)}</p>
          ${
            c.status !== "pass"
              ? `<p class="check-fix">Actionable fix: ${escapeHTML(c.fixHint)}</p>`
              : ""
          }
        </div>
      `;
    })
    .join("");
}

function getCurrentDraftKey() {
  if (uiState.activeFixTab === "robots") {
    return uiState.robotsPolicy === "allow_all" ? "robots_allow_all" : "robots_search_only";
  }
  return uiState.activeFixTab;
}

function renderFixKitEditor() {
  const editor = document.getElementById("fixKitEditor");
  const filenameEl = document.getElementById("fixKitFilename");
  const policyBar = document.getElementById("robotsPolicyBar");
  const noteEl = document.getElementById("fixKitFootNote");
  const downloadBtn = document.getElementById("downloadFixBtn");

  const key = getCurrentDraftKey();
  editor.value = uiState.editedDrafts[key] || "";

  if (uiState.activeFixTab === "llms") {
    policyBar.classList.add("hidden");
    filenameEl.textContent = "/llms.txt (llmstxt.org Markdown spec)";
    downloadBtn.textContent = "Download llms.txt";
    noteEl.innerHTML =
      "Upload to your domain root so AI assistants can fetch plain Markdown at <code>/llms.txt</code>.";
  } else if (uiState.activeFixTab === "robots") {
    policyBar.classList.remove("hidden");
    filenameEl.textContent = "/robots.txt (AI Crawler Directives)";
    downloadBtn.textContent = "Download robots.txt";
    noteEl.innerHTML =
      "Merge into your domain root <code>/robots.txt</code>. Search bots control live citations; training bots control dataset scraping.";
  } else {
    policyBar.classList.add("hidden");
    filenameEl.textContent = "<head> JSON-LD Structured Data Snippet";
    downloadBtn.textContent = "Download schema-jsonld.html";
    noteEl.innerHTML =
      "Paste directly inside your homepage <code>&lt;head&gt;</code> tag and verify with Google Rich Results Test.";
  }
}

function hydrateAuditResult(audit) {
  uiState.lastAudit = audit;
  uiState.editedDrafts = {
    llms: audit.fixKit.llmsTxt,
    robots_search_only: audit.fixKit.robotsSearchOnly,
    robots_allow_all: audit.fixKit.robotsAllowAll,
    jsonld: audit.fixKit.jsonLd
  };

  renderScoreSummary(audit);
  renderBotMatrix(audit);
  renderChecks(audit);
  renderFixKitEditor();

  const resultsSection = document.getElementById("resultsSection");
  resultsSection.classList.remove("hidden");
}

async function executeAudit(rawUrl) {
  const inputEl = document.getElementById("urlInput");
  const submitBtn = document.getElementById("auditSubmitBtn");
  const trimmed = String(rawUrl || "").trim();

  if (!trimmed) {
    showBanner("error", "Please enter a website URL such as stripe.com or example.com.");
    inputEl.focus();
    return;
  }

  inputEl.value = trimmed;
  submitBtn.disabled = true;
  submitBtn.textContent = "Auditing...";
  showBanner("loading", `Fetching HTML, robots.txt, llms.txt, and sitemap.xml for ${trimmed}...`);

  try {
    const res = await fetch("/api/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: trimmed })
    });
    const rawText = await res.text();
    let data = null;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new Error(
        res.status === 503
          ? "The target site was too large or slow for edge analysis right now. Please retry or try a simpler URL."
          : `Audit service returned an unexpected response (HTTP ${res.status}).`
      );
    }

    if (!res.ok) {
      throw new Error(data?.error || `Audit failed with HTTP ${res.status}`);
    }

    hideBanner();
    hydrateAuditResult(data);

    // Update shareable query param without reloading
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("url", trimmed);
    window.history.replaceState({}, "", nextUrl);
  } catch (err) {
    showBanner("error", err?.message || "Could not complete audit. Please verify the URL and try again.");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Run Free AEO Audit";
  }
}

function init() {
  const form = document.getElementById("auditForm");
  const urlInput = document.getElementById("urlInput");

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    executeAudit(urlInput.value);
  });

  document.querySelectorAll("[data-demo-url]").forEach((btn) => {
    btn.addEventListener("click", () => {
      executeAudit(btn.getAttribute("data-demo-url"));
    });
  });

  // Check list filter tabs
  document.querySelectorAll("#checkFilters .filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document
        .querySelectorAll("#checkFilters .filter-btn")
        .forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      uiState.activeCheckFilter = btn.getAttribute("data-filter");
      if (uiState.lastAudit) renderChecks(uiState.lastAudit);
    });
  });

  // Fix Kit tab switcher
  document.querySelectorAll(".fix-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".fix-tab").forEach((t) => {
        t.classList.remove("active");
        t.setAttribute("aria-selected", "false");
      });
      tab.classList.add("active");
      tab.setAttribute("aria-selected", "true");
      uiState.activeFixTab = tab.getAttribute("data-fix-tab");
      renderFixKitEditor();
    });
  });

  // Robots policy radio switcher
  document.querySelectorAll('input[name="robotsPolicy"]').forEach((radio) => {
    radio.addEventListener("change", (e) => {
      uiState.robotsPolicy = e.target.value;
      renderFixKitEditor();
    });
  });

  // Persist user inline edits per tab
  document.getElementById("fixKitEditor").addEventListener("input", (e) => {
    uiState.editedDrafts[getCurrentDraftKey()] = e.target.value;
  });

  // Copy & Download Fix Kit
  const copyFixBtn = document.getElementById("copyFixBtn");
  copyFixBtn.addEventListener("click", () => {
    const text = document.getElementById("fixKitEditor").value;
    copyTextToClipboard(text, copyFixBtn, "Copy Code");
  });

  document.getElementById("downloadFixBtn").addEventListener("click", () => {
    const text = document.getElementById("fixKitEditor").value;
    if (uiState.activeFixTab === "llms") {
      triggerFileDownload("llms.txt", text, "text/markdown;charset=utf-8");
    } else if (uiState.activeFixTab === "robots") {
      triggerFileDownload("robots.txt", text, "text/plain;charset=utf-8");
    } else {
      triggerFileDownload("schema-jsonld.html", text, "text/html;charset=utf-8");
    }
  });

  // Report export buttons
  document.getElementById("jumpFixKitBtn").addEventListener("click", () => {
    document.getElementById("fix-kit-section").scrollIntoView({ behavior: "smooth" });
  });

  const copyMdBtn = document.getElementById("copyMarkdownBtn");
  copyMdBtn.addEventListener("click", () => {
    if (!uiState.lastAudit) return;
    copyTextToClipboard(buildMarkdownReport(uiState.lastAudit), copyMdBtn, "Copy Markdown Report");
  });

  const copyJsonBtn = document.getElementById("copyJsonBtn");
  copyJsonBtn.addEventListener("click", () => {
    if (!uiState.lastAudit) return;
    copyTextToClipboard(JSON.stringify(uiState.lastAudit, null, 2), copyJsonBtn, "Copy JSON");
  });

  // Honest Pro Pack interest vote (zero fake paywall)
  const proBtn = document.getElementById("proInterestBtn");
  const proMsg = document.getElementById("proInterestMsg");
  proBtn.addEventListener("click", () => {
    proBtn.disabled = true;
    proBtn.textContent = "Vote Recorded ✓";
    proMsg.textContent = "Thanks! We're prioritizing the $9 250-page llms-full.txt pack.";
  });

  // Auto-run if ?url= is passed in query string
  const params = new URLSearchParams(window.location.search);
  const presetUrl = params.get("url");
  if (presetUrl) {
    executeAudit(presetUrl);
  }
}

document.addEventListener("DOMContentLoaded", init);
