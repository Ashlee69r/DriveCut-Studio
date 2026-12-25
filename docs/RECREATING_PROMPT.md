# Master Creation Prompt — DriveCut Studio (v2.4.0)

Use the self-contained prompt below to recreate **DriveCut Studio v2.4.0** (including every current web, PWA, multi-account Google Drive transfer, Recharts storage analytics, GPU Video Studio, AI Audio Mastering, Thumbnail Studio, Motion/Speed/Multi-Cam, Firestore/Stripe/Ed25519 Licensing, and portable Windows `.exe` capability) from scratch in any modern AI coding studio or engineering team brief.

---

```text
Build "DriveCut Studio", a production-grade browser & portable desktop productivity workspace for Google Drive management, multi-account Drive-to-Drive transfers, bandwidth-throttled resumable uploads, visual storage analytics, and browser-native GPU-accelerated video editing.

=====================================================================
1. TECH STACK & VISUAL DESIGN SYSTEM
=====================================================================
- React 19 + TypeScript (strict mode) + Vite + Tailwind CSS v4 + Lucide React icons + Recharts (for storage pie chart) + mp4-muxer (for WebCodecs H.264/AAC MP4 export) + Firebase Authentication (Google OAuth) + vite-plugin-pwa + Electron (portable Windows .exe).
- Design Constitution:
  * Precision Light-First SaaS Workspace with full Light / Dark / System theme support (`bg-[#F8FAFC]` / `dark:bg-slate-950`, pure white/slate-900 cards with crisp `1px` hairline borders, single-elevation flat layout, Cobalt primary `#2563EB`, zero decorative pill clutter).
  * Tabular monospace numbers (`font-mono tabular-nums`) for byte sizes, percentages, speeds, ETAs, durations, and timestamps.
  * Strict 3-zone top header (max 64px height): [Brand + 5 Main Nav Tabs] | [Centered Global Search Bar ⌘K] | [Install App + Settings + Upload button]. Never wrap navigation labels (`whitespace-nowrap shrink-0`).
  * 248px collapsible left sidebar with sections: Google Drive (My Drive, Shared with me, Shared Drives, Starred, Drive Transfer, Trash & Duplicates, Activity Log), Folder Labels (color-coded bookmarks + Manage), Production (Media Bank + Video Studio), quick Upload Cap selector card, Drive Storage Monitor (with Recharts donut pie chart), and Account Footer (avatar, Keyboard Shortcuts `?`, Sign Out).
  * Wrap every primary workspace view in a section-scoped React ErrorBoundary with automatic reset on navigation and a "Return to My Drive" recovery button.

=====================================================================
2. AUTHENTICATION, MULTI-ACCOUNT ISOLATION & SAFETY GUARDRAILS
=====================================================================
- Primary Google Sign-In via Firebase Auth (`signInWithPopup`, scope `https://www.googleapis.com/auth/drive`, `prompt: 'select_account'`).
- Multi-Account Token Pool (`account/s+`): Allow linking 1 or multiple additional Google accounts on demand via an isolated secondary Firebase App instance configured with `inMemoryPersistence` (signing out the secondary auth immediately after capturing the OAuth access token so the primary session is never overwritten).
- Security Rule: Keep ALL Google OAuth access tokens strictly in JavaScript memory (never in `localStorage`, `sessionStorage`, IndexedDB, or cookies). On HTTP 401 or Sign Out, clear all tokens and revoke all cached `URL.createObjectURL` media URLs.
- Mandatory Confirmation Modal (`ConfirmationModal`): Route EVERY mutating or destructive Drive API operation (Batch Delete, Permanent Delete, Move, Batch Rename, Shortcut creation, Sort & Organize, Drive-to-Drive Transfer, Rendered Video Upload, Clear Activity Log) through an explicit confirmation dialog displaying item counts, folder/file breakdown, nested-folder/move warnings, and affected item names.

=====================================================================
3. CORE WORKSPACE MODULES & REQUIRED FEATURES
=====================================================================

A. Google Drive Explorer (`DriveBrowser`)
- Sections: My Drive, Shared with me (with All / Shared Folders / Shared Media sub-filters), Shared Drives, and Starred.
- Table & Grid views, breadcrumb navigation, category filters (All, Folders, Video, Image, Audio, Documents), Folder Label filter, instant search, sortable columns (Name, Modified, Size, Owner) with "Folders First" toggle, and viewport-clamped hover metadata preview tooltips.
- Toolbar Batch Delete: Persistent toolbar `Batch Delete` button (disabled until items are selected, showing live count `(N)`), plus batch bar actions for Move to Folder, Add Shortcut to Drive (zero quota), Share & Permissions modal (`reader`/`commenter`/`writer` + Anyone-with-link toggle), Assign Folder Labels, Batch Rename (Prefix/Suffix, Search & Replace, Sequential Numbering `{n}`/`{name}` with extension preservation and dry-run diff), Transfer (N) shortcut to Drive Transfer, and Sort & Organize dry-run subfolder planner (`By File Type`, `Media Bank & Docs`, `By Year-Month`).
- Batch Drag-and-Drop Folder Upload: Dropping local files or nested directories onto the file list or directly onto any folder row/card recursively creates missing Drive subfolders and queues all files into the throttled Upload Manager.

B. Google Drive ↔ Google Drive Transfer (`DriveTransferView`)
- Supports transferring files and recursive folders within the SAME Google account AND across 1 or MULTIPLE linked Google Drive accounts (`account/s+`) simultaneously.
- Connected Accounts strip showing primary + linked accounts with "Connect Google Account" and disconnect buttons.
- Two-column workbench:
  1. Left pane: Source Account selector, breadcrumb folder browser, search filter, multi-select checkboxes, Select All.
  2. Right pane: One or more Destination cards (`Add Destination`), each selecting Target Account (Same Account or Different Account), Target Folder dropdown + inline `+ New` folder creation, and live transport mode indicator:
     - Same Account Copy → `Server-side Copy` (`POST /drive/v3/files/{id}/copy` + recursive folder cloning)
     - Same Account Move (1 target) → `Instant Move` (`PATCH addParents/removeParents`)
     - Different Account(s) Copy/Move → `Cross-account Stream` / `Cross-account Move` (download `?alt=media` or auto-export Google Docs→`.docx`, Sheets→`.xlsx`, Slides→`.pptx`, Drawing→`.png` via `/export` using Source Bearer token, then 1 MB chunked resumable upload using Destination Bearer token).
- Copy vs. Move mode + Existing Filename Policy (`Keep Both` / `Skip Existing Names`).
- Verify-Before-Trash Safety: In cross-account or multi-destination Move mode, only trash the source item after EVERY target destination succeeds. Partial failures leave the source untouched.
- Live progress bar with AbortController Cancel button, itemized Transfer Summary (`completed · skipped · failed`), and Activity Log entries (`action: 'transfer'`).

C. Visual Storage Quota Monitor (`StorageQuotaMonitor` + Recharts)
- Sidebar card showing Drive storage bar (amber at ≥80%, red at ≥95%), Drive vs. Trash byte usage, manual refresh button, and an interactive Recharts Donut `<PieChart>` inside `<ResponsiveContainer>` classifying owned files into 5 categories:
  * Video (`#2563EB`), Audio (`#0891B2`), Images (`#059669`), Documents (`#D97706`), Other (`#64748B`).
- Custom dark/light hover tooltip (exact bytes, file count, percentage), center readout showing top consumer (dynamically updating on slice or legend hover), and hover-synced category legend.

D. Throttled Resumable Upload Manager (`UploadManagerPanel`)
- Slide-over drawer (`U`) implementing Google Drive v3 resumable uploads with 256 KB-aligned dynamic chunk sizing (`256 KB`–`2 MB`), live mid-transfer bandwidth pacing via mutable refs (presets: Conservative `128 KB/s`, Balanced `2 MB/s`, High-Speed `10 MB/s`, Unlimited; custom input `≥ 32 KB/s`; slider), Pause/Resume/Cancel, live throughput & ETA, and cross-refresh session recovery (`308` byte-offset probe).

E. Offline Cache, Cloud Sync, Global Search, Trash & Duplicates, Activity Log & Settings
- IndexedDB Metadata Cache (`drivecut_metadata_cache_v1`): Caches My Drive, Shared with me, Shared Drives, flattened folder index, and label snapshots; includes transparent in-memory fallback. Supports offline browsing, queuing Star/Rename edits offline, and automatic reconnection sync (logging `Offline Sync` entries).
- Cross-Device Cloud Sync: Merges & persists Folder Labels and Media Bank into `.drivecut-studio-sync.json` in Google Drive.
- Global Search (`⌘K`): Scoped search (`All Drive`, `My Drive`, `Shared`) with 10-item Recent Searches (`localStorage`) and Suggested Searches from the IndexedDB folder/file cache.
- Trash & Duplicate Finder (`TrashView`): Restore or permanently delete trashed items, plus MD5 checksum & normalized name+size+MIME duplicate scanner across My Drive and Trash with "Select Duplicates (Keep 1st)".
- Activity Log (`ActivityLogView`): Tracks up to 250 Drive actions (`upload`, `transfer`, `rename`, `delete`, `move`, `create-folder`, `shortcut`, `star`, `share`, `offline-sync`) with filter tabs (All, Uploads, Transfers, Renames, Deletions, Offline Sync, Moves & Folders), search, status filter, and formula-injection-safe RFC 4180 CSV export.
- Settings Modal (`Alt+,`): Light/Dark/System theme selector, Hardware Acceleration toggle (persisted per user), and JSON Configuration Backup & Restore (Merge or Replace mode).

F. Curated Media Bank & GPU-Accelerated Video Studio (`MediaBankView` & `VideoStudioView`)
- Media Bank (`Alt+3`): Active Bin + All Drive Media discovery, type/search/sort filters, authenticated MediaPreviewModal, duplicate, batch rename, and Send to Video Studio.
- Video Studio (`Alt+4`):
  * Storyboard timeline with drag-and-drop clip reordering, trim handles, clip duration/speed/opacity, Ken Burns motion presets, transitions (`Hard Cut`, `Crossfade`, `Fade from Black`), text overlays (Top, Center, Lower Third), horizontal zoom slider (`+`/`-`), magnetic snapping (`S`) to clip cuts/playhead/audio markers, audio waveform peak & silence visualizer, live L/R stereo dBFS VU meter with peak hold, and Command-Pattern Undo/Redo (`⌘/Ctrl+Z`).
  * GPU Acceleration Pipeline: Real-time WebGL2/WebGL/WebGPU color grading & LUT shaders (`Exposure`, `Contrast`, `Saturation`, `Temperature`, `Vignette`, LUT presets) controlled by the Settings "Hardware Acceleration" toggle, with automatic Canvas 2D software fallback.
  * IndexedDB Auto-Save (`drivecut_studio_projects_v1`): Debounced (`650 ms`) and periodic (`15 s`) background persistence of the full timeline state so page refreshes restore work automatically; clearing the timeline deletes the draft.
  * Export Engine: `.mp4` (WebCodecs H.264 AVC + AAC muxed via `mp4-muxer` honoring Hardware Acceleration preference and even YUV420p dimensions) and `.webm` (`MediaRecorder`), built-in presets (`1080p High`, `720p Web`, `480p Mobile`) + custom user-saved Render Profiles, live progress + ETA bar, and 1-click download or Drive upload.

G. Desktop Packaging & Automated Verification
- Configure Workbox PWA (`vite-plugin-pwa`) + Electron (`electron/main.ts` with portable `./data/` userData directory, local `127.0.0.1` loopback HTTP server for OAuth, optional `bin/ffmpeg` GPU sidecar with NVENC/QuickSync/VideoToolbox presets, HTTPS allowlisted auto-updater & crash diagnostics + `electron-builder` portable `.exe` / macOS `.dmg` / Linux `AppImage` config).
- v2.4.0 Pro Suite & Launch Modules:
  * AI Audio Mastering (`src/lib/audioMastering.ts` — voice isolation, denoise, `-14/-16/-23 LUFS`, true-peak limiter) + AI Thumbnail Studio (`src/lib/thumbnailStudio.ts` + `POST /api/gemini/thumbnail-hooks` — Laplacian frame scoring, 4 Brand Kit 1280×720 layouts).
  * Motion Graphics (5 Brand Kit canvas templates), Speed Ramps (`0.25x–4.0x` + freeze holds), and Multi-Cam audio cross-correlation sync & Track V1 flattener (`src/lib/motionSpeedMulticam.ts`).
  * AI Auto-B-Roll & Magic Cut (`POST /api/gemini/auto-broll`), Live WebSocket Collaboration (`/ws/collab`), `.cube` 3D LUTs & Team Brand Kits, Direct Multi-Platform Publishing (YouTube, TikTok, Reels, LinkedIn, Frame.io), and Scheduled Recurring Multi-Account Drive Sync.
  * Pluggable Firestore REST persistence adapter (`cloudPersistenceAdapter.ts`), Stripe Checkout & HMAC-SHA256 webhook engine + offline-verifiable Ed25519 desktop license keys (`billingEngine.ts`), and In-App Download Center (`/api/downloads/docs-index`, `/api/downloads/doc/:docId`).
- Write comprehensive Node unit tests (`tsx --test`, 364 tests across 37 suites), Playwright visual regression tests (`1280×800` & `390×844`), and Playwright E2E tests verifying every critical workflow end-to-end.
```
