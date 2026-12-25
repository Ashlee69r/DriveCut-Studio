# Portable Windows `.exe` & Cross-Platform Desktop Specification — DriveCut Studio (v2.4.0)

Use this companion specification alongside `RECREATING_PROMPT.md` to package **DriveCut Studio v2.4.0** as a standalone portable Windows desktop executable (`DriveCut-Studio-Portable.exe`), signed macOS `.dmg`, Linux `AppImage`, a lightweight WebView2 desktop shell via Tauri, or an installable offline-capable Progressive Web App (PWA).

---

## Option 1A — Electron Portable `.exe` Scaffold (`electron/`)
- **Entrypoint (`electron/main.ts`)**:
  - Resolves `PORTABLE_EXECUTABLE_DIR` (or `path.dirname(app.getPath('exe'))` when packaged) and configures `app.setPath('userData', path.join(portableExeDir, 'data'))` so IndexedDB, local settings, Render Profiles, crash diagnostics (`./data/crash-reports/`), and queued offline changes live strictly in `./data/` beside the `.exe`.
  - Starts a local loopback HTTP server (`http://127.0.0.1:<port>/oauth/callback`) and intercepts external OAuth popup windows via `shell.openExternal`, routing completed callbacks back to the renderer via IPC (`oauth:loopback-callback`).
  - **Hardware-Accelerated Native FFmpeg Sidecar (`electron/ffmpegSidecar.ts`)**: Automatically probes `ffmpeg -hide_banner -encoders` (`shell: false`) to expose strictly allowlisted **NVIDIA NVENC H.264 / 4K HEVC**, **Intel QuickSync H.264**, and **Apple VideoToolbox HEVC / ProRes 422** presets alongside CPU fallbacks.
  - **Desktop Auto-Updater & Crash Diagnostics (`electron/autoUpdater.ts`)**: Checks HTTPS allowlisted release feeds (`DRIVECUT_UPDATE_FEED_URL`) via `desktop:check-updates`, matches platform assets (`.exe`/`.dmg`/`.AppImage`), verifies SHA-256 checksums, and exposes portable crash summaries via `desktop:get-crash-summary`.
  - Uses `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true` with an explicit `preload.ts` `contextBridge`.
- **Packaging (`electron/electron-builder.yml`)**:
  - Builds a single-file portable Windows x64 executable named `DriveCut-Studio-Portable.exe` wrapping `dist/` and compiled `dist-electron/`, plus macOS `.dmg` (`arm64` + `x64`, `electron/entitlements.mac.plist`) and Linux `AppImage`.

---

## Option 1B — Tauri Lightweight `.exe` (~5–15 MB WebView2) (`src-tauri/`)
- Targets Windows' built-in Edge WebView2 runtime via `tauri v2` (`src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`).
- **Rust Backend (`src-tauri/src/main.rs`)**:
  - Resolves `exe_dir/data/` next to the binary via `std::env::current_exe()`.
  - Spawns a non-blocking `TcpListener` on `127.0.0.1:0` emitting `oauth-loopback-callback` events to the WebView window and exposing `get_portable_info` via Tauri IPC.

---

## Option 1C — GitHub Actions Automated 3-OS Desktop Pipeline
- `.github/workflows/build-windows.yml` runs on push/PR/manual dispatch:
  1. `verify-tests` (`ubuntu-latest`): `npm ci`, `npm run lint`, `npm test` (364 unit tests / 37 suites), Playwright E2E, and Playwright Visual Regression CI (`1280×800` & `390×844`)
  2. `build-windows` (`windows-latest`): bundles `electron/main.ts` & `electron/preload.ts` and ships `release-electron/DriveCut-Studio-Portable.exe` + `.sha256`
  3. `build-macos` (`macos-latest`): signed `.dmg` (`arm64` + `x64`) + `.sha256`
  4. `build-linux` (`ubuntu-latest`): `AppImage` + `.sha256`

---

## Option 2 — Installable Desktop Web App (PWA)
- Configured in `vite.config.ts` via `vite-plugin-pwa` with Web App Manifest, Service Worker runtime precaching, `192x192` / `512x512` / maskable PNG icons + SVG favicon (`public/`), and an in-app **Install App** (`PWAInstallButton`) trigger in the top header.

