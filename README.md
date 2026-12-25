# DriveCut Studio

**DriveCut Studio** is a Google Drive workspace for organizing **My Drive**, **Shared with me**, and **Shared Drives**, uploading files with live bandwidth throttling, managing a curated **Media Bank**, and composing/exporting videos directly from Drive media assets.

---

## Core Capabilities

### 1. Google Drive Authentication & Security
- Client-side Google sign-in via Firebase Authentication (`src/lib/auth.ts`) with the `https://www.googleapis.com/auth/drive` scope.
- Access tokens are cached strictly in memory (never written to `localStorage` or `sessionStorage`) and cleared automatically on sign-out or session expiration.
- All mutating and destructive Drive API operations (renaming, moving, creating shortcuts, batch organizing, trashing files, and uploading rendered videos) require explicit confirmation via `ConfirmationModal` or dry-run preview modals.

### 2. Custom-Speed Resumable Upload Manager
- Powered by Google Drive's resumable chunked upload API (`resumableUploadWithSpeedControl` in `src/lib/driveApi.ts`).
- **Bandwidth Presets**:
  - **Conservative** (`128 KB/s`)
  - **Balanced** (`2 MB/s`)
  - **High-Speed** (`10 MB/s`)
  - **Unlimited** (`No Cap`)
- **Custom Limits & Controls**: Enter any custom `KB/s` or `MB/s` limit, adjust the live range slider mid-transfer, and pause, resume, or cancel queued/active uploads with real-time throughput and ETA telemetry.

### 3. Folder & Shared Folder Organization
- Browse **My Drive**, **Shared with me**, **Shared Drives**, and **Starred** items (`src/components/DriveBrowser.tsx`).
- Filter shared items by `All Shared`, `Shared Folders`, or `Shared Media`, inspect sharing owner and edit permissions, and sort by name, modified date, size, or owner.
- **Shortcuts without Duplication**: Organize shared folders into your own My Drive folder structure using Google Drive shortcuts (`application/vnd.google-apps.shortcut`).
- **Sort & Organize Modal** (`src/components/SmartOrganizeModal.tsx`): Preview and execute batch folder organization by File Type (`Videos/`, `Images/`, `Audio/`, `Documents/`), Media Bank vs. Project Files, or `YYYY-MM/`.

### 4. Color-Coded Folder Labels & Tagging System
- **Custom Labels** (`src/components/FolderTagModal.tsx`, `src/lib/folderTags.ts`): Create, edit, recolor (8 curated swatches), and delete custom folder labels persisted per authenticated Google user.
- **Single & Bulk Folder Tagging**: Assign or unassign labels on individual folders (across **My Drive**, **Shared with me**, **Shared Drives**, and **Starred**) or bulk-select multiple folders to tag together.
- **Fast Filtering & Sidebar Navigation** (`src/components/LabeledFoldersView.tsx`): Filter folders by label directly inside the Drive explorer, or jump straight to categorized folders in 1 click from the sidebar **Folder Labels** section.

### 5. Global Search & Sidebar Storage Quota Monitor
- **Global Search Bar (`⌘K`)** (`src/components/GlobalSearchBar.tsx`): Search across My Drive, Shared with me, and Shared Drives from the top header with scope tabs (`All Drive`, `My Drive`, `Shared`), instant folder navigation, media preview, and one-click addition to the Media Bank.
- **Storage Quota Monitor** (`src/components/StorageQuotaMonitor.tsx`, `src/lib/storageBreakdown.ts`): Displays live Drive storage usage percentage (`usage / limit`), Drive vs. Trash breakdown, warning thresholds at 80% and 95%, and a visual segmented progress bar breaking down storage across **Videos**, **Images**, **Documents**, and **Audio & Other**.

### 6. Media Bank & Batch Rename Utility
- **Media Bank** (`src/components/MediaBankView.tsx`): Collect videos, images, and audio from any Drive or Shared folder (**Collect Media**) or scan all media across Drive.
- **Batch Rename** (`src/components/BatchRenameModal.tsx`): Rename multiple selected media assets at once using **Search & Replace** (with optional case sensitivity) or **Sequential Numbering** (`{n}` / `{name}` pattern tokens, start number, zero padding) with extension preservation and a live before/after preview.

### 7. Drive Activity Log & CSV Export
- **Action History** (`src/components/ActivityLogView.tsx`, `src/lib/activityLog.ts`): Automatically records file uploads, single and batch renames, deletions (moves to Trash), folder creations, moves, shortcuts, star toggles, and offline reconnection syncs per signed-in Google account.
- **Filtering & CSV Export**: Filter history by action category (`Uploads`, `Renames`, `Deletions`, `Offline Sync`, `Moves & Folders`), completion status, or search term, trigger one-click **Export CSV** / **Export Filtered CSV** downloads (RFC-4180 escaped with formula-injection protection and UTF-8 BOM), or clear local history with explicit confirmation.

### 8. Video Studio (Canvas + WebCodecs MP4 + WebM + Waveform)
- **Storyboard Composer & Multi-Track Magnetic Snapping** (`src/components/VideoStudioView.tsx`, `src/lib/timelineHistory.ts`, `src/components/studio/TimelineAlignmentGuides.tsx`, `src/components/studio/TimelineSnapControls.tsx`): Combine images, video clips, timed `T1` title cues, and background audio tracks sourced from Google Drive into `16:9`, `9:16`, or `1:1` synchronized timelines with full-height color-coded visual alignment guides, dual-edge snapping, configurable snap targets & magnet pull, left/right magnetic trim handles, custom ruler markers, drag-and-drop clip reordering, and **Command-pattern Undo / Redo** (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`).
- **Canvas Audio Waveform**: Decodes background audio or primary unmuted video PCM tracks via `AudioContext.decodeAudioData`, plotting peak highlights (`≥82%` / `≥95%`), detected silence segments with 1-click gap jump buttons, and interactive pointer scrubbing.
- **Client-Side MP4 (H.264/AAC) & WebM Export** (`src/lib/mp4Export.ts`, `src/lib/renderProfiles.ts`): Export `.mp4` natively in-browser via the **WebCodecs API** (`VideoEncoder` H.264 AVC + `AudioEncoder` AAC + `mp4-muxer`) for compatibility with Adobe Premiere Pro, iOS, and social apps, alongside `.webm` (VP9/VP8/H.264) presets and user-saved custom **Render Profiles**.
- **Batch 1080p Transcoder** (`src/lib/batchTranscoder.ts`, `src/components/studio/BatchTranscoderModal.tsx`): Convert multiple Google Drive videos and images in the background into standardized `1920×1080`, `1080×1920`, or `1080×1080` MP4 or WebM outputs with one-click presets, resolution compatibility badges (`4K → 1080p`, `Already 1080p`, `Upscale`), a **Needs 1080p** quick-select filter, Fit/Fill scaling, automatic source-duration detection, per-file queue status chips, in-modal Google Drive destination folder selection, batch ZIP downloads, and spreadsheet-safe Render Queue CSV manifest exports.
- **Pro Video Editing Suite** (`src/lib/proVideoEngine.ts`, `src/components/studio/ProVideoSuiteModal.tsx`):
  - **V2 Picture-in-Picture & YCbCr Chroma-Key Overlay Track**: Composite talking heads, logos, or green/blue-screen footage live over V1 with similarity, feathering, and spill suppression in both preview and offscreen renders.
  - **Keyframe Animation Curves**: Animate clip `scale`, `opacity`, and `volume` with `linear`, `ease-in`, `ease-out`, and `ease-in-out` easing and an interactive SVG curve graph.
  - **Multi-Track Audio Mixer (`A1` Voice + `A2` Music + `A3` SFX)**: Per-lane Mute/Solo/Fade-In/Fade-Out with automatic broadcast ducking of `A2` Music under active `A1` Voice energy.
  - **Automatic 540p Editing Proxies for 4K Footage**: Generates and caches lightweight 540p WebM proxies in IndexedDB (`drivecut_editing_proxies_v1`) for responsive scrubbing while preserving full-resolution 4K Drive masters for export.
- **AI Auto-B-Roll & Magic Cut** (`src/lib/magicCutEngine.ts`, `src/components/studio/TranscriptKaraokeModal.tsx`, `POST /api/gemini/auto-broll`): Automatically strip dead-air silences and filler words (`um/uh/ah/er/hmm`) via non-destructive ripple cuts, and match relevant Google Drive Media Bank clips onto Track V2 as full-screen cutaways or PiP overlays using Gemini Interactions API.
- **Live Multi-User Timeline Collaboration** (`src/server/collabSocketServer.ts`, `src/lib/collabClient.ts`, `src/components/studio/ClientReviewCollabModal.tsx`): Real WebSocket rooms (`/ws/collab`) featuring live editor presence cursors along the timeline, synced playhead review playback (`playback:sync` with Follow/Lead toggle), idempotent timeline state patches (`timeline:patch`), and timecoded client approvals (`approval:set`).
- **Cloud-Synced Team Brand Kits & `.cube` 3D LUT Packs** (`src/lib/lutEngine.ts`, `src/lib/brandKit.ts`, `src/components/studio/BrandKitModal.tsx`): Upload custom `.cube` 3D LUTs or pick from 4 built-in cinematic 3D LUT packs rendered live via trilinear interpolation in preview and export, configure team fonts and intro/outro bumpers, and push/pull `drivecut-team-brand-kit.json` across shared Google Drive workspaces.
- **Direct Multi-Platform Publishing** (`src/lib/publishHub.ts`, `src/components/studio/DirectPublishHubModal.tsx`, `src/lib/youtubePublish.ts`): Publish rendered MP4s directly to **YouTube Studio**, **TikTok Content Posting API v2**, **Instagram Graph Reels**, **LinkedIn Videos REST API**, and **Frame.io v2 Assets API** (in-memory OAuth Bearer tokens only) plus structured JSON delivery manifests.
- **Scheduled Recurring Multi-Account Drive Sync Rules** (`src/lib/driveSyncScheduler.ts`, `src/components/DriveTransferView.tsx`): Save recurring hourly, 6-hour, daily, or weekly non-destructive delta (`skip-existing`) mirror rules across multiple connected Google Drive accounts with run history and automatic background execution.
- **Pro NLE Interchange & Client Review Portal** (`src/lib/nleInterchange.ts`, `src/server/reviewStore.ts`, `src/server/collabSocketServer.ts`): Export timelines as CMX 3600 `.edl`, Final Cut Pro / DaVinci Resolve `.fcpxml`, or Premiere Pro `.xml`, and share account-free timecoded client review links.

### 9. Trash & Cross-Drive Duplicate File Finder
- **Trash Recovery & Permanent Delete** (`src/components/TrashView.tsx`): View `trashed = true` files/folders, **Restore** in 1 click, or **Delete Forever** behind confirmation.
- **Cross-Drive Duplicate Finder** (`src/lib/duplicateFinder.ts`): Scans both **My Drive** and **Trash** to flag redundant files sharing identical **MD5/SHA-256 content hashes** (even when renamed) or matching filenames/sizes, filterable by `All Matches`, `Identical Hash`, or `Identical Name`, with 1-click `Select Duplicates (Keep 1st)` quota reclamation.

### 10. IndexedDB Offline Cache, Upload Recovery & Cloud Sync
- **Deep Offline Cache & Shared Drives Sync** (`src/lib/driveCache.ts`): Stores non-sensitive Drive folder listings, Shared Drives, and folder hierarchies per user in IndexedDB (`drivecut_metadata_cache_v1`) with live progress telemetry (`pagesLoaded`, `filesCollected`) in `DriveBrowser` and automatic replay of queued offline mutations (`src/lib/offlineSync.ts`) upon reconnection.
- **Cross-Refresh Resumable Upload Recovery** (`src/lib/uploadRecovery.ts`): Saves resumable session `Location` URIs and file fingerprints so interrupted transfers probe Google Drive (`Content-Range: bytes */<size> → 308`) and resume from the last acknowledged byte.
- **Cloud Sync** (`src/lib/cloudSync.ts`): Syncs Folder Labels and Media Bank collections across devices via Google Drive `.drivecut-studio-sync.json`.

### 11. Workspace Keyboard Shortcuts
- **Navigation & Workspace**: `Alt+1`–`Alt+5` switch main tabs (`Alt+6`–`Alt+9` open Starred, Shared Drives, Trash & Duplicates, and Labeled Folders), `U` toggles Upload Manager, `⌘K`/`Ctrl+K` focuses Global Search, `?` toggles `KeyboardShortcutsModal`, and `Esc` closes panels/dialogs.
- **Media Bank**: `B` (Active Bin), `D` (All Drive Media), `/` (focus search), `1`–`4` (kind filters), `A` (select/clear all), `R` (refresh), `Enter` (open in Video Studio), `Delete` (remove selected).
- **Video Studio Timeline**: `Space`/`K` (Play/Pause), `J`/`←` & `L`/`→` (Step ±0.5s or `Shift` ±2s), `Home`/`0` & `End`, `S` (toggle magnetic snap), `⌘/Ctrl+Z` & `⌘/Ctrl+Shift+Z`/`Ctrl+Y` (Undo/Redo), `[`/`]` (select prev/next clip), `,`/`.` (reorder clip left/right), `⌘/Ctrl+D` (duplicate clip), `Delete` (remove clip).

### 12. PWA, Cross-Platform Desktop (Windows / macOS / Linux) & Native FFmpeg Sidecar
- **Progressive Web App (PWA)**: Installable desktop/mobile web app powered by `vite-plugin-pwa` with Service Worker offline asset caching and an in-app **Install App** button (`src/components/PWAInstallButton.tsx`).
- **Cross-Platform Desktop CI & Hardware-Accelerated Native FFmpeg Sidecar**: Companion **Electron** (`electron/`), **Tauri v2** (`src-tauri/`), and **GitHub Actions** (`.github/workflows/build-windows.yml`) pipelines run unit tests, Playwright E2E, and Desktop (`1280×800`) + Mobile (`390×844`) visual regression CI before shipping **Windows Portable (`.exe`)**, **signed macOS (`.dmg` arm64 + x64)** with hardened runtime entitlements (`electron/entitlements.mac.plist`), and **Linux (`AppImage`)** with SHA-256 checksums. Desktop builds also support an optional bundled native `bin/ffmpeg` sidecar (`electron/ffmpegSidecar.ts`) with automatic GPU encoder detection (`NVIDIA NVENC H.264 / 4K HEVC`, `Intel QuickSync H.264`, `Apple VideoToolbox HEVC / ProRes 422`) and CPU fallbacks executed safely with `shell: false`.

### 13. v2.4.0 Studio Mastering, Motion, Cloud Scale, Billing & Download Center
- **AI Audio Mastering & `-14 LUFS` Broadcast Normalization** (`src/lib/audioMastering.ts`, `src/components/studio/AudioMasteringThumbnailModal.tsx`): Voice isolation high-pass rumble cut, envelope denoise expander, de-esser, vocal presence EQ, ITU-R BS.1770 loudness meter, soft-knee true-peak brickwall limiter, and `-14 / -16 / -23 LUFS` presets.
- **AI Best-Frame Thumbnail Studio** (`src/lib/thumbnailStudio.ts`, `POST /api/gemini/thumbnail-hooks`): Automated Laplacian sharpness/exposure/colorfulness frame ranking, 4 Brand Kit–synced `1280×720` thumbnail layouts, measured contrast scrims, Gemini Interactions API hook suggestions, and JPG/PNG export.
- **Motion Graphics, Speed Ramps & Multi-Cam Switcher** (`src/lib/motionSpeedMulticam.ts`, `src/components/studio/MotionMulticamModal.tsx`): 5 Brand Kit–synced animated canvas templates (lower thirds, chapter banners, CTAs, pull quotes, stat callouts), variable `0.25x–4.0x` speed curves with freeze-frame holds, and mean-centered audio cross-correlation Multi-Cam angle sync with Track V1 flattening.
- **Pluggable Firestore REST Persistence, Stripe Billing & Ed25519 Desktop Licenses** (`src/server/cloudPersistenceAdapter.ts`, `src/server/billingEngine.ts`): Optional multi-instance Cloud Run Firestore REST replication for reviews, rate limits, and entitlements; Stripe Checkout & HMAC-SHA256 webhook verification; and offline-verifiable Ed25519 desktop license keys (`DCUT-V1...`).
- **Electron Desktop Auto-Updater & In-App Download Center** (`electron/autoUpdater.ts`, `src/components/launch/LaunchPlansRoiModal.tsx`, `/api/downloads/docs-index`, `/api/downloads/doc/:docId`): Allowlisted HTTPS GitHub Releases update checker with semver comparison, SHA-256 verification, portable crash log diagnostics, and an in-app Download Center for the Windows `.exe`, release ZIPs, and all 10 markdown guides.

---

## Documentation Suite

- [Product Requirements Document (PRD)](./docs/PRD.md)
- [Developer Guide](./docs/DEVELOPER_GUIDE.md)
- [User Guide](./docs/USER_GUIDE.md)
- [Software Valuation (AUD)](./docs/VALUATION_AUD.md)
- [Valuation & Technical/Security Audit](./docs/VALUATION_AND_AUDIT.md)
- [Windows Build Pipeline Guide](./docs/BUILD_PIPELINE.md)
- [Roadmap, Launch Readiness & Suggested Enhancements](./docs/ROADMAP_AND_ENHANCEMENTS.md)
- [Web Recreating Prompt](./docs/RECREATING_PROMPT.md)
- [Portable Windows .exe Prompt](./docs/RECREATING_PROMPT_WINDOWS_EXE.md)

---

## Verification Commands

```bash
npm run lint                # TypeScript check (tsc --noEmit)
npm test                    # Full Node tsx unit test suite (364 tests across 37 suites)
npm run test:e2e            # Playwright browser E2E suite
npm run test:visual         # Playwright desktop (1280x800) & mobile (390x844) visual regression CI
npm run build               # Production Vite + PWA bundle (vite build)
npm run electron:build:win   # Portable Windows .exe (release-electron/DriveCut-Studio-Portable.exe)
npm run electron:build:mac   # Signed macOS .dmg (arm64 + x64)
npm run electron:build:linux # Linux AppImage
npm run package:zips         # Portable Windows ZIP & Full Docs/Source ZIP bundles
```
