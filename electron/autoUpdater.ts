import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface DesktopUpdateCheckResult {
  checkedAt: number;
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string | null;
  assetName: string | null;
  assetDownloadUrl: string | null;
  expectedSha256: string | null;
  notes: string;
  error?: string;
}

export interface CrashSummaryReport {
  crashDir: string;
  count: number;
  latestFiles: Array<{ name: string; sizeBytes: number; modifiedAt: number }>;
}

const ALLOWED_UPDATE_HOSTS = new Set(['api.github.com', 'github.com', 'releases.drivecut.studio']);

function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    !h ||
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h === '127.0.0.1' ||
    h === '::1' ||
    h === '0.0.0.0' ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    h.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
  );
}

export function isTrustedUpdateFeedUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (isPrivateOrLocalHost(parsed.hostname)) return false;
    const extraAllowedHost = process.env.DRIVECUT_UPDATE_ALLOWED_HOST?.trim().toLowerCase();
    return (
      ALLOWED_UPDATE_HOSTS.has(parsed.hostname.toLowerCase()) ||
      Boolean(extraAllowedHost && parsed.hostname.toLowerCase() === extraAllowedHost)
    );
  } catch {
    return false;
  }
}

/**
 * Compares two semantic version strings (e.g. "2.4.0" vs "2.3.1").
 * Returns >0 if a > b, <0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string): [number, number, number] => {
    const cleaned = v.trim().replace(/^v/i, '').split('-')[0];
    const parts = cleaned.split('.').map((n) => Number.parseInt(n, 10));
    return [
      Number.isFinite(parts[0]) ? parts[0] : 0,
      Number.isFinite(parts[1]) ? parts[1] : 0,
      Number.isFinite(parts[2]) ? parts[2] : 0,
    ];
  };
  const [aMaj, aMin, aPat] = parse(a);
  const [bMaj, bMin, bPat] = parse(b);
  if (aMaj !== bMaj) return aMaj - bMaj;
  if (aMin !== bMin) return aMin - bMin;
  return aPat - bPat;
}

export function matchPlatformReleaseAsset(
  assets: Array<{ name?: string; browser_download_url?: string }>,
  platform: NodeJS.Platform
): { name: string; url: string } | null {
  const matcher = (name: string): boolean => {
    const lower = name.toLowerCase();
    if (platform === 'win32') return lower.endsWith('.exe') || lower.includes('windows-portable');
    if (platform === 'darwin') return lower.endsWith('.dmg');
    return lower.endsWith('.appimage');
  };

  for (const asset of assets) {
    if (
      typeof asset.name === 'string' &&
      typeof asset.browser_download_url === 'string' &&
      matcher(asset.name) &&
      isTrustedUpdateFeedUrl(asset.browser_download_url)
    ) {
      return { name: asset.name, url: asset.browser_download_url };
    }
  }
  return null;
}

export function verifyFileSha256(filePath: string, expectedHex: string): boolean {
  if (!/^[0-9a-fA-F]{64}$/.test(expectedHex.trim())) return false;
  if (!fs.existsSync(filePath)) return false;
  const actualHex = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  return crypto.timingSafeEqual(
    Buffer.from(actualHex, 'hex'),
    Buffer.from(expectedHex.trim().toLowerCase(), 'hex')
  );
}

export async function checkForDesktopUpdates(options: {
  currentVersion: string;
  platform?: NodeJS.Platform;
  feedUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<DesktopUpdateCheckResult> {
  const checkedAt = Date.now();
  const currentVersion = options.currentVersion || '2.4.0';
  const platform = options.platform ?? process.platform;
  const feedUrl = (options.feedUrl ?? process.env.DRIVECUT_UPDATE_FEED_URL ?? '').trim();

  if (!feedUrl) {
    return {
      checkedAt,
      currentVersion,
      latestVersion: currentVersion,
      updateAvailable: false,
      releaseUrl: null,
      assetName: null,
      assetDownloadUrl: null,
      expectedSha256: null,
      notes: 'Auto-update feed URL is not configured; set DRIVECUT_UPDATE_FEED_URL to a GitHub Releases API endpoint.',
    };
  }

  if (!isTrustedUpdateFeedUrl(feedUrl)) {
    return {
      checkedAt,
      currentVersion,
      latestVersion: currentVersion,
      updateAvailable: false,
      releaseUrl: null,
      assetName: null,
      assetDownloadUrl: null,
      expectedSha256: null,
      notes: '',
      error: 'Rejected untrusted update feed URL (HTTPS allowlisted release host required).',
    };
  }

  try {
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    const res = await doFetch(feedUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `DriveCut-Studio/${currentVersion}`,
      },
    });
    if (!res.ok) {
      throw new Error(`Update server responded with HTTP ${res.status}.`);
    }
    const data = (await res.json()) as {
      tag_name?: string;
      version?: string;
      html_url?: string;
      body?: string;
      sha256?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    const latestVersion = String(data.tag_name || data.version || currentVersion).replace(/^v/i, '');
    const updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
    const matched = Array.isArray(data.assets)
      ? matchPlatformReleaseAsset(data.assets, platform)
      : null;
    const releaseUrl =
      typeof data.html_url === 'string' && isTrustedUpdateFeedUrl(data.html_url)
        ? data.html_url
        : null;

    return {
      checkedAt,
      currentVersion,
      latestVersion,
      updateAvailable,
      releaseUrl,
      assetName: matched?.name ?? null,
      assetDownloadUrl: matched?.url ?? null,
      expectedSha256:
        typeof data.sha256 === 'string' && /^[0-9a-fA-F]{64}$/.test(data.sha256)
          ? data.sha256.toLowerCase()
          : null,
      notes: typeof data.body === 'string' ? data.body.slice(0, 600) : '',
    };
  } catch (err) {
    return {
      checkedAt,
      currentVersion,
      latestVersion: currentVersion,
      updateAvailable: false,
      releaseUrl: null,
      assetName: null,
      assetDownloadUrl: null,
      expectedSha256: null,
      notes: '',
      error: err instanceof Error ? err.message : 'Unable to check for desktop updates.',
    };
  }
}

export function getPortableCrashSummary(portableDataDir: string): CrashSummaryReport {
  const baseDir = path.resolve(portableDataDir);
  const crashDir = path.resolve(baseDir, 'crash-reports');
  if (!crashDir.startsWith(baseDir + path.sep)) {
    throw new Error('Crash report directory escapes portable data directory.');
  }

  try {
    if (!fs.existsSync(crashDir)) {
      return { crashDir, count: 0, latestFiles: [] };
    }
    const entries = fs
      .readdirSync(crashDir)
      .filter((name) => name.endsWith('.log') || name.endsWith('.dmp') || name.endsWith('.json'))
      .map((name) => {
        const full = path.resolve(crashDir, name);
        if (!full.startsWith(crashDir + path.sep)) return null;
        const stat = fs.statSync(full);
        return {
          name,
          sizeBytes: stat.size,
          modifiedAt: stat.mtimeMs,
        };
      })
      .filter((item): item is { name: string; sizeBytes: number; modifiedAt: number } => item !== null)
      .sort((a, b) => b.modifiedAt - a.modifiedAt);

    return {
      crashDir,
      count: entries.length,
      latestFiles: entries.slice(0, 10),
    };
  } catch {
    return { crashDir, count: 0, latestFiles: [] };
  }
}
