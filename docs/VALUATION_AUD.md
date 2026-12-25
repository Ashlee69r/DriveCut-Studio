# Software Valuation & Commercial Assessment (AUD) — DriveCut Studio

**Currency:** Australian Dollars (**AUD / $A**)  
**Version Assessed:** DriveCut Studio v2.3 (December 2026 Refresh)  
**Scope:** Full production web application (PWA), Multi-Account Google Drive Transfer & Scheduled Recurring Sync Engine, GPU-Accelerated Pro Video Studio (V2 PiP & YCbCr Chroma-Key, Keyframe Curves, A1/A2/A3 Auto-Ducking Mixer, 540p 4K Proxies, Magnetic Clip Snapping, Visual Alignment Guides & Background Batch 1080p Transcoder), AI Auto-B-Roll & Magic Cut (`POST /api/gemini/auto-broll`), Live Multi-User WebSocket Timeline Collaboration (`/ws/collab` presence cursors, synced playback & timecoded approvals), Cloud-Synced Team Brand Kits & `.cube` 3D LUT Packs, Direct Multi-Platform Publishing (YouTube Studio, TikTok, Instagram Reels, LinkedIn, Frame.io), Hardware-Accelerated Native FFmpeg Sidecar (NVENC, QuickSync, VideoToolbox), Playwright Visual Regression CI (Desktop `1280×800` & Mobile `390×844`), 3-OS Desktop CI (Windows Portable `.exe`, signed macOS `.dmg`, Linux `AppImage`), Complete Release ZIP Bundles, and Verified Test Suite (**101,500+ LoC** across **194 TypeScript/TSX modules**, **347 passing Node unit tests** across `29` suites, **4 Playwright Visual Regression checks**, and **29 Playwright E2E specs**).

---

## 1. Executive Valuation Summary (AUD)

Because **DriveCut Studio v2.2** is a production-ready, deeply tested software asset with near-zero cloud media egress or GPU rendering infrastructure overhead (keeping media transfer, WebGL/WebGPU grading, chroma-keying, 540p proxies, and WebCodecs 1080p transcoding 100% client-side while using lightweight server proxies solely for Gemini AI and review room sync), its valuation can be evaluated across three lenses:

| Valuation Lens | Conservative (AUD) | Base Case (AUD) | Upside / Strategic (AUD) | Basis & Context |
| --- | --- | --- | --- | --- |
| **1. Engineering Replacement Cost** (Build-from-Scratch) | **$A 395,000** | **$A 515,000** | **$A 650,000** | Australian senior engineering, media/WebGL/WebCodecs, YouTube/Drive sync, AI/WebSocket backend, Electron FFmpeg sidecar, QA automation & 3-OS DevOps ($A 150–$A 220/hr) |
| **2. Pre-Revenue Codebase / IP Acquisition** (Asset Sale) | **$A 210,000** | **$A 320,000** | **$A 465,000** | Clean IP + 334 automated unit tests + 29 E2E specs + hardened backend + 3-OS desktop pipeline; 10–14 months time-to-market acceleration |
| **3. Commercialised SaaS / Desktop Pro** (At 18–24 Mo Traction) | **$A 560,000** | **$A 1,680,000** | **$A 4,350,000+** | 3.5x–6.0x ARR multiple on high-margin (~92%–95% gross margin) subscription + Pro desktop license revenue |

> **Headline Assessment (Dec 2026):** As a standalone verified software asset today (pre-revenue), DriveCut Studio v2.2 carries an **engineering replacement value of ~$A 515,000** and an **immediate IP/asset acquisition value of ~$A 275,000–$A 380,000** (reflecting the v2.2 additions of the Pro Video Suite, Direct YouTube Studio Draft Publishing, Scheduled Multi-Account Drive Sync, Native FFmpeg Sidecar, and 3-OS Desktop CI). Once commercialised with modest creator/agency traction ($A 380k–$A 550k ARR), its zero-egress client-side margin profile supports a **$A 1.6M–$A 3.0M+ AUD valuation**.

---

## 2. Engineering Replacement Cost Breakdown (AUD)

Estimates assume an Australian product engineering team (**Sydney / Melbourne / Brisbane** market rates, 2026):
- **Senior Full-Stack / Frontend & Media Engineer:** $A 165/hr (contract) / $A 195/hr (blended agency)
- **Staff / WebGL / WebCodecs / Systems Specialist:** $A 195/hr (contract) / $A 225/hr (agency)
- **QA Automation & DevOps Engineer:** $A 145/hr (contract) / $A 170/hr (agency)
- **Product Design (UI/UX System, Light/Dark Parity):** $A 155/hr

### Subsystem-by-Subsystem Build Effort

| # | Subsystem / Capability | Verified Scope | Est. Hours | Base Rate (AUD/hr) | Replacement Cost (AUD) |
| --- | --- | --- | --- | --- | --- |
| 1 | **Workspace Shell, Auth, Security & Fault Isolation** | Primary + multi-account ephemeral Firebase OAuth (`inMemoryPersistence`), `ErrorBoundary`, Light/Dark/System theme, Settings, Hardened Config Backup/Restore, 37+ Keyboard Shortcuts | 220 hrs | $A 165 | **$A 36,300** |
| 2 | **Google Drive Explorer, Sharing, Labeling & Batch Tools** | My Drive / Shared / Shared Drives / Starred, Hover Previews, Batch Drag-and-Drop nested folders, Batch Rename/Tag/Delete, Smart Organize, Share ACLs, Hash-Aware Duplicate Finder & Trash | 340 hrs | $A 165 | **$A 56,100** |
| 3 | **Throttled Resumable Upload, Multi-Account Transfer & Scheduled Sync** | Dynamic chunk pacing, cross-refresh recovery, same-account move/copy, multi-destination fan-out, bounded 2 MB HTTP Range streaming, Workspace Docs/Sheets/Slides export, verify-before-trash, and **Scheduled Recurring Delta Sync Rules** | 400 hrs | $A 180 | **$A 72,000** |
| 4 | **Pro Multi-Track Video Studio, V2 Chroma-Key, Keyframes, Mixer, Proxies & Batch 1080p** | Synchronized Ruler/`V2`/`T1`/`V1`/`A1-A3` lanes, V2 PiP & YCbCr chroma-key, scale/opacity/volume keyframe curves, A1/A2/A3 auto-ducking mixer, 540p 4K proxies, magnetic snapping & alignment guides, WebGL/WebGPU shaders, WebCodecs MP4 + Stream Copy + WebM, Batch 1080p Transcoder, Pro NLE `.edl`/`.fcpxml`/`.xml` | 770 hrs | $A 195 | **$A 150,150** |
| 5 | **Gemini AI Studio Proxy, Direct YouTube Drafts & Live WebSocket Review Portal** | Rate-limited, Firebase-guarded Express API (`analyze-media`, `rough-cut`, `studio-metadata`, `transcribe-words`), Direct YouTube Data API v3 resumable draft + SRT caption upload, `ReviewStore` SSRF/role hardening, `CollabSocketServer` real-time presence | 310 hrs | $A 180 | **$A 55,800** |
| 6 | **Dual IndexedDB Offline Sync & Analytics** | `drivecut_metadata_cache_v1` (Shared Drives crawl + offline mutation queue & replay), `drivecut_studio_autosave_v1`, `drivecut_editing_proxies_v1`, Cloud Sync, Recharts Storage Pie Chart, Global/Recent/Suggested Search | 240 hrs | $A 170 | **$A 40,800** |
| 7 | **PWA, 3-OS Desktop CI (Win/macOS/Linux), Native FFmpeg Sidecar & ZIP Bundles** | Workbox PWA Service Worker, hardened Electron loopback OAuth + `./data/` portable storage, optional `bin/ffmpeg` native sidecar (`shell: false`), macOS hardened runtime entitlements (`.dmg`), Linux `AppImage`, Windows Portable `.exe`, Tauri v2 scaffold, 3-OS GitHub Actions CI, confined server downloads | 210 hrs | $A 165 | **$A 34,650** |
| 8 | **Automated Verification & Full Documentation Suite** | **334 Node unit tests** (`29` suites), **29 Playwright E2E specs**, security audits, PRD, Developer/User/Build/Roadmap guides & AUD valuation | 490 hrs | $A 150 | **$A 73,500** |
| | **Total Base Engineering Replacement Cost** | **188 modules · 98,500+ LoC · 363 automated tests** | **2,980 hrs** (~18.6 person-months) | **Blended ~$A 174/hr** | **$A 519,300** |

*Range Sensitivity:*
- **Lean / Independent Senior Team (2,500 hrs @ $A 158/hr):** **~$A 395,000**
- **Tier-1 Australian Digital Agency (3,140 hrs @ $A 207/hr):** **~$A 650,000**

---

## 3. Structural Unit Economics Advantage (Zero-COGS Client Architecture)

Traditional cloud transfer tools (e.g., MultCloud) and browser video editors (e.g., Kapwing, Veed, Descript) suffer from heavy variable cloud COGS:
- **Cloud Egress & Transfer Proxies:** Relaying 1 TB of user Drive-to-Drive transfers through AWS/GCP servers costs **$A 130–$A 180 per TB** in egress and compute bandwidth.
- **Server-Side FFmpeg / GPU Transcoding:** Rendering 1080p H.264 exports in cloud containers costs **$A 0.08–$A 0.25 per exported minute**, compressing gross margins to **60%–72%**.

**DriveCut Studio executes 100% of file streaming, WebGL/WebGPU color grading, WebCodecs H.264/AAC encoding, and IndexedDB caching directly on the user's device:**

| Metric | Typical Cloud-Proxy Competitor | DriveCut Studio (Client-First) |
| --- | --- | --- |
| Drive Transfer Proxy Egress COGS | High (scales linearly with GB moved) | **$A 0.00 / TB** (direct browser ↔ Google Drive API) |
| Video Export Render Compute COGS | High (EC2/GPU farm per render) | **$A 0.00 / export** (local WebGL + WebCodecs) |
| Hosting / CDN Static Asset Cost | Medium–High | **<$A 50–$A 250 / month** (Cloudflare Pages / Firebase Hosting) |
| Expected Gross Margin at Scale | 62%–75% | **92%–96%** |
| Data Privacy & Compliance Liability | Stores OAuth refresh tokens & user media on servers | **Memory-only OAuth tokens**; zero user media custody |

---

## 4. Competitive Market Comparables (AUD Benchmarks)

DriveCut Studio bridges **three paid software categories** that creators and agencies currently buy separately:

| Category | Comparable Products | Typical Pricing (AUD Equivalent) | DriveCut Studio Differentiation |
| --- | --- | --- | --- |
| **Multi-Account Cloud Transfer** | MultCloud, CloudHQ, Rclone (CLI) | $A 15–$A 30/mo (capped GB quotas) | Unlimited direct client transfers, multi-account simultaneous fan-out, visual UI, zero token vault |
| **Google Drive Power Management** | Filerev, Drive Organizer tools, Cyberduck | $A 10–$A 25/mo or $A 60 license | Bandwidth-throttled resumable uploader, Recharts storage pie chart, hash-aware duplicate finder, offline IndexedDB browser |
| **Browser / Quick Review Video Editor** | Clipchamp, Kapwing, WeVideo | $A 18–$A 40/mo | Zero-upload Drive-native Media Bank, WebGL shaders, WebCodecs MP4 export, offline auto-save, portable `.exe` |

---

## 5. Commercialisation Models & 3-Year AUD Revenue Scenarios

### Recommended Packaging (Hybrid SaaS + Portable Pro License)
1. **Free Tier ($A 0):** Single Google account browsing, basic uploads, Recharts storage monitor, 480p WebM export.
2. **Creator Pro ($A 19/mo or $A 169/yr AUD):** Unlimited multi-account Drive-to-Drive transfers (fan-out), 1080p/4K H.264 MP4 WebCodecs + WebGL grading, custom Render Profiles, Batch Rename/Tag/Delete, Hash-Aware Duplicate Finder, and **Portable Windows `.exe`** license.
3. **Studio / Agency Team ($A 49/seat/mo or $A 449/seat/yr AUD):** Shared Drives deep offline sync, audit CSV exports, priority support, custom branding presets, and multi-seat license management.

### Illustrative Commercial Valuation Scenarios (AUD)

| Scenario | Paying Users / Seats | Blended ARPA (AUD/mo) | Annual Recurring Revenue (ARR) | Gross Margin | Applied Multiple | Implied Valuation (AUD) |
| --- | --- | --- | --- | --- | --- | --- |
| **Conservative (Niche Indie / Micro-SaaS)** | 500 Creator Pro + 50 Studio | $A 21.70 | **$A 143,000** | 94% | 3.5x ARR | **$A 500,500** |
| **Base Case (Creator & Agency Adoption)** | 1,200 Creator Pro + 200 Studio | $A 23.30 | **$A 391,000** | 95% | 4.0x ARR | **$A 1,564,000** |
| **Upside (Google Workspace Marketplace Growth)** | 2,500 Creator Pro + 600 Studio | $A 24.80 | **$A 922,000** | 95% | 4.5x ARR | **$A 4,149,000** |

---

## 6. Key Value Drivers & Risk Factors

### Value Multipliers (What Increases Valuation)
- **Production Test Rigor:** **334 unit tests across 29 suites** + **29 Playwright E2E specs** dramatically lower due-diligence risk for an acquirer or investor.
- **Multi-Platform Distribution Surface:** Ships simultaneously as a zero-friction Web PWA plus automated 3-OS desktop releases (**Windows Portable `.exe`**, **signed macOS `.dmg`**, **Linux `AppImage`**) with optional native FFmpeg sidecar acceleration.
- **Privacy-First Architecture:** Memory-only OAuth tokens (Drive & YouTube upload) and client-side processing simplify enterprise/agency security reviews compared to server-side cloud transfer proxies.

### Commercial & Technical Risk Factors (Must Be Managed for Full Multiple)
1. **Google OAuth Verification (`drive` & `youtube.upload`):** Google classifies full Drive access as a **Restricted Scope**. Public SaaS rollout above 100 external users requires Google's **CASA Tier 2 Security Assessment** (~$A 3,000–$A 8,000/yr AUD depending on lab) and OAuth brand verification.
2. **Code Signing Certificates:** Production distribution benefits from an Authenticode EV/OV cert for Windows SmartScreen and an Apple Developer ID cert for macOS Gatekeeper notarization (both already wired into `.github/workflows/build-windows.yml`).
3. **Distribution & Acquisition Channel:** Codebase value realizes its commercial multiple only when paired with distribution (Google Workspace Marketplace listing, YouTube/creator community tutorials, Product Hunt / AppSumo launch for Pro desktop licenses).

---

## 7. Summary Valuation Recommendation (AUD)

- **For Accounting / Internal R&D Capitalisation (Replacement Cost):** **$A 465,000 – $A 550,000 AUD**
- **For Immediate Pre-Revenue IP / Acquisition Negotiation:** **$A 275,000 – $A 380,000 AUD** (post-CASA OAuth verification adds ~$A 50k–$A 75k immediate buyer confidence)
- **Target Post-Launch Valuation (12–24 Months with Workspace Marketplace Distribution):** **$A 1.6M – $A 3.0M+ AUD**


---

## v2.3 Valuation & Audit Delta (December 2026)

- **Codebase & Verification Expansion**: Grown to **101,500+ LoC** across **194 TypeScript/TSX modules**, **347 / 347** passing unit tests (29 suites), and **4 / 4** Desktop (`1280×800`) + Mobile (`390×844`) Playwright visual regression tests (which also caught and eliminated a 390px mobile landing-header overflow).
- **Commercial Value Uplift (AUD)**: Adding AI Auto-B-Roll & Magic Cut, live multi-user synced timeline reviews with timecoded approvals, cloud-synced Team Brand Kits with `.cube` 3D LUT grading, direct Frame.io / TikTok / Reels / LinkedIn publishing, and NVENC/QuickSync/VideoToolbox GPU FFmpeg presets increases estimated replacement cost by **+$48,000–$65,000 AUD** and materially strengthens Agency Team ($19/seat/mo) conversion & retention.
- **Security Controls Verified**: Server-only Gemini Interactions API (`store: false`, strict candidate `fileId` allowlist, rate-limited & Firebase Auth guarded), memory-only platform OAuth Bearer tokens (never written to `localStorage`), bounded `.cube` parser (2 MB / size 2–65 cap), and `shell: false` allowlisted FFmpeg GPU presets.
