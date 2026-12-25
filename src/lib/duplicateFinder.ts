import { DriveFile } from '../types/drive';
import { isFolder, isShortcut } from './format';

export type DuplicateMatchReason = 'hash' | 'name';

export type DuplicateSourceOrigin =
  | 'media-bank'
  | 'my-drive'
  | 'shared-drive'
  | 'linked-account'
  | 'trash';

export interface DuplicateFileProvenance {
  fileId: string;
  origins: DuplicateSourceOrigin[];
  folderName: string;
  inMediaBank: boolean;
  accountId?: string;
  accountEmail?: string;
  driveName?: string;
}

export interface DuplicateFileGroup {
  key: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number;
  reclaimableBytes: number;
  matchReason: DuplicateMatchReason;
  hashLabel?: string;
  hashAlgorithm?: 'md5' | 'sha256';
  md5Checksum?: string;
  hasTrashedFiles: boolean;
  hasActiveFiles: boolean;
  hasMediaBankFiles: boolean;
  files: DriveFile[];
}

export interface DuplicateScanReport {
  scannedCount: number;
  groupCount: number;
  hashGroupCount: number;
  hashMatchGroupCount: number;
  md5GroupCount: number;
  nameGroupCount: number;
  nameMatchGroupCount: number;
  totalDuplicateFiles: number;
  reclaimableBytes: number;
  totalReclaimableBytes: number;
  groups: DuplicateFileGroup[];
}

export interface FindDuplicatesOptions {
  /** Include trashed files so duplicates across Trash and My Drive are detected (default: true). */
  includeTrashed?: boolean;
  /** Optional set of file IDs currently pinned in the Media Bank. */
  mediaBankFileIds?: ReadonlySet<string>;
}

export interface DuplicateComparisonPair {
  primaryFile: DriveFile;
  candidateFile: DriveFile;
  candidateIndex: number;
  candidates: DriveFile[];
  primaryProvenance?: DuplicateFileProvenance;
  candidateProvenance?: DuplicateFileProvenance;
  md5Match: boolean;
  sharedMd5?: string;
  sameSize: boolean;
  sameName: boolean;
  sameFolder: boolean;
  differences: string[];
}

/**
 * Strips common Drive copy suffixes like "Copy of ", " (1)", " (2)" before
 * comparing filenames so visually identical uploads can be grouped.
 */
export function normalizeDuplicateName(name: string): string {
  let clean = name.trim().toLowerCase();
  clean = clean.replace(/^copy of\s+/i, '');
  const lastDot = clean.lastIndexOf('.');
  if (lastDot > 0) {
    const base = clean.slice(0, lastDot).replace(/\s*\(\d+\)\s*$/, '').trim();
    const ext = clean.slice(lastDot);
    return `${base}${ext}`;
  }
  return clean.replace(/\s*\(\d+\)\s*$/, '').trim();
}

export function formatShortMd5(hash?: string): string {
  if (!hash) return '—';
  const trimmed = hash.trim();
  if (trimmed.length <= 16) return trimmed;
  return `${trimmed.slice(0, 8)}…${trimmed.slice(-8)}`;
}

function getFileHashInfo(
  file: DriveFile
): { key: string; label: string; algorithm: 'md5' | 'sha256'; md5?: string } | null {
  const md5 = file.md5Checksum?.trim().toLowerCase();
  if (md5) {
    return { key: `md5:${md5}`, label: md5, algorithm: 'md5', md5 };
  }
  const sha256 = file.sha256Checksum?.trim().toLowerCase();
  if (sha256) {
    return { key: `sha256:${sha256}`, label: sha256, algorithm: 'sha256' };
  }
  return null;
}

function sortDuplicateGroupFiles(
  files: DriveFile[],
  mediaBankFileIds?: ReadonlySet<string>
): DriveFile[] {
  // Keep active non-trashed copies before trashed copies; prefer Media Bank items & earliest modified
  return [...files].sort((a, b) => {
    const aTrashed = a.trashed ? 1 : 0;
    const bTrashed = b.trashed ? 1 : 0;
    if (aTrashed !== bTrashed) return aTrashed - bTrashed;

    if (mediaBankFileIds && mediaBankFileIds.size > 0) {
      const aInBank = mediaBankFileIds.has(a.id) ? 0 : 1;
      const bInBank = mediaBankFileIds.has(b.id) ? 0 : 1;
      if (aInBank !== bInBank) return aInBank - bInBank;
    }

    const aTime = a.modifiedTime ? new Date(a.modifiedTime).getTime() : 0;
    const bTime = b.modifiedTime ? new Date(b.modifiedTime).getTime() : 0;
    return aTime - bTime;
  });
}

function buildGroup(
  key: string,
  list: DriveFile[],
  matchReason: DuplicateMatchReason,
  hashInfo?: { label: string; algorithm: 'md5' | 'sha256'; md5?: string },
  mediaBankFileIds?: ReadonlySet<string>
): DuplicateFileGroup {
  const sorted = sortDuplicateGroupFiles(list, mediaBankFileIds);
  const sizeBytes = Number(sorted[0].size || 0);
  const reclaimable = sorted
    .slice(1)
    .reduce((sum, f) => sum + (Number(f.size || 0) || 0), 0);
  const hasTrashedFiles = sorted.some((f) => Boolean(f.trashed));
  const hasActiveFiles = sorted.some((f) => !f.trashed);
  const hasMediaBankFiles = Boolean(
    mediaBankFileIds && sorted.some((f) => mediaBankFileIds.has(f.id))
  );
  const md5Checksum =
    hashInfo?.md5 || sorted.find((f) => f.md5Checksum)?.md5Checksum?.trim().toLowerCase();

  return {
    key,
    displayName: sorted[0].name,
    mimeType: sorted[0].mimeType,
    sizeBytes,
    reclaimableBytes: reclaimable,
    matchReason,
    hashLabel: hashInfo?.label,
    hashAlgorithm: hashInfo?.algorithm,
    md5Checksum,
    hasTrashedFiles,
    hasActiveFiles,
    hasMediaBankFiles,
    files: sorted,
  };
}

/**
 * Scans Drive & Media Bank files for likely duplicate copies using a 2-phase strategy:
 * 1) Exact content hash matching (`md5Checksum` prioritized, then `sha256Checksum`) — catches renamed duplicates across Media Bank, connected folders, and Trash.
 * 2) Normalized name + MIME type matching — catches copies without identical hashes (even across slightly different re-saved sizes).
 *
 * Folders, shortcuts, and 0-byte Google Docs placeholders are skipped.
 */
export function findDuplicateFiles(
  files: DriveFile[],
  options: FindDuplicatesOptions = {}
): DuplicateScanReport {
  const includeTrashed = options.includeTrashed ?? true;
  const mediaBankFileIds = options.mediaBankFileIds;
  const dedupedById = new Map<string, DriveFile>();

  for (const file of files) {
    if (isFolder(file) || isShortcut(file)) continue;
    if (!includeTrashed && file.trashed) continue;
    const sizeBytes = Number(file.size || 0);
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) continue;

    const existing = dedupedById.get(file.id);
    if (!existing) {
      dedupedById.set(file.id, file);
    } else {
      // Merge richer Drive metadata (e.g. md5Checksum, parents, thumbnailLink) when a file appears in both Media Bank and Drive
      dedupedById.set(file.id, {
        ...existing,
        ...file,
        md5Checksum: file.md5Checksum || existing.md5Checksum,
        sha256Checksum: file.sha256Checksum || existing.sha256Checksum,
        thumbnailLink: file.thumbnailLink || existing.thumbnailLink,
        parents: file.parents && file.parents.length > 0 ? file.parents : existing.parents,
        trashed: Boolean(file.trashed || existing.trashed),
      });
    }
  }

  const eligible = Array.from(dedupedById.values());

  // Phase 1: Exact content hash grouping (catches identical MD5 / SHA-256 files even if renamed)
  const hashBuckets = new Map<
    string,
    { label: string; algorithm: 'md5' | 'sha256'; md5?: string; files: DriveFile[] }
  >();
  for (const file of eligible) {
    const hash = getFileHashInfo(file);
    if (!hash) continue;
    const bucket = hashBuckets.get(hash.key);
    if (bucket) {
      bucket.files.push(file);
    } else {
      hashBuckets.set(hash.key, {
        label: hash.label,
        algorithm: hash.algorithm,
        md5: hash.md5,
        files: [file],
      });
    }
  }

  const groups: DuplicateFileGroup[] = [];
  const groupedIds = new Set<string>();
  let totalDuplicateFiles = 0;
  let reclaimableBytes = 0;
  let hashGroupCount = 0;
  let md5GroupCount = 0;
  let nameGroupCount = 0;

  for (const [key, bucket] of hashBuckets.entries()) {
    if (bucket.files.length < 2) continue;
    const group = buildGroup(
      key,
      bucket.files,
      'hash',
      { label: bucket.label, algorithm: bucket.algorithm, md5: bucket.md5 },
      mediaBankFileIds
    );
    groups.push(group);
    hashGroupCount += 1;
    if (bucket.algorithm === 'md5') {
      md5GroupCount += 1;
    }
    totalDuplicateFiles += group.files.length - 1;
    reclaimableBytes += group.reclaimableBytes;
    for (const f of group.files) {
      groupedIds.add(f.id);
    }
  }

  // Phase 2: Normalized filename + mimeType grouping for remaining files
  const nameBuckets = new Map<string, DriveFile[]>();
  for (const file of eligible) {
    if (groupedIds.has(file.id)) continue;
    const normName = normalizeDuplicateName(file.name);
    const key = `name:${normName}::${file.mimeType}`;
    const bucket = nameBuckets.get(key);
    if (bucket) {
      bucket.push(file);
    } else {
      nameBuckets.set(key, [file]);
    }
  }

  for (const [key, list] of nameBuckets.entries()) {
    if (list.length < 2) continue;
    const group = buildGroup(key, list, 'name', undefined, mediaBankFileIds);
    groups.push(group);
    nameGroupCount += 1;
    totalDuplicateFiles += group.files.length - 1;
    reclaimableBytes += group.reclaimableBytes;
  }

  // Sort groups by highest reclaimable storage first, with hash matches breaking ties
  groups.sort((a, b) => {
    if (b.reclaimableBytes !== a.reclaimableBytes) {
      return b.reclaimableBytes - a.reclaimableBytes;
    }
    if (a.matchReason !== b.matchReason) {
      return a.matchReason === 'hash' ? -1 : 1;
    }
    return a.displayName.localeCompare(b.displayName);
  });

  return {
    scannedCount: eligible.length,
    groupCount: groups.length,
    hashGroupCount,
    hashMatchGroupCount: hashGroupCount,
    md5GroupCount,
    nameGroupCount,
    nameMatchGroupCount: nameGroupCount,
    totalDuplicateFiles,
    reclaimableBytes,
    totalReclaimableBytes: reclaimableBytes,
    groups,
  };
}

export function buildDuplicateComparisonPair(
  group: DuplicateFileGroup,
  keepFileId?: string,
  compareFileId?: string,
  provenanceById?: Record<string, DuplicateFileProvenance>
): DuplicateComparisonPair | null {
  if (group.files.length < 2) return null;

  const primaryFile =
    (keepFileId ? group.files.find((f) => f.id === keepFileId) : undefined) ||
    group.files[0];

  const candidates = group.files.filter((f) => f.id !== primaryFile.id);
  if (candidates.length === 0) return null;

  const candidateIndex = compareFileId
    ? Math.max(
        0,
        candidates.findIndex((f) => f.id === compareFileId)
      )
    : 0;
  const candidateFile = candidates[candidateIndex] || candidates[0];

  const primaryProvenance = provenanceById?.[primaryFile.id];
  const candidateProvenance = provenanceById?.[candidateFile.id];

  const primaryMd5 = primaryFile.md5Checksum?.trim().toLowerCase();
  const candidateMd5 = candidateFile.md5Checksum?.trim().toLowerCase();
  const md5Match = Boolean(primaryMd5 && candidateMd5 && primaryMd5 === candidateMd5);
  const sharedMd5 = md5Match ? primaryMd5 : undefined;

  const sameSize = Number(primaryFile.size || 0) === Number(candidateFile.size || 0);
  const sameName = primaryFile.name === candidateFile.name;
  const primaryLoc = primaryProvenance?.folderName || (primaryFile.trashed ? 'Drive Trash' : 'My Drive');
  const candidateLoc =
    candidateProvenance?.folderName || (candidateFile.trashed ? 'Drive Trash' : 'My Drive');
  const sameFolder = primaryLoc === candidateLoc && Boolean(primaryFile.trashed) === Boolean(candidateFile.trashed);

  const differences: string[] = [];
  if (!sameName) differences.push('Different filename');
  if (!sameFolder) differences.push('Different folder / location');
  if (Boolean(primaryProvenance?.inMediaBank) !== Boolean(candidateProvenance?.inMediaBank)) {
    differences.push('Media Bank status differs');
  }
  if (
    primaryProvenance?.accountEmail &&
    candidateProvenance?.accountEmail &&
    primaryProvenance.accountEmail !== candidateProvenance.accountEmail
  ) {
    differences.push('Different Google account');
  }
  if ((primaryFile.modifiedTime || '') !== (candidateFile.modifiedTime || '')) {
    differences.push('Different modified date');
  }

  return {
    primaryFile,
    candidateFile,
    candidateIndex,
    candidates,
    primaryProvenance,
    candidateProvenance,
    md5Match,
    sharedMd5,
    sameSize,
    sameName,
    sameFolder,
    differences,
  };
}

export function formatProvenanceSummary(
  file: DriveFile,
  provenance?: DuplicateFileProvenance
): string {
  const parts: string[] = [];
  if (provenance?.inMediaBank) {
    parts.push('Media Bank');
  }
  if (provenance?.accountEmail && provenance.origins.includes('linked-account')) {
    parts.push(provenance.accountEmail);
  }
  if (file.trashed) {
    parts.push('Drive Trash');
  } else if (provenance?.driveName) {
    parts.push(`${provenance.driveName} / ${provenance.folderName}`);
  } else if (provenance?.folderName) {
    parts.push(provenance.folderName);
  } else if (!provenance?.inMediaBank) {
    parts.push('My Drive');
  }
  return parts.join(' · ');
}
