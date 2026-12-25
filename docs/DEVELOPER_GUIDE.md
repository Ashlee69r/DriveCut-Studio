# Developer Documentation — DriveCut Studio

**Version:** 2.0  
Complete technical reference for engineers developing, extending, auditing, and testing **DriveCut Studio**. Covers the React/TypeScript workspace architecture, multi-account in-memory OAuth, the Google Drive-to-Google Drive transfer engine, Recharts storage analytics, dual IndexedDB stores (Drive Cache + Studio Auto-Save), WebGL/WebGPU shaders & WebCodecs MP4 encoding, Electron portable packaging, and the full 177-test verification suite.

---

## 1. Tech Stack & Runtime

| Layer | Technology |
| --- | --- |
| UI Framework | React 19 (`react`, `react-dom`) + TypeScript 5.8 (strict `tsc --noEmit`) |
| Build Tooling | Vite 8 (`@vitejs/plugin-react`, `@tailwindcss/vite`, `vite-plugin-pwa`) |
| Styling & Charts | Tailwind CSS v4 (`src/index.css` Light/Dark tokens), Lucide Icons (`lucide-react`), Recharts (`recharts` v3) |
| Authentication | Firebase Auth (`firebase/auth`) — primary session + isolated ephemeral secondary app (`inMemoryPersistence`) for multi-account linking |
| Cloud Storage API | Google Drive REST API v3 (`/drive/v3/*`, `/upload/drive/v3/*`) |
| Local Persistence | Dual IndexedDB (`drivecut_metadata_cache_v1` & `drivecut_studio_autosave_v1`) + user-scoped `localStorage` |
| Video & GPU Pipeline | WebGL / WebGPU GLSL shaders + Canvas 2D software fallback, WebAudio API, `MediaRecorder` (`.webm`), WebCodecs (`VideoEncoder`/`AudioEncoder`) + `mp4-muxer` (`.mp4`) |
| Desktop & CI | Electron (`electron/main.ts`, `electron/preload.ts`, `electron-builder` portable `.exe`), Tauri v2 (`src-tauri/`), GitHub Actions (`.github/workflows/build-windows.yml`) |
| Unit Tests | Node built-in test runner via `tsx --test` (**148 tests** across 25 test files) |
| E2E Tests | Playwright Test (`@playwright/test`, **29 end-to-end specs** in `src/tests/navigation.test.ts`) |

---

## 2. Project Structure (86 Source Modules, 30,377+ LoC)

```text
├── playwright.config.ts                 # Playwright E2E runner (Vite on :4173, VITE_E2E_TEST=true)
├── vite.config.ts                       # Vite + React + Tailwind + VitePWA (Workbox 6 MiB cache limit)
├── package.json                         # Scripts + electron-builder portable .exe configuration
├── .github/workflows/build-windows.yml  # Automated Windows CI build + portable .exe artifact upload
├── electron/
│   ├── main.ts                          # Electron shell, loopback HTTP OAuth callback server & ./data/ storage
│   └── preload.ts                       # Secure contextBridge preload API
├── src-tauri/                           # Companion Tauri v2 WebView2 Rust shell
├── public/                              # PWA icons (192x192, 512x512, maskable, apple-touch, SVG)
├── docs/
│   ├── PRD.md                           # Product Requirements Document (v2.0)
│   ├── DEVELOPER_GUIDE.md               # Architecture, protocols & testing reference (v2.0)
│   ├── VALUATION_AUD.md                 # Engineering replacement cost & commercial valuation in AUD
│   ├── RECREATING_PROMPT.md             # Stack-agnostic prompt to recreate DriveCut Studio (v2.0)
│   ├── RECREATING_PROMPT_WINDOWS_EXE.md # Portable Windows .exe, Electron/Tauri & CI specification
│   ├── BUILD_PIPELINE.md                # GitHub Actions CI secrets, manual dispatch & artifacts guide
│   └── USER_GUIDE.md                    # End-user workflow handbook
└── src/
    ├── App.tsx                          # Workspace shell, auth, upload refs, cloud/offline sync & ErrorBoundaries
    ├── index.css                        # Tailwind v4 entry + dark mode class variant + font tokens
    ├── main.tsx                         # React 19 mount
    ├── types/drive.ts                   # Shared TypeScript domain contracts
    ├── hooks/usePWAInstall.ts           # beforeinstallprompt listener & install CTA hook
    ├── lib/                             # Pure framework-agnostic domain logic & API clients (31 modules)
    │   ├── auth.ts                      # Primary + multi-account in-memory OAuth & E2E session hooks
    │   ├── driveApi.ts                  # Drive v3 REST client, cloud sync IO & throttled resumable uploader
    │   ├── driveTransfer.ts             # Same-account & multi-account Drive-to-Drive transfer engine
    │   ├── driveCache.ts                # IndexedDB Drive metadata cache (`drivecut_metadata_cache_v1`)
    │   ├── studioAutosave.ts            # IndexedDB Video Studio timeline auto-save (`drivecut_studio_autosave_v1`)
    │   ├── offlineSync.ts               # Offline Star/Rename queue, coalescing & reconnection replay
    │   ├── uploadRecovery.ts            # Resumable upload Location URI & fingerprint persistence
    │   ├── cloudSync.ts                 # Cross-device `.drivecut-studio-sync.json` serialization & merge
    │   ├── storageBreakdown.ts          # 5-category classifier (Video, Audio, Images, Documents, Other) + Recharts pie datum builder
    │   ├── batchDelete.ts               # Permission partitioning, selection summaries & concurrent delete runner
    │   ├── batchRename.ts               # Extension-preserving Prefix/Suffix, Search/Replace & Sequential planner
    │   ├── batchUploadDrop.ts           # webkitGetAsEntry directory traversal & nested Drive folder creator
    │   ├── duplicateFinder.ts           # Hash-aware (MD5) & metadata duplicate grouper + reclaimable byte math
    │   ├── filePreviewTooltip.ts        # Tooltip metadata formatting & viewport-clamped positioning math
    │   ├── folderTags.ts                # Per-user folder/file label store & 8-swatch palette
    │   ├── activityLog.ts               # Per-user 250-entry audit log (incl. 'transfer' & 'offline-sync') + CSV
    │   ├── recentSearches.ts            # Per-user 10-item localStorage search history
    │   ├── suggestedSearches.ts         # IndexedDB cache-driven folder & recent file query suggestions
    │   ├── mediaQuickActions.ts         # Media Bank quick action helpers (duplicate, download, rename)
    │   ├── permissions.ts               # Google Drive sharing & ACL helper utilities
    │   ├── webglFilters.ts              # GLSL fragment shaders, WebGL context wrapper & Canvas 2D fallback
    │   ├── hardwareAcceleration.ts      # Hardware Acceleration preference store & WebGL/WebCodecs gating
    │   ├── mp4Export.ts                 # WebCodecs H.264/AAC encoder + mp4-muxer ISO BMFF muxer
    │   ├── timelineHistory.ts           # Command-Pattern Undo/Redo, waveform analysis, snapping & stereo VU math
    │   ├── renderProfiles.ts            # Custom user-saved export profiles + clamping & MIME selection
    │   ├── videoPresets.ts              # Built-in 1080p/720p/480p presets, dimensions & ETA math
    │   ├── keyboardShortcuts.ts         # 37 global/section shortcut bindings & editable-target guards
    │   ├── configBackup.ts              # JSON export/restore of Labels, Render Profiles & Recent Searches
    │   ├── theme.ts                     # Light/Dark/System theme resolver & DOM class synchronization
    │   ├── format.ts                    # Shortcut resolvers, MIME classifiers & byte/speed/duration formatters
    │   └── __tests__/                   # 18 focused domain unit test suites
    ├── tests/                           # 7 additional unit test suites + Playwright E2E spec (navigation.test.ts)
    └── components/                      # 26 modular React UI components
        ├── DriveBrowser.tsx             # Drive explorer, batch dropzone, hover tooltips & batch actions
        ├── DriveTransferView.tsx        # Dual-pane Same-Account & Multi-Account Drive-to-Drive transfer UI
        ├── StorageQuotaMonitor.tsx      # Sidebar quota meter + interactive Recharts PieChart breakdown
        ├── VideoStudioView.tsx          # Storyboard NLE, WebGL shaders, Auto-Save, Waveforms, VU & Export
        ├── MediaBankView.tsx            # Curated asset bin, Drive-wide media discovery & Quick Actions
        ├── ActivityLogView.tsx          # Filterable audit log (Uploads, Transfers, Offline Sync...) + CSV export
        ├── TrashView.tsx                # Drive Trash recovery/delete + Hash-Aware Duplicate Finder
        ├── LabeledFoldersView.tsx       # Color-coded labeled folders & files gallery
        ├── UploadManagerPanel.tsx       # Resumable upload slide-over drawer, speed caps & recovery
        ├── GlobalSearchBar.tsx          # ⌘K scoped Drive search + Recent & Suggested Searches
        ├── SettingsModal.tsx            # Theme, Hardware Acceleration, Cache & Config Backup/Restore
        ├── KeyboardShortcutsModal.tsx   # Interactive reference + searchable Cheat Sheet & section tooltips
        ├── ConfirmationModal.tsx        # Mandatory guardrail with summaryLine, warningNote & itemMeta
        ├── BatchRenameModal.tsx         # Dry-run diff modal for multi-file Drive renames
        ├── ShareModal.tsx               # Google Drive permission editor & link sharing modal
        ├── SmartOrganizeModal.tsx       # Batch subfolder organizer with dry-run plan preview
        ├── FolderPickerModal.tsx        # Online + offline cached destination folder picker
        ├── FolderTagModal.tsx           # Color label manager & multi-item tag assignment modal
        ├── MediaPreviewModal.tsx        # Authenticated blob previewer for video/image/audio
        ├── TimelineZoomSlider.tsx       # Precision timeline zoom control
        ├── VideoRenderProgressBar.tsx   # Stage badge, progress bar & ETA indicator
        ├── DriveThumbnail.tsx           # Authenticated resilient media thumbnail renderer
        ├── ErrorBoundary.tsx            # Section-scoped React error boundary with resetKey recovery
        ├── GoogleSignInButton.tsx       # Branded Google OAuth trigger
        ├── PWAInstallButton.tsx         # Chromium PWA install prompt CTA
        └── ToastContainer.tsx           # Accessible stacked toasts with interactive CTA buttons
```

---

## 3. Core Architectural Patterns

### 3.1 Multi-Account Memory-Only OAuth (`src/lib/auth.ts`)
- **Primary Account:** Signed in via `signInWithPopup(auth, provider)` with `https://www.googleapis.com/auth/drive` and `prompt: 'select_account'`.
- **Secondary / Additional Accounts (`connectAdditionalGoogleAccount`):**
  1. Instantiates a dedicated secondary Firebase App named `'drivecut-secondary-account-auth'` and sets `inMemoryPersistence`.
  2. Triggers `signInWithPopup` with `prompt: 'select_account'`, allowing the user to link any number of extra Google accounts (`different account/s+`).
  3. Extracts `GoogleAuthProvider.credentialFromResult(result).accessToken` and registers the `{ account, accessToken }` entry in the module-scoped in-memory `connectedAccountsMap`.
  4. Immediately calls `secondaryAuth.signOut()` so Firebase Auth's persisted primary session is never overwritten.
- **Security Guarantee:** Zero access tokens are written to `localStorage`, `sessionStorage`, cookies, or IndexedDB. Calling `disconnectAdditionalAccount(id)` deletes that token from memory; `logout()` clears the entire `connectedAccountsMap`.
- **E2E Test Isolation:** Gated strictly behind `import.meta.env.VITE_E2E_TEST === 'true'`, reading `window.__DRIVECUT_E2E_AUTH__` (primary) and `window.__DRIVECUT_E2E_EXTRA_ACCOUNTS__` (queue of secondary accounts).

### 3.2 Google Drive-to-Google Drive Transfer Engine (`src/lib/driveTransfer.ts`)
- **Transport Classification (`classifyTransferTransport`):**
  - `same-account` + `copy` → `'same-account-server-copy'` (zero bandwidth, server-side `POST /files/{id}/copy` + recursive folder mirroring).
  - `same-account` + `move` + 1 destination → `'same-account-move'` (instant `PATCH ?addParents=...&removeParents=...`).
  - `same-account` + `move` + `>1` destinations → `'same-account-server-copy'` per target, followed by verify-before-trash once all targets succeed.
  - `different-account` + `copy` / `move` → `'cross-account-stream'` / `'cross-account-move'`.
- **Cross-Account Binary & Google Workspace Pipeline:**
  - Regular files download via `GET /drive/v3/files/{id}?alt=media` using the Source Bearer token.
  - Native Google Docs, Sheets, Slides, Drawings, and Apps Scripts automatically resolve portable export MIME types (`resolveGoogleWorkspaceExportSpec` → `.docx`, `.xlsx`, `.pptx`, `.png`, `.json`) and download via `/export?mimeType=...`.
  - Streams blobs into each destination account via Google Drive's chunked resumable upload protocol (`1 MB` chunks) authenticated with that destination account's isolated Bearer token.
- **Verify-Before-Trash & Conflict Handling:**
  - `skip-existing` caches destination folder filenames case-insensitively per `(accountId, folderId)` and skips collisions without re-uploading.
  - On `operation === 'move'` across accounts or multiple destinations, `trashSourceFile` executes **only if** every configured destination completed with zero failures and no abort signal.
- **Testable Adapter Injection:** Accepts optional `adapters` overrides (`listChildren`, `createFolder`, `copySameAccount`, `moveSameAccount`, `transferCrossAccount`, `trashSourceFile`) for fast, deterministic unit tests.

### 3.3 Recharts Storage Usage Breakdown (`src/lib/storageBreakdown.ts` & `StorageQuotaMonitor.tsx`)
- Classifies owned non-trashed files into 5 distinct categories: **Video** (`#2563EB`), **Audio** (`#0D9488`), **Images** (`#059669`), **Documents** (`#D97706`), and **Other** (`#64748B`).
- `buildStoragePieChartData(breakdown)` filters positive-byte segments and sorts them descending so the largest storage consumer occupies the primary slice and default donut center readout.
- `StorageQuotaMonitor.tsx` renders `<ResponsiveContainer width="100%" height={140}>` + `<PieChart>` + `<Pie innerRadius={38} outerRadius={58} isAnimationActive={false}>` with a custom dark/light `<StoragePieTooltip>` and bidirectional hover synchronization between donut slices and legend rows.

### 3.4 Dual IndexedDB Architecture
1. **Drive Metadata Cache (`drivecut_metadata_cache_v1` in `src/lib/driveCache.ts`):**
   - Stores: `folderListings`, `sharedDrives`, `folderIndex`, `tagSnapshots` (scoped by `userKey`).
   - `syncDriveHierarchy` crawls My Drive, Shared with me, Starred, and discovered Shared Drives (`corpora=drive` + `driveId`) with live progress callbacks, writing atomically in a single `readwrite` transaction.
   - Automatic in-memory fallback when `indexedDB` is unavailable (Node unit tests / restricted iframes).
2. **Video Studio Project Auto-Save (`drivecut_studio_autosave_v1` in `src/lib/studioAutosave.ts`):**
   - Store: `drafts` keyed by `userKey`.
   - Persists `StudioAutosaveSnapshot` (timeline clips, filter parameters, trim points, aspect ratio, background audio track/volume, render preset, saved timestamp) on debounced edits (`1.5s`) and periodic interval (`30s`), restoring drafts seamlessly on reload.

### 3.5 WebGL/WebGPU Shaders, Hardware Acceleration & WebCodecs (`webglFilters.ts`, `hardwareAcceleration.ts`, `mp4Export.ts`)
- **Color Filter Pipeline:** Compiles a single-pass GLSL fragment shader performing Rec.709 grayscale, sepia matrix, saturation, contrast, and brightness grading directly on the GPU canvas. Automatically falls back to deterministic Canvas 2D software pixel processing when `hardwareAccelerationEnabled === false` or when WebGL context creation fails.
- **MP4 WebCodecs Export:** Probes `VideoEncoder.isConfigSupported` across AVC profiles (`avc1.42001f`, `avc1.4d002a`, `avc1.640028`) with `hardwareAcceleration: enabled ? 'prefer-hardware' : 'prefer-software'`, renders audio offline via `OfflineAudioContext` into `mp4a.40.2` AAC frames, and muxes ISO BMFF `.mp4` blobs in memory using `mp4-muxer`.

### 3.6 Bandwidth-Throttled Resumable Uploads (`src/lib/driveApi.ts` & `uploadRecovery.ts`)
- Dynamically selects 256 KB-aligned chunk sizes (`256 KB`, `512 KB`, `1 MB`, `2 MB`) before every chunk based on `speedLimitBpsRef.current`.
- Enforces token-bucket pacing using interruptible `100 ms` sleep slices on `308 Resume Incomplete` responses so mid-transfer slider changes, pauses, and cancellations react immediately.
- Persists resumable session `Location` URIs and file fingerprints in `uploadRecovery.ts` to probe (`Content-Range: bytes */<size>`) and resume across refreshes.

### 3.7 Portable Windows `.exe`, Release ZIP Bundles & CI Pipeline (`electron/`, `server.ts`, `.github/workflows/build-windows.yml`)
- `electron/main.ts` redirects Electron's `userData` directory to `./data` beside the executable for zero-install portability, validates IPC sender frame origins (`isAllowedInAppNavigation`), blocks `<webview>` attachment, and spins up an ephemeral `127.0.0.1` loopback HTTP server for Google OAuth callbacks.
- `package.json` configures `electron-builder` (`target: "portable"` for `x64`), automated via `.github/workflows/build-windows.yml` (documented in detail in `docs/BUILD_PIPELINE.md`).
- `server.ts` serves confined, rate-limited downloads from `release-electron/` via `/api/downloads/windows-portable`, `/api/downloads/complete-bundle`, and `/api/downloads/docs-source-zip` (with status check `/api/downloads/windows-portable/status`), consumed directly in `LaunchPlansRoiModal.tsx`.

### 3.8 Multi-Track Magnetic Snapping & Background Batch 1080p Transcoder
- **Multi-Track Snapping Engine (`src/lib/timelineHistory.ts`, `TimelineSnapControls.tsx`, `TimelineAlignmentGuides.tsx`):**
  - Synchronizes **Ruler + `T1` Timed Overlays + `V1` Video/Image Storyboard + `A1` Audio Waveform** inside `data-testid="timeline-zoom-track"` on a shared `0–100%` horizontal time axis.
  - `collectMultiTrackSnapTargets` aggregates Playhead, `V1` clip cuts/durations, `T1` overlay cue In/Out edges (`resolveClipOverlayRange`), `A1` waveform peaks & silence edges, custom ruler markers, and major grid ticks according to persisted `TimelineSnapSettings` (`loadTimelineSnapSettings` / `saveTimelineSnapSettings`).
  - `findMultiTrackEdgeSnapMatch` and `findMultiTrackBlockMoveSnapMatch` compute priority-weighted magnetic snaps and emit up to 2 simultaneous color-coded `TimelineAlignmentGuide` lasers when moving a `T1` cue whose start and end both align.
  - Both live canvas preview (`VideoStudioView.tsx`) and offscreen export (`src/lib/renderQueue.ts`) honor `overlayStartOffsetSec` and `overlayDurationSec`.
- **Background Batch 1080p Transcoder (`src/lib/batchTranscoder.ts`, `BatchTranscoderModal.tsx`, `renderQueue.ts`):**
  - Inspects Drive media dimensions (`4K → 1080p`, `Already 1080p`, `Upscale`), queues background offscreen MP4/WebM transcodes with automatic full-length duration detection, supports in-modal Google Drive destination selection, batch ZIP download, and formula-safe CSV manifest exports.

---

## 4. Verification & Test Suites (Updated December 15, 2026 — 180 Modules · 95,400+ LoC)

```bash
# 1. Strict TypeScript check (zero errors)
npm run lint

# 2. All 317 Node unit tests across 22 test suites
npm test

# 3. Playwright end-to-end specs (boots Vite on :4173 with VITE_E2E_TEST=true)
npm run test:e2e

# 4. Production bundle + Workbox PWA service worker
npm run build

# 5. Build Windows Portable .exe (release-electron/DriveCut-Studio-Portable.exe)
npm run electron:build:win
```

### Key Automated Coverage
- **Unit Suites (334 tests across 29 suites):** Pro Video Editing engine (`proVideoEngine.test.ts` — V2 PiP & YCbCr chroma-key, keyframe easing curves, A1/A2/A3 auto-ducking mixer, 540p 4K proxies), Workflow & Publishing (`workflowPublishing.test.ts` — recurring multi-account Drive sync scheduler, YouTube Data API v3 resumable draft & SRT caption publisher), Native Electron FFmpeg sidecar security (`ffmpegSidecar.test.ts` — allowlisted presets, path/flag injection blocking, `shell: false`), multi-track magnetic snapping & dual alignment guides (`timelineSnapping.test.ts`), timeline command history/zoom/waveforms/stereo VU, batch 1080p transcoder & CSV manifest export, WebCodecs MP4 & Stream Copy export, WebGL filters, Drive-to-Drive multi-account transfer & HTTP Range streaming, resumable throttled uploads & recovery, config backup sanitization, Express AI/Review/WebSocket security & rate limiting, Electron IPC/loopback OAuth hardening, folder tags, duplicate finder, and storage breakdown.
- **Playwright E2E Suite (`src/tests/navigation.test.ts` — 29 Specs):** Full workspace navigation, resumable uploads, Recharts storage pie chart, multi-account Drive transfers, batch rename/tag/delete, offline IndexedDB sync & replay, Trash/duplicates, Video Studio WebGL filters/auto-save/snapping/export, and Light/Dark theme persistence.


---

## v2.3 Engineering Reference & Test Coverage

- **AI Auto-B-Roll & Magic Cut**: `src/lib/magicCutEngine.ts` + `POST /api/gemini/auto-broll` (`server.ts`, using `@google/genai` `ai.interactions.create` with `model: 'gemini-helium'`, `store: false`, JSON schema output, strict candidate `fileId` allowlisting, Firebase Auth guard, and `DurableRateLimiter`).
- **Live Collaboration Protocol (`/ws/collab`)**: `src/server/collabSocketServer.ts` & `src/lib/collabClient.ts` support `cursor:move` (`cursorXPct`, `selectedClipId`), `playback:sync` -> `playback:synced`, idempotent `timeline:patch` (`opId` deduplication), and `approval:set` -> `approval:updated`.
- **3D LUT Engine & Brand Kit Drive Sync**: `src/lib/lutEngine.ts` parses standard `.cube` files (size `2–65`, capped at 2 MB), executes 8-corner trilinear interpolation (`sampleLut3dTrilinear`, `applyLutToCanvas`), and integrates with `syncTeamBrandKitToDrive` / `pullTeamBrandKitFromDrive` in `src/lib/brandKit.ts`.
- **Direct Multi-Platform Draft Publishing**: `publishToPlatformDraft` in `src/lib/publishHub.ts` connects directly to TikTok Content Posting API v2, LinkedIn Videos REST API, Instagram Graph API v20 Reels, and Frame.io v2 Assets API using memory-only session Bearer tokens.
- **GPU FFmpeg Sidecar**: `electron/ffmpegSidecar.ts` adds `nvenc-h264`, `nvenc-hevc-4k`, `qsv-h264`, `videotoolbox-hevc`, `videotoolbox-prores` and `detectAvailableGpuEncoders` (`shell: false`).
- **Verification**: `npm test` executes **347 / 347** passing unit tests across 29 suites; `npm run test:visual` runs **4 / 4** Desktop (`1280×800`) & Mobile (`390×844`) Playwright visual regression and zero-overflow checks.
