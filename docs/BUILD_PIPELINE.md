# Cross-Platform Desktop Build Pipeline Guide — DriveCut Studio

Technical guide for operating, securing, triggering, and retrieving artifacts from the GitHub Actions CI/CD workflow in [`.github/workflows/build-windows.yml`](../.github/workflows/build-windows.yml), which ships **Windows Portable (`.exe`)**, **signed macOS (`.dmg` arm64 + x64)**, and **Linux (`AppImage`)** builds.

---

## 1. Pipeline Overview

The **Build Cross-Platform Desktop Releases (Windows, macOS, Linux)** workflow validates the codebase on Linux and then compiles and packages standalone desktop executables for all three platforms using Electron (`electron/electron-builder.yml`, `electron/entitlements.mac.plist`) alongside optional native `bin/ffmpeg` sidecar support (`electron/ffmpegSidecar.ts`).

```text
Triggers: push (main) │ pull_request (main) │ workflow_dispatch (manual)
   │
   ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Job 1: verify-tests (ubuntu-latest)                                     │
│  1. Checkout, Node.js 22 setup & npm ci                                 │
│  2. npm run lint (tsc --noEmit) & npm test (Web + Electron unit tests)  │
│  3. Playwright Chromium E2E suite (npm run test:e2e)                    │
└─────────────────────────────────────────────────────────────────────────┘
   │ (must pass: needs: [verify-tests])
   ├──▶ Job 2: build-windows (windows-latest) → DriveCut-Studio-Portable.exe + .sha256
   ├──▶ Job 3: build-macos (macos-latest)     → DriveCut-Studio-*-{arm64,x64}.dmg + .sha256
   └──▶ Job 4: build-linux (ubuntu-latest)    → DriveCut-Studio-*-x86_64.AppImage + .sha256
```

### Workflow-Level Controls

| Setting | Configured Value | Purpose |
| --- | --- | --- |
| Workflow Name | `Build Cross-Platform Desktop Releases (Windows, macOS, Linux)` | Identifies the cross-platform pipeline in GitHub Actions and `gh` CLI. |
| Concurrency Group | `${{ github.workflow }}-${{ github.ref }}` | Scopes queuing per branch or PR ref. |
| Cancel In-Progress | `true` | Cancels stale runs on the same ref automatically. |
| Token Permissions | `contents: read` | Enforces least privilege across all CI jobs. |
| macOS Signing Secrets | `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Enables hardened runtime Developer ID signing & notarization when configured; safely skips on forks/PRs. |
| Windows Signing Secrets | `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Optional Authenticode code-signing for `.exe` builds. |

---

## 2. How Each Job Operates

### 2.1 `verify-tests` (`ubuntu-latest`)

1. **Environment & Dependencies**: Checks out the repository (`actions/checkout@v4`), installs Node.js `22` with npm caching (`actions/setup-node@v4`), and installs exact lockfile dependencies with `npm ci`.
2. **Static Analysis & Unit Tests**:
   - `npm run lint` runs `tsc --noEmit` across the entire TypeScript codebase.
   - `npm test` executes the Node built-in test runner (`tsx --test`) across all unit test modules under `src/lib/__tests__/*.test.ts` and `src/tests/*.test.ts`.
3. **End-to-End Verification**:
   - Installs Chromium and OS dependencies (`npx playwright install --with-deps chromium`).
   - Runs `npm run test:e2e`, which boots the Vite dev server on `http://127.0.0.1:4173` with `VITE_E2E_TEST=true` (`playwright.config.ts`) and runs the full Playwright suite in `src/tests/navigation.test.ts`.
4. **Failure Diagnostics**: If any step fails, `actions/upload-artifact@v4` uploads `playwright-report/` and `test-results/` as `playwright-failure-report` (`if-no-files-found: ignore`) for 7 days.

### 2.2 `build-windows` (`windows-latest`)

`build-windows` only starts if `verify-tests` succeeds (`needs: [verify-tests]`).

1. **Windows Parity Check**: Checks out code, sets up Node.js `22`, runs `npm ci`, and re-runs `npm run lint` and `npm test` directly on Windows to catch platform-specific path or runtime issues before packaging.
2. **Renderer Build (`npx vite build --base=./`)**:
   - Overrides Vite's default `/` base path with `--base=./` so asset URLs resolve cleanly when `electron/main.ts` loads `dist/index.html` over `file://` in packaged builds.
   - Runs `VitePWA` and `vite.config.ts`'s `copy-unbundled-src-assets` plugin to produce the production `dist/` directory.
3. **Electron Main & Preload Compilation (`esbuild`)**:
   - Compiles `electron/main.ts` and `electron/preload.ts` into CommonJS bundles under `dist-electron/`, keeping `electron` external (`--external:electron`).
   - Writes `dist-electron/package.json` containing `{"type":"commonjs"}` so Node/Electron treats `dist-electron/main.js` and `dist-electron/preload.js` as CommonJS despite `"type": "module"` in the root `package.json`.
4. **Portable Packaging (`electron-builder`)**:
   - Installs `electron@^35.0.0` and `electron-builder@^25.1.8` using `--no-save` so desktop packaging dependencies stay out of the root web `package.json`.
   - Runs `npx electron-builder --config electron/electron-builder.yml --win portable -c.extraMetadata.main=dist-electron/main.js`.
   - Per `electron/electron-builder.yml`, this packages `dist/**/*`, `dist-electron/**/*`, and `package.json` into an ASAR archive (`asar: true`) using icons/resources from `public/` (`buildResources: public`) and emits a single x64 portable executable at `release-electron/DriveCut-Studio-Portable.exe`.
5. **Checksum & Verification (`pwsh`)**:
   - Asserts `release-electron/DriveCut-Studio-Portable.exe` exists on disk.
   - Computes its lowercase SHA-256 digest via `Get-FileHash -Algorithm SHA256` and writes `release-electron/DriveCut-Studio-Portable.exe.sha256` in `<hash>  DriveCut-Studio-Portable.exe` format.
6. **Artifact Upload**:
   - Uploads both the `.exe` and `.sha256` file under the artifact name `DriveCut-Studio-Portable-Windows-x64` (`if-no-files-found: error`, `retention-days: 30`).

---

## 3. Managing Secrets & Environment Configuration

### 3.1 Default Configuration (Zero Secrets Required)

Out of the box, `build-windows.yml` requires **no GitHub Actions secrets** to succeed:

- **Unsigned Build Mode**: `build-windows` sets `CSC_IDENTITY_AUTO_DISCOVERY: false` in the job environment, instructing `electron-builder` to skip Authenticode code-signing certificate lookup. This prevents failures on pull requests, forks, and unconfigured repositories.
- **Firebase & Google OAuth**: `src/lib/auth.ts` imports public Firebase project metadata from `firebase-applet-config.json` and executes client-side OAuth (`GoogleAuthProvider` / `signInWithPopup`, plus Electron's `127.0.0.1` loopback callback server in `electron/main.ts`). No OAuth client secret is required in the Electron bundle.
- **Server-Only Variables (`.env.example`)**: `GEMINI_API_KEY` and `APP_URL` listed in `.env.example` are intentionally **not** passed into `npx vite build --base=./`. Client Vite bundles only inline `VITE_*`-prefixed variables; omitting private secrets ensures they are never baked into `app.asar` inside the downloadable `.exe`.

> **Security Rule**: Never expose private API keys, OAuth client secrets, or service account credentials via `VITE_*` environment variables in `build-windows.yml`. Any value bundled into `dist/` is extractable by anyone who runs `asar extract` on the portable `.exe`.

### 3.2 Adding Windows Code-Signing Secrets (Optional Production Hardening)

For distributed production builds (to avoid Windows SmartScreen "Unknown Publisher" warnings), configure an Authenticode code-signing certificate using GitHub **Environment Secrets** on a protected environment (for example, `production` limited to the `main` branch):

1. Base64-encode your `.pfx` or `.p12` certificate file locally:
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("codesign.pfx")) | Set-Clipboard
   ```
2. In GitHub, open **Settings → Environments → `production` → Environment secrets** (or **Settings → Secrets and variables → Actions**) and add:
   - `CSC_LINK`: Base64 string (or HTTPS URL) of the `.pfx`/`.p12` certificate.
   - `CSC_KEY_PASSWORD`: Password protecting the `.pfx`/`.p12` certificate.
3. Update the `build-windows` job in `.github/workflows/build-windows.yml` so signing runs only when secrets are present (never on untrusted pull requests):
   ```yaml
   build-windows:
     # Run signing only on trusted branch pushes / manual dispatches with an environment gate
     environment: ${{ github.event_name != 'pull_request' && 'production' || '' }}
     env:
       CSC_IDENTITY_AUTO_DISCOVERY: ${{ secrets.CSC_LINK != '' }}
       CSC_LINK: ${{ secrets.CSC_LINK }}
       CSC_KEY_PASSWORD: ${{ secrets.CSC_KEY_PASSWORD }}
   ```

### 3.3 Passing Optional Public `VITE_*` Build Variables

If you later introduce public build-time flags (prefixed with `VITE_`), store them under **Settings → Secrets and variables → Actions → Variables** (for non-sensitive values) and inject them strictly on the Vite build step:

```yaml
- name: Build production Vite bundle for Electron
  env:
    VITE_PUBLIC_FEATURE_FLAG: ${{ vars.VITE_PUBLIC_FEATURE_FLAG }}
  run: npx vite build --base=./
```

---

## 4. Triggering Manual Builds (`workflow_dispatch`)

Because `build-windows.yml` includes the `workflow_dispatch:` trigger, maintainers can run builds on demand from any branch or tag without pushing a commit.

### 4.1 Via the GitHub Web UI

1. Navigate to your repository on GitHub and click the **Actions** tab.
2. In the left sidebar, select **Build Portable Windows Executable**.
3. Click the **Run workflow** dropdown on the right.
4. Choose the target branch or tag in **Use workflow from** (defaults to `main`).
5. Click **Run workflow**.

### 4.2 Via the GitHub CLI (`gh`)

```bash
# Trigger a build on the default branch (main)
gh workflow run build-windows.yml --ref main

# Trigger a build on a specific feature branch
gh workflow run build-windows.yml --ref feature/video-filters

# List recent workflow runs and locate the run ID
gh run list --workflow=build-windows.yml --limit 5

# Stream live logs/status until completion
gh run watch <run-id>
```

> **Concurrency Note**: Because `cancel-in-progress: true` is scoped to `${{ github.workflow }}-${{ github.ref }}`, triggering a second manual build on the same branch before the first finishes will automatically cancel the earlier run.

---

## 5. Artifact Storage, Retrieval & Verification

### 5.1 Produced Artifacts

| Artifact Name | Job | Condition | Contents | Retention |
| --- | --- | --- | --- | --- |
| `DriveCut-Studio-Portable-Windows-x64` | `build-windows` | On successful Windows packaging (`if-no-files-found: error`) | `DriveCut-Studio-Portable.exe`<br>`DriveCut-Studio-Portable.exe.sha256` | `30` days |
| `playwright-failure-report` | `verify-tests` | Only when `verify-tests` fails (`if: failure()`) | `playwright-report/`<br>`test-results/` | `7` days |

### 5.2 Downloading Artifacts

GitHub Actions automatically compresses uploaded artifact directories into a `.zip` bundle when downloaded via the web UI.

- **Via GitHub Web UI**:
  1. Open the finished workflow run under **Actions → Build Portable Windows Executable**.
  2. Scroll to the **Artifacts** section at the bottom of the run summary.
  3. Click **DriveCut-Studio-Portable-Windows-x64** to download `DriveCut-Studio-Portable-Windows-x64.zip`, then extract `DriveCut-Studio-Portable.exe` and `DriveCut-Studio-Portable.exe.sha256`.
- **Via GitHub CLI (`gh`)** (automatically extracts the files into a local directory):
  ```bash
  gh run download <run-id> -n DriveCut-Studio-Portable-Windows-x64 -D ./dist-release
  ```

### 5.3 Verifying the SHA-256 Checksum

Verify that the downloaded executable matches the exact digest generated on the Windows CI runner before running or distributing it:

- **Windows PowerShell**:
  ```powershell
  Get-Content .\DriveCut-Studio-Portable.exe.sha256
  (Get-FileHash .\DriveCut-Studio-Portable.exe -Algorithm SHA256).Hash.ToLower()
  ```
- **Linux / macOS**:
  ```bash
  sha256sum -c DriveCut-Studio-Portable.exe.sha256
  ```

### 5.4 Retention, Quotas & Permanent Releases

- **30-Day Expiry**: Actions artifacts expire automatically after `30` days (and failure reports after `7` days). Always re-run `workflow_dispatch` or promote important builds before expiry.
- **Storage Quota**: Every run retains `DriveCut-Studio-Portable.exe` (typically ~80–120 MB due to bundled Chromium/Electron runtime). Periodically pruning superseded artifacts under **Actions** or keeping `retention-days` bounded prevents hitting repository Actions storage limits.
- **Access Control & Permanent Distribution**: Actions artifacts require a signed-in GitHub user with repository read access. To publish permanent, publicly downloadable release binaries:
  1. Add a tag trigger (for example, `push: tags: ['v*']`) or manual release flag.
  2. Add a release job (`needs: [build-windows]`, `permissions: contents: write`) that downloads `DriveCut-Studio-Portable-Windows-x64` via `actions/download-artifact@v4` and publishes `DriveCut-Studio-Portable.exe` and `DriveCut-Studio-Portable.exe.sha256` to a GitHub Release (`softprops/action-gh-release` or `gh release create`).

### 5.5 Portable Runtime Behavior of the Generated `.exe`

When a user launches `DriveCut-Studio-Portable.exe` on Windows:

- **Self-Contained `./data/` Directory**: `electron/main.ts` resolves `PORTABLE_EXECUTABLE_DIR` (falling back to `path.dirname(app.getPath('exe'))`) and points Electron's `userData` to `<exe-folder>/data/`. IndexedDB caches, folder labels, Activity Logs, and Render Profiles stay beside the executable rather than polluting `%APPDATA%`.
- **Isolated Renderer Sandbox**: The window runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`, exposing only the minimal bridge in `electron/preload.ts` (`window.drivecutDesktop`).
- **Loopback OAuth Server**: `electron/main.ts` starts an HTTP listener on `127.0.0.1:0` (`/oauth/callback`) and delegates external Google sign-in URLs to the system browser via `shell.openExternal`.

---

## 6. Reproducing & Troubleshooting Locally

To run the exact same Windows packaging sequence on a local Windows machine:

```powershell
# 1. Run full verification gates
npm ci
npm run lint
npm test
npm run test:e2e

# 2. Build Vite bundle with relative asset paths for Electron file:// loading
npx vite build --base=./

# 3. Compile Electron main & preload CommonJS bundles
npx esbuild electron/main.ts electron/preload.ts `
  --bundle --platform=node --format=cjs --external:electron --outdir=dist-electron
'{"type":"commonjs"}' | Out-File -FilePath dist-electron/package.json -Encoding ascii

# 4. Install Electron tooling ephemerally & build portable .exe
npm install --no-save electron@^35.0.0 electron-builder@^25.1.8
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
npx electron-builder --config electron/electron-builder.yml --win portable -c.extraMetadata.main=dist-electron/main.js
```

### Common Failure Modes

- **`verify-tests` fails on Playwright E2E**: Download the `playwright-failure-report` artifact from the failed run and open `playwright-report/index.html` to inspect screenshots, traces, and failing assertions.
- **Blank white window inside packaged `.exe`**: Ensure the Vite build step used `--base=./` (`npx vite build --base=./`) so script and CSS tags in `dist/index.html` are relative rather than root-anchored `/assets/...`.
- **`ERR_REQUIRE_ESM` on Electron startup**: Confirm `dist-electron/package.json` (`{"type":"commonjs"}`) was generated right after `esbuild`, overriding the root `"type": "module"` declaration in `package.json`.
- **`electron-builder` fails searching for signing certs**: Confirm `CSC_IDENTITY_AUTO_DISCOVERY: false` is set when building unsigned artifacts, or verify `CSC_LINK` and `CSC_KEY_PASSWORD` secrets are populated and valid.


---

## v2.3 CI & Hardware GPU Sidecar Additions

- **Playwright Visual Regression Job (`visual-regression`)**: `.github/workflows/build-windows.yml` now runs `npm run test:visual` across Desktop (`1280×800`) and Mobile (`390×844`) viewports before packaging Windows Portable `.exe` releases, uploading `playwright-visual-report/` artifacts on every run.
- **GPU FFmpeg Encoder Probing**: `electron/ffmpegSidecar.ts` probes `ffmpeg -hide_banner -encoders` (`shell: false`) to surface available **NVIDIA NVENC**, **Intel QuickSync**, and **Apple VideoToolbox** encoders in the Desktop Pro Video Suite UI.
