# AEO Audit Kit — Free AEO Audit Tool & `llms.txt` Generator

<p align="center">
  <a href="https://aeo-audit-kit.1159882124.workers.dev/">
    <img src="https://img.shields.io/badge/Live_Tool-Try_Free_AEO_Audit-0f62fe?style=for-the-badge" alt="Try Free AEO Audit" />
  </a>
</p>

**Live Tool:** [https://aeo-audit-kit.1159882124.workers.dev/](https://aeo-audit-kit.1159882124.workers.dev/)

A fast, zero-login **Answer Engine Optimization (AEO)** auditor and one-click Fix Kit generator built on **Cloudflare Workers + Static Assets** (`$0` API cost).

## ✨ What It Does

1. **Zero-Login 12-Point AEO & AI Crawler Audit (`0–100` Score)**
   - **6-Bot `robots.txt` Matrix**: Inspects live root permissions for `OAI-SearchBot`, `PerplexityBot`, `GPTBot`, `ClaudeBot`, `Google-Extended`, and `Applebot-Extended`.
   - **Spec & Hygiene Checks**: Validates `/llms.txt` (including catching SPA HTML fallback bugs), `/sitemap.xml`, `JSON-LD` syntax & schema types, FAQ signals, HTTPS/canonical hygiene, Open Graph tags, and raw HTML extractability (SPA empty-shell detection).
2. **One-Click AEO Fix Kit Workbench**
   - **`llms.txt` Generator**: Auto-categorizes real URLs from the audited site's XML sitemap and internal links into a clean `llmstxt.org`-compliant Markdown file.
   - **Split-Policy `robots.txt` Generator**: Toggle between *"Allow AI Search Citations, Block Model Training"* (`OAI-SearchBot` + `PerplexityBot` allowed; `GPTBot` + `Google-Extended` blocked) and *"Allow All AI Crawlers"*.
   - **JSON-LD Schema Patch**: Generates valid pre-filled `Organization` + `WebSite` (+ `FAQPage`) `<script type="application/ld+json">` snippets.

## 🚀 Local Development

Requires `Node.js >= 18` (zero third-party dependencies):

```bash
# Run local dev server (http://localhost:8788)
npm run dev

# Run SSRF security & live audit smoke tests
npm run test:audit

# Deploy to Cloudflare Workers
npm run deploy
```

---

### 🇨🇳 中文简介

**AEO Audit Kit** 是一个零登录、零 LLM API 成本的英文出海工具站，基于 **Cloudflare Workers + Static Assets** 免费部署：
- 输入任意网址 3 秒直出 **12 项 AEO 就绪度评分** 与 **6 大 AI 爬虫权限矩阵**（`OAI-SearchBot`、`PerplexityBot`、`GPTBot`、`ClaudeBot` 等）；
- 一键生成可在线编辑与下载的 **`llms.txt` + “允许引用但禁止训练” `robots.txt` + `JSON-LD` 修复三件套**。
- 在线访问：[https://aeo-audit-kit.1159882124.workers.dev/](https://aeo-audit-kit.1159882124.workers.dev/)
