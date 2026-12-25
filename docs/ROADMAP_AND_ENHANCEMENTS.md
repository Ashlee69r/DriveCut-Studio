# Remaining Work, Launch Readiness & Suggested Enhancements — DriveCut Studio

**Updated:** December 20, 2026  
**Current Baseline:** v2.4.0 · **205 TypeScript/TSX modules** · **107,300+ LoC** · **364 / 364** automated unit tests passing (`37` suites, `0` failures) · **4 / 4** Desktop (`1280×800`) & Mobile (`390×844`) Playwright Visual Regression checks passing · `tsc --noEmit` (`0` errors) · clean Vite/PWA + Electron Cross-Platform CI (Windows `.exe`, signed macOS `.dmg`, Linux `AppImage`).

---

## 1. What Is Already Complete & Verified
- **Multi-Account Google Drive Workspace & Recurring Sync Rules:** My Drive, Shared with me, Shared Drives, Starred, Trash, Hash-Aware Duplicate Finder, Hover Previews, Color-Coded Folder/File Labels, Batch Rename/Tag/Delete, Smart Organize, Share ACLs, Global Search (`⌘K`), Recent/Suggested Searches, Recharts Storage Pie Chart, Activity Log with formula-safe CSV export, and **Scheduled Recurring Multi-Account Drive-to-Drive Delta Sync Rules** (`src/lib/driveSyncScheduler.ts`).
- **Throttled Resumable Transfers & Offline Sync:** Live mid-transfer speed throttling (`128 KB/s`–`Unlimited`), nested folder drag-and-drop, cross-refresh upload session recovery, Multi-Account Drive-to-Drive Fan-Out transfers with bounded 2 MB HTTP Range streaming and verify-before-trash protection, plus IndexedDB offline browsing and reconnection replay.
- **v2.2 / v2.3 Pro Video Suite & Collaboration:** `V2` PiP & YCbCr Chroma-Key, Keyframe Curves, 3-Lane Auto-Ducking Mixer (`A1`/`A2`/`A3`), 540p 4K Proxies, AI Auto-B-Roll & Magic Cut (`POST /api/gemini/auto-broll`), Live Multi-User Timeline Collaboration (`/ws/collab`), Cloud-Synced Team Brand Kits & `.cube` 3D LUT Packs, Direct Multi-Platform Publishing (YouTube Studio, TikTok, Instagram Reels, LinkedIn, Frame.io), Hardware-Accelerated Native FFmpeg GPU Sidecar (`NVENC`/`QuickSync`/`VideoToolbox`), and Automated Playwright Visual Regression CI.
- **v2.4.0 Mastering, Motion, Cloud Scale, Billing & Download Center:**
  - **AI Audio Mastering & `-14 LUFS` Loudness (`src/lib/audioMastering.ts`):** Voice isolation high-pass rumble cut, envelope denoise expander, de-esser, vocal presence EQ, ITU-R BS.1770 loudness analyzer, soft-knee true-peak brickwall limiter, and `-14 / -16 / -23 LUFS` presets.
  - **AI Best-Frame Thumbnail Studio (`src/lib/thumbnailStudio.ts`, `POST /api/gemini/thumbnail-hooks`):** Laplacian sharpness/exposure/colorfulness frame scoring, 4 Brand Kit–synced `1280×720` layouts, Gemini Interactions API hook suggestions, and JPG/PNG export.
  - **Motion Graphics, Speed Ramps & Multi-Cam (`src/lib/motionSpeedMulticam.ts`):** 5 Brand Kit–synced animated canvas templates, variable `0.25x–4.0x` speed curves with freeze-frame holds, and mean-centered audio cross-correlation Multi-Cam sync with Track V1 flattening.
  - **Cloud Firestore REST Persistence (`src/server/cloudPersistenceAdapter.ts`):** Pluggable multi-instance Cloud Run persistence adapter with strict URL-segment allowlisting and atomic local JSON fallback wired into `ReviewStore`, `DurableRateLimiter`, and `BillingEntitlementStore`.
  - **Stripe Billing & Offline Ed25519 Desktop Licenses (`src/server/billingEngine.ts`):** Server-side Stripe Checkout REST client, constant-time HMAC-SHA256 webhook verification, atomic entitlement storage, and offline-verifiable `DCUT-V1...` Ed25519 license keys.
  - **Electron Desktop Auto-Updater & Crash Diagnostics (`electron/autoUpdater.ts`):** HTTPS allowlisted GitHub Releases update checker, semver comparison, SHA-256 verification, and portable `./data/crash-reports/` diagnostics.
  - **In-App Download & Docs Center (`LaunchPlansRoiModal.tsx`, `/api/downloads/docs-index`, `/api/downloads/doc/:docId`):** Direct preview/download of all 10 markdown guides, Windows Portable `.exe`, and both release ZIP bundles from inside the app.

---

## 2. What Is Left for Public Commercial Launch (External / Business Ops Only)

| Priority | Item | Why It Matters | Target Effort |
| --- | --- | --- | --- |
| **L1** | **Google OAuth Brand Verification & CASA Tier 2 Audit** | Required by Google before lifting the 100-user cap on the restricted `https://www.googleapis.com/auth/drive` and `youtube.upload` scopes. | External compliance (~2–4 weeks) |
| **L2** | **Code Signing Certificates (Windows EV/OV & Apple Developer ID)** | Eliminates SmartScreen & Gatekeeper warnings on `.exe` and `.dmg` builds (signing & notarization secrets are already wired in `.github/workflows/build-windows.yml`). | 0.5 day setup + certs |
| **L3** | **Production Stripe Secrets & Live Webhook Endpoint** | Billing engine, Checkout API, and webhook verification are implemented; plug in `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and `STRIPE_PRICE_*` IDs in **Settings > Secrets**. | ~15 min configuration |
| **L4** | **Firestore REST Credentials for Multi-Instance Autoscaling** | Adapter is wired into `ReviewStore`, `DurableRateLimiter`, and `BillingEntitlementStore`; add `FIRESTORE_PROJECT_ID` / `FIRESTORE_ACCESS_TOKEN` when scaling past a single Cloud Run instance. | ~15 min configuration |
| **L5** | **Desktop Auto-Update Feed URL** | Set `DRIVECUT_UPDATE_FEED_URL` to your public GitHub Releases API endpoint once signed tags are published. | ~5 min configuration |

---

## 3. Release Completion History

- **v2.2 Tracks A / B / C:** `[SHIPPED]` V2 PiP & Chroma-Key, Keyframe Curves, 3-Lane Auto-Ducking Mixer, 540p 4K Proxies, Recurring Drive Sync Rules, Direct YouTube Studio Draft Publishing, Native FFmpeg Sidecar, and 3-OS Desktop CI.
- **v2.3 Release Suite (All 6 Tracks):** `[SHIPPED]` AI Auto-B-Roll & Magic Cut, Live Multi-User Timeline Collaboration, Cloud-Synced Team Brand Kits & `.cube` 3D LUT Packs, Direct TikTok / Reels / LinkedIn / Frame.io Publishing, Hardware GPU FFmpeg Sidecar Presets (NVENC/QSV/VideoToolbox), and Automated Playwright Visual Regression CI.
- **v2.4.0 Release Suite (All 4 Tracks):** `[SHIPPED]` AI Audio Mastering (`-14 LUFS`) & Best-Frame Thumbnail Studio, Motion Graphics / Speed Ramps / Multi-Cam Switcher, Firestore REST Persistence / Stripe Billing / Ed25519 Offline Licenses / Electron Auto-Updater, and In-App Download Center + Full v2.4.0 Documentation & Version Sync.
