# Product Requirements Document (PRD) — DriveCut Studio

**Version:** 2.3  
**Product Name:** DriveCut Studio  
**Application Domain:** Multi-Account Google Drive Workspace, Scheduled Recurring Sync, Bandwidth-Throttled Resumable Ingestion, Media Asset Curation, AI Auto-B-Roll & Magic Cut, Live Multi-User Timeline Collaboration, Team Brand Kits & `.cube` 3D LUTs, Direct Multi-Platform Publishing, GPU-Accelerated FFmpeg Desktop Sidecar & Cross-Platform Distribution

---

## 1. Executive Summary & Vision

Creators, editors, agencies, and production teams routinely juggle terabytes of footage, audio stems, and deliverables across multiple Google Drive accounts (**My Drive**, **Shared with me**, **Shared Drives**, and client/archive Google accounts). Standard browser uploads saturate local network links, migrating folders between Google accounts normally forces slow manual download/re-upload cycles or paid cloud-proxy SaaS tools, and assembling quick review cuts typically requires pulling gigabytes into heavy desktop NLEs.

**DriveCut Studio** consolidates these workflows into a fast, zero-server-egress, client-side workspace deployable as a **Progressive Web App (PWA)** or **Portable Windows `.exe`**:
1. **Organize & Govern Google Drive without Duplication:** Browse My Drive, Shared with me, Shared Drives, Starred, and Trash; create Drive shortcuts; assign color-coded labels to folders & files; run batch rename/tag/delete operations; inspect storage usage via an interactive **Recharts** category pie chart; and browse offline via IndexedDB.
2. **Transfer Google Drive to Google Drive (Same Account & Multi-Account Fan-Out):** Copy or move files and nested folders within the same Google account (instant server-side copy/move) or across **one or multiple simultaneously linked Google Drive accounts** using strictly in-memory OAuth tokens and verify-before-trash protection.
3. **Upload Reliably with Live Bandwidth Throttling:** Drag and drop multi-file batches or entire nested local folder trees directly onto Drive folders using Google Drive's resumable chunked protocol with live mid-transfer speed caps, pause/resume, and cross-refresh session recovery.
4. **Curate & Cut Videos Natively in the Browser:** Collect media into a persistent **Media Bank** with quick actions, assemble multi-clip timelines with **WebGL/WebGPU color grading filters**, audio waveforms, stereo VU metering, magnetic snapping, **IndexedDB timeline auto-save**, and export `.mp4` (H.264/AAC via WebCodecs) or `.webm` with configurable **Hardware Acceleration** and custom Render Profiles.

---

## 2. Target Personas & Primary Jobs-to-be-Done

| Persona | Primary Needs | Key Workspace Features Used |
| --- | --- | --- |
| **Video Editor / Producer** | Pull client clips from Shared Folders, apply color filters, cut social/review edits, protect work against refreshes, export `.mp4`/`.webm` right back to Drive | Media Bank, Video Studio, WebGL Filters, Hardware Acceleration, IndexedDB Auto-Save, Render Profiles, Upload Manager |
| **Multi-Account Agency / Migrator** | Copy or move deliverables from personal/studio Drive to multiple client or archive Google accounts simultaneously without third-party cloud proxies | Drive Transfer (Same Account + Multi-Account Fan-Out), Recursive Folder Mirroring, Conflict Policies, Activity Log |
| **Remote Uploader (Constrained Network)** | Upload large raw camera folders in the background without starving calls or losing progress on refresh | Batch Drag-and-Drop Folder Upload, Bandwidth Presets (`128 KB/s`, `2 MB/s`, `10 MB/s`, `Unlimited`), Resumable Recovery |
| **Operations / Asset Coordinator** | Audit quota consumption visually, clean up duplicates, standardize filenames, batch-tag/delete, and share Drive assets | Recharts Storage Pie Chart, Duplicate Finder, Batch Rename, Batch Tag, Batch Delete, Share Modal, Activity Log CSV |

---

## 3. Functional Requirements

### FR-1: Authentication, Multi-Account OAuth & Token Security
- **FR-1.1:** Authenticate the primary workspace user client-side via Firebase Authentication (`GoogleAuthProvider`, `prompt: 'select_account'`) requesting `https://www.googleapis.com/auth/drive`.
- **FR-1.2 (Multi-Account Linking):** Allow connecting one or more additional Google Drive accounts (`connectAdditionalGoogleAccount`) via an isolated secondary Firebase App configured with `inMemoryPersistence` so linking extra accounts never replaces or disrupts the primary workspace session.
- **FR-1.3 (Memory-Only Token Storage):** Store all primary and linked OAuth access tokens strictly in process memory (`src/lib/auth.ts`); never persist access tokens to `localStorage`, `sessionStorage`, cookies, or IndexedDB. Signing out clears all primary and secondary tokens immediately.
- **FR-1.4:** Detect HTTP `401 Unauthorized` responses across all Drive API requests (`DriveAuthError`), clear expired tokens, and prompt re-authentication without losing local labels, render profiles, or activity history.
- **FR-1.5 (Mandatory Mutation Guardrail):** Require explicit user review via `ConfirmationModal` (showing item counts, folder/file breakdown, and destructive warnings) before mutating or destructive Drive actions (Trash, Delete Forever, Batch Rename, Smart Organize, Drive-to-Drive Transfers, Clear Activity Log, Export Upload).

### FR-2: Google Drive Explorer, Batch Drag-and-Drop & Hover Inspection
- **FR-2.1:** Browse **My Drive**, **Shared with me** (`All Shared`, `Shared Folders`, `Shared Media` sub-filters), **Shared Drives**, and **Starred** in `DriveBrowser` with breadcrumb navigation, Table/Grid views, search filter, category filters (`All`, `Folders`, `Video`, `Image`, `Audio`, `Documents`), label filter, and sortable columns (`name`, `modifiedTime`, `size`, `owner`) with Folders-First toggle.
- **FR-2.2 (Hover Preview Tooltips):** Hovering file icons/thumbnails in Table or Grid views displays a rich floating preview tooltip (`filePreviewTooltip.ts`) showing high-resolution preview imagery, pixel dimensions, aspect ratio, and video/audio duration without forcing modal open.
- **FR-2.3 (Batch Drag-and-Drop Uploads):** Dragging multiple local files or nested local folders (`webkitGetAsEntry` directory traversal via `batchUploadDrop.ts`) onto the browser surface or directly onto a specific folder row automatically creates the nested Drive folder hierarchy (`ensureDriveFolderHierarchy`) and queues all discovered files into the Upload Manager.
- **FR-2.4 (Sharing, Shortcuts & Smart Organize):** Manage Google Drive permissions (`ShareModal`, `permissions.ts`), create zero-duplication Google Drive shortcuts (`FolderPickerModal`), and batch-sort folders via `SmartOrganizeModal` (by File Type, Media Bank vs. Project Files, or `YYYY-MM` Date) with dry-run preview.

### FR-3: Custom-Speed Resumable Upload Manager & Recovery
- **FR-3.1:** Implement Google Drive v3 resumable chunked uploads (`POST /upload/drive/v3/files?uploadType=resumable` + 256 KB-aligned `PUT` chunks with `Content-Range` and `308 Resume Incomplete` handling).
- **FR-3.2:** Provide 4 bandwidth presets (**Conservative** `128 KB/s`, **Balanced** `2 MB/s`, **High-Speed** `10 MB/s`, **Unlimited**), custom numeric `KB/s`/`MB/s` input (`>= 32 KB/s`), and a live slider that adjusts throttling mid-transfer via mutable refs.
- **FR-3.3:** Support per-task Pause, Resume, Cancel, Clear Finished, measured throughput, progress percentage, and ETA telemetry.
- **FR-3.4 (Cross-Refresh Recovery):** Persist active resumable session `Location` URIs and file fingerprints (`src/lib/uploadRecovery.ts`) per user so interrupted transfers probe Google Drive (`Content-Range: bytes */<size>`) and resume from the last acknowledged byte.

### FR-4: Google Drive-to-Google Drive Transfer (Same Account & Multi-Account Fan-Out)
- **FR-4.1:** Provide a dedicated **Drive Transfer** workspace section (`DriveTransferView`) plus a 1-click **Transfer (`N`)** shortcut from `DriveBrowser`'s batch action bar.
- **FR-4.2 (Connected Accounts Management):** Display all connected Google accounts (Primary + Linked), support adding unlimited additional accounts (`Connect Google Account`), and allow disconnecting secondary accounts cleanly.
- **FR-4.3 (Same-Account Fast Path):** When source and destination share the same account:
  - Single-destination `Move` uses instant server-side `PATCH` (`addParents` / `removeParents`).
  - `Copy` (or multi-destination `Move`) uses server-side `POST /files/{id}/copy` with recursive folder creation and child mirroring.
- **FR-4.4 (Cross-Account & Multi-Destination Fan-Out):** Allow configuring **1 or multiple destination rows (`Add Destination`)** mixing same-account and different-account targets simultaneously. Cross-account transfers download binary files via Source Bearer token (`?alt=media`) OR export native Google Workspace files (Docs → `.docx`, Sheets → `.xlsx`, Slides → `.pptx`, Drawings → `.png`, Apps Script → `.json`) and stream them via chunked resumable upload into each destination account using its isolated Bearer token.
- **FR-4.5 (Safety Guardrails & Conflict Policies):**
  - Support `Keep Both` vs. `Skip Existing Names` (case-insensitive check against destination folder contents).
  - Support mid-transfer cancellation (`AbortController`).
  - **Verify-Before-Trash on Move:** For cross-account or multi-destination `Move`, source items are moved to Trash *only* if every configured destination completes without error; partial failures preserve the source untouched.
  - Record per-item outcomes in the Activity Log under `action: 'transfer'` (**Drive Transfer**).
- **FR-4.6 (Scheduled Recurring Multi-Account Sync Rules):** Allow saving any active source folder + multi-account destination layout as a recurring delta sync rule (`Hourly`, `Every 6 Hours`, `Daily`, `Weekly`) persisted per user (`driveSyncScheduler.ts`) with non-destructive copy-only `skip-existing` enforcement, run history, Pause/Resume, **Run Now**, and an automatic 60-second background due-rule runner while signed in.

### FR-5: Color-Coded Folder & File Labels, Batch Tagging & Cloud Sync
- **FR-5.1:** Provide default labels (`Priority`, `Shared Media`, `Client Assets`, `Archive`) plus full CRUD across 8 curated colors (`FolderTagModal`).
- **FR-5.2:** Support tagging both folders and individual files (`Batch Tag` toolbar button + row/batch actions) persisted per user in `localStorage` and mirrored in IndexedDB `tagSnapshots`.
- **FR-5.3:** Provide sidebar 1-click label filters with live counts, `LabeledFoldersView`, and cross-device synchronization via `.drivecut-studio-sync.json` stored in Google Drive (`cloudSync.ts`).

### FR-6: Global Drive Search (`⌘K`), Recent & Suggested Searches, and Recharts Storage Pie Chart
- **FR-6.1:** Provide a header **Global Search Bar** (`⌘K` / `Ctrl+K`) searching `All Drive`, `My Drive`, or `Shared` scopes with folder jump, media preview, and 1-click Media Bank addition.
- **FR-6.2:** Persist the user's last 10 search queries (`recentSearches.ts`) in `localStorage` with instant re-run, individual deletion, and Clear History controls, alongside IndexedDB-driven **Suggested Searches** (`suggestedSearches.ts`).
- **FR-6.3 (Recharts Storage Usage Pie Chart):** Display a sidebar **Storage Quota Monitor** (`StorageQuotaMonitor.tsx`) showing overall quota percentage (warning at `≥80%`, critical at `≥95%`), Drive vs. Trash byte split, and an interactive **Recharts** `<PieChart>` donut breakdown across **Video**, **Audio**, **Images**, **Documents**, and **Other** (`storageBreakdown.ts`) with hover-synced center readout, custom tooltip, and interactive legend.

### FR-7: Media Bank, Quick Actions, Batch Delete, Batch Rename, Trash & Duplicate Finder
- **FR-7.1 (Media Bank & Quick Actions):** Curate Drive media (`Active Bin`) or scan `All Drive Media`, with 1-click Quick Actions (`mediaQuickActions.ts`) for Preview, Duplicate in Drive, Inline Rename, Share Permissions, Direct Download, and **Open in Video Studio**.
- **FR-7.2 (Batch Delete):** Provide a persistent **Batch Delete (`N`)** toolbar button and batch bar actions (`Delete Selected` / `Delete Forever`) in `DriveBrowser` backed by `batchDelete.ts` (`summarizeBatchDeleteSelection`, `partitionDeletableFiles`, `executeBatchDelete`) and an enhanced `ConfirmationModal` displaying file/folder counts, nested-folder warnings, and item metadata before simultaneous removal.
- **FR-7.3 (Batch Rename):** Support Prefix/Suffix, Search & Replace, and Sequential Numbering (`{n}` / `{name}`) preserving extensions with live before/after diff preview (`BatchRenameModal`).
- **FR-7.4 (Trash & Hash-Aware Duplicate Finder):** Restore or permanently delete trashed items and scan Drive/Trash for duplicates grouped by MD5 content hash (detecting renamed identical copies) or normalized `(name, size, mimeType)` to calculate reclaimable storage (`TrashView`, `duplicateFinder.ts`).

### FR-8: Drive Activity Log & CSV Audit Export
- **FR-8.1:** Record Drive operations (`upload`, `transfer`, `rename`, `delete`, `move`, `create-folder`, `shortcut`, `star`, `share`, `offline-sync`) per user (capped at 250 entries).
- **FR-8.2:** Provide action category filter tabs (`All Actions`, `Uploads`, `Transfers`, `Renames`, `Deletions`, `Offline Sync`, `Moves & Folders`), status filter, text search, UTF-8 BOM CSV export (filtered or all), and confirmation-gated Clear History.

### FR-9: Video Studio — WebGL Filters, Hardware Acceleration, Auto-Save & WebCodecs Export
- **FR-9.1 (Storyboard & Multi-Track Editing):** Assemble timelines from Drive images, videos, and background audio across `16:9`, `9:16`, or `1:1` aspect ratios with per-clip trim, Ken Burns motion presets, transitions (`cut`, `crossfade`, `fade-black`), and title overlays (`center`, `lower-third`, `top`).
- **FR-9.2 (Real-Time WebGL / WebGPU Shader Color Filters):** Apply non-destructive per-clip GPU color grading (`webglFilters.ts`) with presets (`None`, `Grayscale`, `Sepia`, `Vivid`, `Cinematic`, `Cool`), Brightness (`-30%..+30%`), Contrast (`50%..200%`), Saturation (`0%..200%`), **Compare Raw** bypass toggle, and **Apply to All Clips**.
- **FR-9.3 (Hardware Acceleration Toggle):** Provide a user-scoped **Hardware Acceleration** toggle in `SettingsModal` (`hardwareAcceleration.ts`) controlling WebGL/WebGPU preview/render shader acceleration vs. deterministic Canvas 2D software fallback AND WebCodecs `hardwareAcceleration: 'prefer-hardware' | 'prefer-software'` encoding selection.
- **FR-9.4 (IndexedDB Timeline Auto-Save):** Automatically persist active Video Studio timeline clips, composition settings, audio tracks, and filter edits into a dedicated IndexedDB store (`drivecut_studio_autosave_v1` via `studioAutosave.ts`) on debounced edits and periodic intervals, displaying save status (`Saving...` / `Auto-saved`) and offering automatic draft restoration or dismissal after page refreshes.
- **FR-9.5 (Precision Multi-Track Timeline, Magnetic Snapping & Visual Alignment Guides):** Support synchronized **Ruler + `T1` Timed Overlays + `V1` Video/Image Storyboard + `A1` Audio Waveform** lanes sharing an identical horizontal coordinate system; drag-and-drop clip reordering with seam docking; Command-Pattern Undo/Redo (`timelineHistory.ts`); horizontal **Timeline Zoom Slider** (`TimelineZoomSlider.tsx`); **Multi-Track Magnetic Snapping** (`S` toggle + configurable Snap Settings popover with `Tight 8px` / `Standard 14px` / `Strong 24px` sensitivity, per-target toggles for Playhead, Clip Cuts & Durations, Audio Peaks & Silences, Markers & `T1` Cues, and Ruler Grid Ticks, plus `Alt`/`Shift` temporary bypass); **Full-Height Color-Coded Visual Alignment Guides** (`TimelineAlignmentGuides.tsx`) with dual simultaneous guides, floating timecode callouts, and optional always-on vertical cut/marker hairlines; left-edge video in-point and right-edge out-point magnetic trim handles; custom ruler alignment markers (`+ Marker` / double-click ruler); composite **Audio Waveform** visualization; and real-time stereo L/R **dBFS VU Metering**.
- **FR-9.6 (Export, Stream Copy & Render Profiles):** Export client-side `.mp4` (H.264 AVC + AAC via WebCodecs + `mp4-muxer` or lossless Stream Copy when eligible) or `.webm` (`MediaRecorder`) using built-in presets (`1080p High`, `720p Web`, `480p Mobile`) or user-saved **Render Profiles** (`renderProfiles.ts`), driving `VideoRenderProgressBar`, offscreen background Render Queue, and completion toasts with 1-click Download & Upload to Drive.
- **FR-9.7 (Background Batch 1080p Transcoder):** Convert multiple selected Google Drive videos and images in the background (`batchTranscoder.ts`, `BatchTranscoderModal.tsx`) into standardized 1080p (`1920×1080`, `1080×1920`, `1080×1080`) MP4 or WebM files with one-click presets, resolution compatibility badges (`4K → 1080p`, `Already 1080p`, `Upscale`), a **Needs 1080p** quick-select filter, Fit/Fill scaling, automatic source-duration detection, per-file queue status chips, in-modal Drive destination folder selection, batch ZIP downloads, and formula-safe Render Queue CSV manifest exports.
- **FR-9.8 (Pro Video Editing Suite — V2 PiP/Chroma-Key, Keyframe Curves, A1/A2/A3 Mixer & 540p Proxies):** Provide an integrated `ProVideoSuiteModal` backed by `proVideoEngine.ts` delivering: (a) a `V2` Picture-in-Picture & perceptual YCbCr Green/Blue Chroma-Key overlay track composited live in preview and offscreen `renderQueue.ts` exports; (b) `scale`/`opacity`/`volume` keyframe animation curves (`linear`, `ease-in`, `ease-out`, `ease-in-out`) with an interactive SVG curve visualizer and presets; (c) a 3-lane audio mixer (`A1` Voice + `A2` Music + `A3` SFX) with Mute/Solo/Fade-In/Fade-Out and live broadcast auto-ducking of `A2` under active `A1` voice; and (d) automatic 540p WebM editing proxies for 4K/high-res footage cached in IndexedDB (`drivecut_editing_proxies_v1`) while exporting from full-resolution Drive masters.

### FR-10: IndexedDB Offline Metadata Cache & Reconnection Replay
- **FR-10.1:** Cache directory listings, Shared Drives, folder index, and label snapshots in IndexedDB (`drivecut_metadata_cache_v1`) with automatic in-memory fallback.
- **FR-10.2:** Synchronize My Drive, Shared with me, Starred, and discovered Shared Drives (`syncDriveHierarchy`) with live progress telemetry; queue offline Star/Rename edits (`offlineSync.ts`) and replay them automatically upon reconnect with an `Offline Sync` Activity Log entry.

### FR-11: Keyboard Shortcuts, Settings, Themes & Config Backup
- **FR-11.1:** Support **37+** global and context-aware keyboard bindings (`keyboardShortcuts.ts`) covering workspace tabs, Upload drawer (`U`), Global Search (`⌘K`), Media Bank, and Video Studio transport/editing (`Space`/`J`/`K`/`L`, `Z`, `S`, `+/-`), plus an interactive searchable **Cheat Sheet** view with section tooltips inside `KeyboardShortcutsModal` (`?`).
- **FR-11.2:** Provide a centralized `SettingsModal` (`Alt+,`) featuring **Light / Dark / System** theme switching (`theme.ts`), **Hardware Acceleration** toggle, offline cache stats/clear, and JSON **Config Backup & Restore** (`configBackup.ts`) with prototype-pollution and URL allowlist hardening.

### FR-12: PWA, Cross-Platform Desktop (Windows / macOS / Linux), Native FFmpeg Sidecar & Release ZIPs
- **FR-12.1 (PWA):** Installable Progressive Web App via `vite-plugin-pwa` (Workbox precache + Web App Manifest + `PWAInstallButton`).
- **FR-12.2 (Cross-Platform Desktop Packaging, Native FFmpeg Sidecar & CI):** Includes `electron/main.ts`, `electron/preload.ts`, `electron/ffmpegSidecar.ts`, `electron/electron-builder.yml`, and `electron/entitlements.mac.plist` delivering loopback HTTP OAuth, portable `./data/` storage, optional bundled native `bin/ffmpeg` sidecar conversions (`ProRes` / `MKV` / `HEVC` via `shell: false`, allowlisted presets, and native OS file dialogs), companion `src-tauri/` WebView2 scaffold, 3-OS GitHub Actions CI (`.github/workflows/build-windows.yml` shipping Windows Portable `.exe`, signed macOS `.dmg` arm64+x64, and Linux `AppImage` with SHA-256 checksums), `docs/BUILD_PIPELINE.md`, and confined server download endpoints (`/api/downloads/windows-portable`, `/api/downloads/complete-bundle`, `/api/downloads/docs-source-zip`) surfaced in `LaunchPlansRoiModal`.

### FR-13: Server-Side Gemini AI Studio, Direct YouTube Draft Publishing, Pro NLE Interchange & Collaborative Review
- **FR-13.1 (Gemini AI Proxy Routes):** Same-origin, rate-limited, Firebase-token-guarded Express endpoints (`/api/gemini/analyze-media`, `/api/gemini/rough-cut`, `/api/gemini/studio-metadata`, `/api/gemini/transcribe-words`) powering AI Media Bank auto-tagging, AI rough-cut assembly, word-level transcription/captions, YouTube metadata/chapters, and retention audits.
- **FR-13.2 (Direct YouTube Studio Draft Publishing):** Upload rendered MP4/WebM exports directly to YouTube Studio as `Private` or `Unlisted` drafts (`youtubePublish.ts`, `YouTubePublishModal.tsx`) via YouTube Data API v3 resumable uploads + multipart `.srt` caption upload, prefilled with Gemini titles, descriptions, chapter timestamps, and tags using an ephemeral in-memory `youtube.upload` OAuth token.
- **FR-13.3 (Pro NLE Interchange):** Export timelines to industry-standard **CMX 3600 `.edl`**, **Final Cut Pro / DaVinci Resolve `.fcpxml`**, and **Adobe Premiere Pro `.xml`** (`nleInterchange.ts`).
- **FR-13.4 (Client Review Portal & WebSocket Hub):** Share timecoded review links (`reviewStore.ts`, `collabSocketServer.ts`, `PublicReviewPortal.tsx`) with pinned comments, live multi-user presence/updates, approval statuses, and `.MD`/`.CSV` notes exports.

---

## 4. Non-Functional Requirements
- **Zero-PII Token Handling:** All primary, secondary Drive, and YouTube upload Google OAuth access tokens remain strictly in process memory and are revoked on sign-out.
- **Fault Isolation:** Every workspace section inside `<main>` is wrapped in a section-scoped `ErrorBoundary` with automatic recovery on tab/account switch (`resetKey`) and manual recovery actions.
- **Accessibility & Density:** Crisp `1px` borders, `font-mono tabular-nums` for all numeric readouts, single-line non-wrapping controls, full Light and Dark mode contrast parity, and ARIA roles/labels across dialogs, tabs, and toolbars.
- **Verification Standard:** Zero TypeScript compiler errors (`npm run lint`), clean Vite + PWA production bundle (`npm run build`), **334** passing Node unit tests across `29` suites (`npm test`), and Playwright end-to-end coverage (`npm run test:e2e`).

---

## 5. Planned Next-Phase Enhancements (v2.2+)
- See [`docs/ROADMAP_AND_ENHANCEMENTS.md`](./ROADMAP_AND_ENHANCEMENTS.md) for the full launch checklist (Google CASA Tier 2 OAuth verification, Windows code signing, Stripe entitlements, multi-instance store migration) and prioritized v2.2+ roadmap (`V2` PiP/chroma-key track, keyframe animation curves, multi-track audio mixer with auto-ducking, 4K proxy workflows, and macOS/Linux portable builds).


---

## v2.3 Release Additions (December 2026)

1. **AI Auto-B-Roll & Magic Cut (`src/lib/magicCutEngine.ts`, `POST /api/gemini/auto-broll`)**: Non-destructive dead-air silence & filler-word (`um/uh/ah/er/hmm`) ripple cutting plus Gemini Interactions API B-roll cutaway matching from the Google Drive Media Bank directly onto Track V2 (`full-cutaway` or `pip-corner`).
2. **Live Multi-User Timeline Collaboration (`src/server/collabSocketServer.ts`, `src/lib/collabClient.ts`)**: Real WebSocket rooms (`/ws/collab`) upgraded with live remote editor presence cursors along the timeline, synced review playback (`playback:sync` with Follow/Lead toggle), idempotent timeline state patches (`timeline:patch`), and timecoded client approvals (`approval:set`).
3. **Cloud-Synced Team Brand Kits & `.cube` 3D LUT Packs (`src/lib/lutEngine.ts`, `src/lib/brandKit.ts`)**: Trilinear `.cube` 3D LUT parser & 4 built-in cinematic 3D LUT packs applied live in canvas preview and export, team font & intro/outro bumper configuration, and Google Drive JSON push/pull sync (`drivecut-team-brand-kit.json`).
4. **Direct Multi-Platform Publishing (`src/lib/publishHub.ts`, `DirectPublishHubModal.tsx`)**: Added Frame.io review delivery and direct draft API upload connectors for TikTok Content Posting API v2, Instagram Graph Reels, LinkedIn Videos REST API, and Frame.io v2 Assets API (in-memory OAuth Bearer tokens only) plus structured JSON delivery manifests.
5. **Hardware-Accelerated Native FFmpeg GPU Presets (`electron/ffmpegSidecar.ts`)**: Added `ffmpeg -encoders` hardware capability probing (`shell: false`) and strictly allowlisted GPU presets for NVIDIA NVENC H.264 & 4K HEVC, Intel QuickSync H.264, and Apple VideoToolbox HEVC & ProRes 422.
6. **Automated Playwright Visual Regression CI (`playwright.visual.config.ts`, `src/tests/visual-regression.spec.ts`)**: Desktop (`1280×800`) and Mobile (`390×844`) zero-overflow & visual snapshot tests integrated into `.github/workflows/build-windows.yml`.
