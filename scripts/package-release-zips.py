#!/usr/bin/env python3
"""
Builds verified release ZIP bundles inside release-electron/:
  1. DriveCut-Studio-Docs-and-Source.zip  (All docs, PRD, AUD valuation, audit, guides, source, Electron/Tauri/CI)
  2. DriveCut-Studio-Windows-Portable-Bundle.zip (DriveCut-Studio-Portable.exe + docs + README + SHA256SUMS + Quick Start)
"""

import hashlib
import os
import sys
import zipfile
from pathlib import Path

ROOT = Path.cwd().resolve()
OUT_DIR = ROOT / "release-electron"
OUT_DIR.mkdir(parents=True, exist_ok=True)

EXE_PATH = OUT_DIR / "DriveCut-Studio-Portable.exe"
DOCS_SOURCE_ZIP = OUT_DIR / "DriveCut-Studio-Docs-and-Source.zip"
COMPLETE_BUNDLE_ZIP = OUT_DIR / "DriveCut-Studio-Windows-Portable-Bundle.zip"

EXCLUDED_DIRS = {
    "node_modules",
    "dist",
    "dist-electron",
    "dev-dist",
    "release-electron",
    ".git",
    ".drivecut-data",
    ".aistudio",
    "test-results",
    "playwright-report",
}

EXCLUDED_FILES = {
    ".env",
    ".env.local",
    ".DS_Store",
}

QUICK_START_WINDOWS = """DriveCut Studio — Windows Portable Quick Start (v2.2)
=====================================================

1. Extract this ZIP archive to any folder (e.g., C:\\Tools\\DriveCut-Studio or a USB drive).
   No administrator privileges or installer are required.

2. Double-click DriveCut-Studio-Portable.exe to launch.
   - Workspace caches, settings, and offline IndexedDB data are stored cleanly inside a
     portable ./data/ folder created right beside the executable.
   - Optional Native FFmpeg Sidecar: place a static ffmpeg.exe binary inside ./bin/ next
     to DriveCut-Studio-Portable.exe to unlock local ProRes, MKV, and HEVC conversions
     inside Video Studio -> Pro Suite -> FFmpeg Sidecar.
   - If Windows SmartScreen appears on unsigned builds, click "More info" -> "Run anyway".

3. Sign in with Google Drive when prompted (uses an isolated local loopback OAuth callback).

4. Included Documentation (see ./docs/):
   - PRD.md                       : Full Product Requirements Document (v2.2)
   - DEVELOPER_GUIDE.md           : Architecture, Pro Video Engine, FFmpeg Sidecar & Test Suite (334 tests)
   - USER_GUIDE.md                : Step-by-step workspace, Pro Video Suite, Recurring Sync & YouTube Drafts
   - VALUATION_AUD.md             : Commercial Software Valuation in AUD ($A)
   - VALUATION_AND_AUDIT.md       : Technical, Security, UX & Release Audit
   - BUILD_PIPELINE.md            : Cross-Platform CI Build Guide (Windows .exe, Signed macOS .dmg, Linux AppImage)
   - ROADMAP_AND_ENHANCEMENTS.md  : Launch Checklist & v2.2 Shipped Enhancements
   - RECREATING_PROMPT.md         : Master Web Application Prompt
   - RECREATING_PROMPT_WINDOWS_EXE.md : Windows Portable Packaging Prompt

5. Integrity Verification:
   Compare SHA256SUMS.txt against DriveCut-Studio-Portable.exe using PowerShell:
     Get-FileHash .\\DriveCut-Studio-Portable.exe -Algorithm SHA256
"""


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def build_docs_and_source_zip() -> int:
    count = 0
    with zipfile.ZipFile(
        DOCS_SOURCE_ZIP, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6
    ) as zf:
        for dirpath, dirnames, filenames in os.walk(ROOT):
            rel_dir = Path(dirpath).relative_to(ROOT)
            dirnames[:] = [
                d
                for d in sorted(dirnames)
                if d not in EXCLUDED_DIRS and not d.startswith(".cache")
            ]
            for fname in sorted(filenames):
                if fname in EXCLUDED_FILES or fname.endswith(".log"):
                    continue
                full_path = Path(dirpath) / fname
                if full_path.is_symlink():
                    continue
                arcname = str(rel_dir / fname) if str(rel_dir) != "." else fname
                zf.write(full_path, arcname)
                count += 1
    return count


def build_windows_portable_bundle_zip() -> int:
    if not EXE_PATH.is_file():
        print(f"WARN: {EXE_PATH} not found; skipping Windows Portable Bundle ZIP.", file=sys.stderr)
        return 0

    exe_sha256 = sha256_file(EXE_PATH)
    checksum_txt = f"{exe_sha256}  DriveCut-Studio-Portable.exe\n"
    count = 0

    with zipfile.ZipFile(
        COMPLETE_BUNDLE_ZIP, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6
    ) as zf:
        zf.write(EXE_PATH, "DriveCut-Studio-Portable.exe")
        count += 1

        zf.writestr("QUICK_START_WINDOWS.txt", QUICK_START_WINDOWS)
        zf.writestr("SHA256SUMS.txt", checksum_txt)
        count += 2

        readme = ROOT / "README.md"
        if readme.is_file():
            zf.write(readme, "README.md")
            count += 1

        docs_dir = ROOT / "docs"
        if docs_dir.is_dir():
            for doc_file in sorted(docs_dir.rglob("*")):
                if doc_file.is_file() and not doc_file.is_symlink():
                    arcname = str(doc_file.relative_to(ROOT))
                    zf.write(doc_file, arcname)
                    count += 1

    return count


def main() -> None:
    docs_count = build_docs_and_source_zip()
    docs_mb = DOCS_SOURCE_ZIP.stat().st_size / (1024 * 1024)
    print(f"Built {DOCS_SOURCE_ZIP.name}: {docs_count} files ({docs_mb:.2f} MB)")

    bundle_count = build_windows_portable_bundle_zip()
    if bundle_count > 0:
        bundle_mb = COMPLETE_BUNDLE_ZIP.stat().st_size / (1024 * 1024)
        print(f"Built {COMPLETE_BUNDLE_ZIP.name}: {bundle_count} files ({bundle_mb:.2f} MB)")


if __name__ == "__main__":
    main()
