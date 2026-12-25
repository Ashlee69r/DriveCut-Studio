# User Guide — DriveCut Studio

Welcome to **DriveCut Studio**, a workspace for organizing Google Drive folders, transferring files across one or multiple Google Drive accounts, analyzing storage usage visually, controlling upload speeds in real time, and cutting GPU-accelerated videos straight from your Drive library.

---

## 1. Getting Started & Workspace Layout

### Signing In
1. Open DriveCut Studio and click **Sign in with Google to Connect Drive**.
2. Choose your primary Google account and grant Google Drive access.
3. **Privacy Guarantee**: Your Google OAuth access token is kept strictly in active browser memory (never written to `localStorage`, IndexedDB, or cookies). Reloading the page requires a quick re-sign-in, while your Folder Labels, Activity Log, Render Profiles, Video Studio auto-saved project, and offline folder cache remain preserved.

### Navigation Overview
- **Top Header Bar**:
  - **Main Tabs**: **My Drive** (`Alt+1`), **Shared Folders** (`Alt+2`), **Media Bank** (`Alt+3`), **Video Studio** (`Alt+4`), and **Activity Log** (`Alt+5`).
  - **Global Search (`⌘K` / `Ctrl+K`)**: Search across `All Drive`, `My Drive`, or `Shared` scopes with **Recent Searches** and **Suggested Searches** from your cached Drive hierarchy.
  - **Quick Controls**: **Install App** (PWA), **Settings** (`Alt+,` — Theme, Hardware Acceleration, Config Backup), and **Upload (`U`)**.
- **Left Sidebar**:
  - **Google Drive**: **My Drive**, **Shared with me**, **Shared Drives**, **Starred**, **Drive Transfer**, **Trash & Duplicates**, and **Activity Log**.
  - **Folder Labels**: Color-coded bookmarks and **Manage** editor.
  - **Production**: **Media Bank** and **Video Studio**.
  - **Upload Cap Card**: Quick speed presets (`128K`, `2M`, `10M`, `Max`).
  - **Drive Storage Monitor (with Recharts Pie Chart)**: Live storage usage bar, Trash space indicator, and interactive donut pie chart breaking down space across **Video**, **Audio**, **Images**, **Documents**, and **Other**.

---

## 2. Visual Drive Storage Monitor (Pie Chart)

In the bottom-left sidebar, the **Drive Storage** panel helps you immediately pinpoint what consumes your Google Drive quota:
1. View total storage used vs. your Drive limit (the meter turns amber at `≥ 80%` and red at `≥ 95%`).
2. Inspect the interactive **Recharts Donut Pie Chart** breaking down owned files by **Video**, **Audio**, **Images**, **Documents**, and **Other**.
3. The center readout displays your largest storage consumer automatically. Hover over any pie slice or legend item to inspect its exact byte size, percentage share, and file count.
4. Click the refresh icon in the card header at any time to re-query live Google Drive storage telemetry.

---

## 3. Google Drive ↔ Google Drive Transfer (Same Account & Multiple Accounts+)

Open **Drive Transfer** from the left sidebar (or select items in **My Drive** and click **Transfer (N)** in the batch bar) to copy or move files and folders within one Google Drive account or across **multiple Google accounts simultaneously**:

### Step 1: Connect One or More Google Accounts
- Your primary signed-in Google account appears automatically in the **Connected Accounts** strip.
- Click **Connect Google Account** to link a 2nd, 3rd, or Nth Google account (for example, a client Workspace account or backup Drive). Each additional account opens Google's account chooser and stores its token in memory only.
- Click the **×** button beside any linked secondary account to disconnect it and purge its token immediately.

### Step 2: Select Source Files & Folders
1. Pick any connected account in the **Source Account** dropdown, browse folders via breadcrumbs, or filter by filename.
2. Check individual files/folders or click **Select All**.

### Step 3: Configure One or Multiple Destinations
1. For **Destination #1**, select either the **same account** (instant server-side copy/move with zero download bandwidth) or a **different connected account** (cross-account stream).
2. Choose a destination folder from the dropdown, or click **+ New** to create a fresh folder directly in that destination account.
3. Click **Add Destination** to fan out the same files to 2, 3, or more Google accounts and/or folders in a single transfer job. Each card displays its transport mode (`Server-side Copy`, `Instant Move`, `Cross-account Stream`, or `Cross-account Move`).

### Step 4: Choose Transfer Action & Execute Safely
- **Copy vs. Move**:
  - **Copy**: Keeps source items untouched. Folders are recreated recursively; Google Docs, Sheets, Slides, and Drawings automatically export to `.docx`, `.xlsx`, `.pptx`, and `.png` when crossing accounts.
  - **Move**: Instant server-side move on a single same-account target; on cross-account or multi-destination moves, DriveCut Studio verifies **every** destination succeeded before moving the source item to Trash.
- **Conflict Policy**: Choose **Keep Both** or **Skip Existing Names**.
- Click **Copy / Move N Item(s)**, review the mandatory **Confirmation Dialog**, and track live task progress (with **Cancel** support). All completed transfers are logged under **Activity Log → Transfers**.

---

## 4. Browsing, Organizing, Batch Delete & Drag-and-Drop Uploads

Inside **My Drive**, **Shared with me**, **Shared Drives**, and **Starred**:
- **Toolbar Batch Delete**: Select multiple files or folders using row/card checkboxes (or enter **Batch Select** mode) and click **Batch Delete (N)** in the top toolbar. A confirmation dialog summarizes the exact folder/file count, total size, nested-folder deletion warning, and itemized list before moving items to Trash (or permanently deleting them).
- **Batch Drag-and-Drop Folder Upload**: Drag one or more local files or nested folders straight onto the Drive file list (or onto a specific folder row/card) to recreate the folder hierarchy in Drive and enqueue all files through the throttled Upload Manager.
- **Batch Rename**: Apply **Prefix / Suffix**, **Search & Replace**, or **Sequential Numbering** (`{n}`, `{name}`) with live dry-run diff preview while preserving file extensions.
- **Sort & Organize**: Automatically sort loose files into subfolders (`By File Type`, `Media Bank & Docs`, or `By Year-Month`) after reviewing the dry-run plan.
- **Sharing (`Share`)**: View collaborators, invite users (`Viewer`, `Commenter`, `Editor`), toggle link sharing, copy links, or revoke access.
- **Folder Labels**: Tag folders with color-coded labels (`Priority`, `Shared Media`, `Client Assets`, `Archive`, or custom labels) for 1-click access from **Labeled Folders**.

---

## 5. Throttled Resumable Uploads (`U`)

Open **Upload Manager** (`U`) to upload files without saturating your connection:
- Switch speed limits **live mid-transfer** via presets (`128 KB/s`, `2 MB/s`, `10 MB/s`, `Unlimited`), custom numeric limit (`≥ 32 KB/s`), or slider.
- Pause, resume, or cancel individual uploads at any time.
- **Session Recovery**: If your browser refreshes mid-upload, re-selecting the same file probes Google Drive and resumes from the last acknowledged byte offset.

---

## 6. Media Bank & GPU-Accelerated Video Studio

### Media Bank (`Alt+3`)
- Collect Drive videos, images, and audio in your **Active Bin**, or browse **All Drive Media** across My Drive and Shared folders.
- Preview media with authenticated playback, duplicate assets, batch rename files, and click **Open in Video Studio**.

### Video Studio (`Alt+4`)
1. **Multi-Track Storyboard Timeline (`Ruler`, `T1`, `V1`, `A1`)**: Add clips from the Media Bank bin, drag-and-drop to reorder, trim video **left in-points** and **right out-points**, zoom horizontally (`+` / `-`), and step through edits with full **Undo / Redo** (`⌘/Ctrl+Z`).
2. **Magnetic Clip Snapping & Visual Alignment Guides**:
   - Toggle magnetic snapping with **`Snap On/Off`** (or press `S`), and click the caret next to it to open **Snap Settings** (`Tight 8px` / `Standard 14px` / `Strong 24px` magnet pull, per-target toggles for **Playhead**, **Clip Cuts & Durations**, **Markers & T1 Overlays**, **Audio Peaks & Silences**, and **Ruler Grid Ticks**, plus **Cross-track alignment guides**).
   - Drag or resize **`T1` Title Cues** (hover any clip in `T1` and click **`+ Title Cue`** to add one) or trim `V1` edges to snap across tracks with color-coded full-height alignment lasers and timecode callout badges. Hold **`Alt`** or **`Shift`** while dragging to temporarily bypass snapping.
   - Click **`+ Marker`** (or double-click anywhere on the timeline ruler) to pin custom magnetic alignment markers; click a marker flag to jump the playhead or right-click to remove it.
3. **Real-Time Filters & Audio**: Adjust Exposure, Contrast, Saturation, Temperature, Vignette, LUT presets, Ken Burns motion, transitions, text overlays, background music waveforms, and live L/R stereo VU peak meters.
4. **Automatic IndexedDB Project Auto-Save**: Every timeline edit is automatically saved locally to IndexedDB (`Saved` status indicator in the Studio bar) so an accidental browser refresh restores your entire project cleanly. Clicking **Clear** resets the timeline and removes the saved draft.
5. **Hardware Acceleration & Export**:
   - Open **Settings (`Alt+,`)** to toggle **Hardware Acceleration** (controls WebGL/WebGPU real-time shaders and WebCodecs hardware-assisted H.264 encoding, with automatic Canvas 2D software fallback).
   - Export in `.mp4` (H.264 + AAC or lossless Stream Copy) or `.webm` using built-in presets (`1080p High`, `720p Web`, `480p Mobile`) or custom **Render Profiles**, then download locally or upload directly to any Google Drive folder.
6. **Batch 1080p Transcoder (Background Queue)**:
   - Click **Batch Transcode** in the Video Studio toolbar to select multiple Google Drive videos or images from your Media Bank.
   - Inspect live resolution compatibility badges (**4K → 1080p**, **Already 1080p**, or **Upscale**) and click **Needs 1080p** to automatically skip files already matching your target 1080p container.
   - Pick a one-click preset (**YouTube 1080p**, **Reels / Shorts**, **Web Lightweight WebM**, or **Master 60fps**) or customize container (`.mp4` H.264/AAC or `.webm` VP9/VP8/H.264), aspect (`16:9`, `9:16`, `1:1`), Fit/Fill scaling, frame rate (`24/30/60 fps`), bitrate (`6/8/12 Mbps`), audio preservation, filename suffix, and target Google Drive upload folder.
   - Click **Queue Background Transcodes** to run conversions non-blocking in the background Render Queue with automatic full-length duration detection, live progress chips, batch ZIP download, spreadsheet-safe **CSV** manifest export, and optional Google Drive auto-upload.

7. **Pro Video Editing Suite (`Pro Suite`)**:
   - **V2 PiP & Chroma-Key**: Layer talking-head video, logos, or green/blue-screen footage on top of `V1` with X/Y position, scale, opacity, corner radius, and perceptual YCbCr chroma-keying (similarity, feather, and spill despill).
   - **Keyframe Curves**: Animate `scale`, `opacity`, and `volume` over each clip with `linear`, `ease-in`, `ease-out`, or `ease-in-out` curves and one-click presets (`Punch-In Zoom`, `Fade In / Out`, `Audio Dip`).
   - **A1 / A2 / A3 Audio Mixer**: Control **A1 Voice**, **A2 Music**, and **A3 SFX** lanes independently with Mute/Solo/Fade-In/Fade-Out and live broadcast **Auto-Ducking** that lowers `A2` music whenever `A1` voice is active.
   - **540p 4K Proxies**: Generate and cache lightweight 540p WebM editing proxies in IndexedDB for silky-smooth timeline scrubbing on 4K footage while always exporting from full-resolution Drive masters.
   - **FFmpeg Sidecar (Desktop)**: When running DriveCut Studio Desktop with a bundled `./bin/ffmpeg` binary, convert local ProRes, MKV, and HEVC files directly via native file dialogs.
8. **Direct YouTube Studio Draft Publishing (`YouTube Draft`)**:
   - Click **YouTube Draft** in Video Studio to authorize on-demand YouTube uploads (`youtube.upload` scope, held strictly in memory), auto-fill title, description, tags, chapter timestamps, and `.srt` captions via Gemini AI, and upload your rendered video straight to YouTube Studio as a `Private` or `Unlisted` draft.

---

## 7. Scheduled Recurring Drive Sync, Offline Mode, Trash & Cross-Platform Desktop

- **Scheduled Recurring Multi-Account Sync Rules**: In **Drive Transfer**, save your active source folder and multi-account destination folders as an hourly, 6-hour, daily, or weekly non-destructive delta (`skip-existing`) sync rule with one-click **Run Now**, Pause/Resume, and automatic 60-second due-rule execution while signed in.
- **Offline Mode**: Cached Drive folders remain browsable offline; Star and Rename actions queue locally and automatically sync back to Google Drive upon reconnection (logged as **Offline Sync** in Activity Log).
- **Trash & Duplicates**: Restore or permanently delete trashed Drive files, and run the **Duplicate File Finder** (MD5 hash & name/size matching across My Drive and Trash) to reclaim quota safely.
- **Settings (`Alt+,`)**: Switch between **Light**, **Dark**, and **System** themes, toggle **Hardware Acceleration**, and export/restore full JSON workspace configuration backups (Folder Labels, Media Bank, Render Profiles).
- **Keyboard Shortcuts (`?`)**: Press `?` anywhere to inspect global navigation, Media Bank, and Video Studio hotkeys.
- **Cross-Platform Desktop & Complete ZIP Bundles**: Open **Plans & ROI** in the top navigation to download the standalone **`DriveCut-Studio-Portable.exe`**, the **`DriveCut-Studio-Windows-Portable-Bundle.zip`** (portable `.exe` + all guides, PRD, AUD Valuation & Audit docs), or **`DriveCut-Studio-Docs-and-Source.zip`**. GitHub Actions CI also ships signed **macOS (`.dmg` arm64 + x64)** and **Linux (`AppImage`)** releases.


---

## What's New in v2.3

- **AI Auto-B-Roll & Magic Cut**: Open **Transcript & Captions** in the Video Studio to strip silences and filler words (`um`, `uh`, `ah`, `er`, `hmm`) in one click, or switch to the **AI Auto-B-Roll** tab to have Gemini match clips from your Media Bank directly onto Track V2.
- **Live Multi-User Review Rooms**: Join a room in **Review & Collab** to see live remote editor cursors on the timeline, toggle **Follow synced review playhead**, lead Play/Pause review sessions, and stamp timecoded **Approve Cut** / **Needs Changes** approvals.
- **Team Brand Kits & `.cube` 3D LUTs**: Open **Brand Kit** to pick a built-in cinematic 3D LUT or upload your own `.cube` file, set team fonts and intro/outro bumpers, and click **Push to Drive** / **Pull from Drive** to keep your whole team in sync.
- **Direct Multi-Platform Publishing**: Open **Publish Hub** to send rendered MP4 drafts directly to **TikTok**, **Instagram Reels**, **LinkedIn**, or **Frame.io** (tokens stay strictly in session memory) or download a JSON delivery manifest.
- **Hardware GPU FFmpeg Acceleration (Desktop)**: Open **Pro Suite → FFmpeg Sidecar** in DriveCut Desktop to automatically detect **NVIDIA NVENC**, **Intel QuickSync**, and **Apple VideoToolbox** GPU encoders for ultra-fast ProRes, 4K HEVC, and H.264 exports.
