import { DriveFile } from '../types/drive';
import { getEffectiveMimeType, getMediaKind, isFolder } from './format';

export type RenameMode = 'search-replace' | 'sequential' | 'prefix-suffix';
export type RenameCaseTransform = 'keep' | 'lower' | 'upper' | 'slug';
export type RenameOrderMode =
  | 'selection'
  | 'name-asc'
  | 'name-desc'
  | 'modified-asc'
  | 'modified-desc';

export interface BatchRenamePreset {
  id: string;
  label: string;
  pattern: string;
}

export const BATCH_RENAME_PRESETS: BatchRenamePreset[] = [
  { id: 'sequence', label: 'Clip_{n}', pattern: 'Clip_{n}' },
  { id: 'prefix-counter', label: '{n}_{name}', pattern: '{n}_{name}' },
  { id: 'dated-seq', label: '{date}_{name}_{n}', pattern: '{date}_{name}_{n}' },
  { id: 'scene-take', label: 'Scene_{n}_{name}', pattern: 'Scene_{n}_{name}' },
];

export const BATCH_RENAME_TOKENS: Array<{ token: string; description: string }> = [
  { token: '{n}', description: 'Counter' },
  { token: '{name}', description: 'Original name' },
  { token: '{date}', description: 'YYYY-MM-DD' },
  { token: '{type}', description: 'File type' },
];

export interface BatchRenameOptions {
  mode: RenameMode;
  findText: string;
  replaceText: string;
  caseSensitive: boolean;
  pattern: string;
  startNumber: number;
  padDigits: number;
  step?: number;
  caseTransform?: RenameCaseTransform;
  prefix?: string;
  suffix?: string;
  preserveExtension: boolean;
  referenceDate?: string;
  existingSiblings?: Array<Pick<DriveFile, 'id' | 'name'>>;
}

export interface RenameRowPreview {
  file: DriveFile;
  canRename: boolean;
  validName: boolean;
  newName: string;
  changed: boolean;
  hasCollision: boolean;
  collisionReason?: 'duplicate-in-batch' | 'exists-in-folder';
}

export function splitExtension(filename: string): { base: string; ext: string } {
  const lastDot = filename.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === filename.length - 1) {
    return { base: filename, ext: '' };
  }
  return {
    base: filename.slice(0, lastDot),
    ext: filename.slice(lastDot),
  };
}

export function formatRenameCase(
  base: string,
  transform: RenameCaseTransform = 'keep'
): string {
  if (transform === 'lower') return base.toLowerCase();
  if (transform === 'upper') return base.toUpperCase();
  if (transform === 'slug') {
    return base
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }
  return base;
}

export function resolveFileDateToken(
  file: DriveFile,
  fallbackDate?: string
): string {
  if (file.modifiedTime) {
    const parsed = Date.parse(file.modifiedTime);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString().slice(0, 10);
    }
  }
  if (fallbackDate && /^\d{4}-\d{2}-\d{2}$/.test(fallbackDate)) {
    return fallbackDate;
  }
  return new Date().toISOString().slice(0, 10);
}

export function resolveFileTypeToken(file: DriveFile): string {
  if (isFolder(file)) return 'folder';
  const kind = getMediaKind(getEffectiveMimeType(file));
  if (kind) return kind;
  return 'file';
}

export function sortFilesForBatchRename(
  files: DriveFile[],
  order: RenameOrderMode
): DriveFile[] {
  const copy = [...files];
  if (order === 'selection') return copy;

  if (order === 'name-asc' || order === 'name-desc') {
    const dir = order === 'name-asc' ? 1 : -1;
    copy.sort((a, b) =>
      dir * a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    );
    return copy;
  }

  const dir = order === 'modified-asc' ? 1 : -1;
  copy.sort((a, b) => {
    const ta = a.modifiedTime ? Date.parse(a.modifiedTime) : Number.NaN;
    const tb = b.modifiedTime ? Date.parse(b.modifiedTime) : Number.NaN;
    const validA = Number.isFinite(ta);
    const validB = Number.isFinite(tb);
    if (validA && validB && ta !== tb) {
      return dir * (ta - tb);
    }
    if (validA !== validB) {
      return validA ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
  return copy;
}

const PATTERN_TOKEN_REGEX = /\{(n|name|date|type)\}/;

export function computeBatchRenameRows(
  files: DriveFile[],
  options: BatchRenameOptions
): RenameRowPreview[] {
  const {
    mode,
    findText,
    replaceText,
    caseSensitive,
    pattern,
    startNumber,
    padDigits,
    step = 1,
    caseTransform = 'keep',
    prefix = '',
    suffix = '',
    preserveExtension,
    referenceDate,
    existingSiblings = [],
  } = options;

  const safeStart = Math.max(0, Math.floor(Number.isFinite(startNumber) ? startNumber : 1));
  const safeStep = Math.max(1, Math.floor(Number.isFinite(step) ? step : 1));
  const safePad = Math.max(1, Math.min(8, Math.floor(Number.isFinite(padDigits) ? padDigits : 2)));

  const draftRows = files.map((file, idx) => {
    const canRename = file.capabilities?.canRename !== false;
    const { base, ext } =
      preserveExtension && !isFolder(file)
        ? splitExtension(file.name)
        : { base: file.name, ext: '' };

    let newBase = base;

    if (mode === 'search-replace') {
      if (findText.length > 0) {
        if (caseSensitive) {
          newBase = base.split(findText).join(replaceText);
        } else {
          const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          newBase = base.replace(new RegExp(escaped, 'gi'), replaceText);
        }
      }
    } else if (mode === 'prefix-suffix') {
      newBase = `${prefix}${base}${suffix}`;
    } else {
      const seqNum = safeStart + idx * safeStep;
      const padded = String(Math.max(0, seqNum)).padStart(safePad, '0');
      const activePattern = pattern.trim() || '{name}_{n}';
      if (PATTERN_TOKEN_REGEX.test(activePattern)) {
        const dateToken = resolveFileDateToken(file, referenceDate);
        const typeToken = resolveFileTypeToken(file);
        newBase = activePattern
          .replace(/\{n\}/g, padded)
          .replace(/\{name\}/g, base)
          .replace(/\{date\}/g, dateToken)
          .replace(/\{type\}/g, typeToken);
      } else {
        newBase = `${activePattern}_${padded}`;
      }
    }

    const casedBase = formatRenameCase(newBase, caseTransform);
    const candidateName = `${casedBase}${ext}`.trim();
    const validName = candidateName.length > 0 && !/[\\/]/.test(candidateName);
    const resolvedName = validName ? candidateName : file.name;
    const changed = validName && resolvedName !== file.name && canRename;

    return {
      file,
      canRename,
      validName,
      newName: resolvedName,
      changed,
    };
  });

  // Detect intra-batch duplicates and conflicts with unselected sibling files
  const batchIds = new Set(files.map((f) => f.id));
  const externalSiblingNames = new Set(
    existingSiblings
      .filter((sibling) => !batchIds.has(sibling.id))
      .map((sibling) => sibling.name.toLowerCase())
  );

  const targetCounts = new Map<string, number>();
  for (const row of draftRows) {
    const key = row.newName.toLowerCase();
    targetCounts.set(key, (targetCounts.get(key) ?? 0) + 1);
  }

  return draftRows.map((row) => {
    const key = row.newName.toLowerCase();
    if ((targetCounts.get(key) ?? 0) > 1) {
      return {
        ...row,
        hasCollision: true,
        collisionReason: 'duplicate-in-batch',
      };
    }
    if (row.changed && externalSiblingNames.has(key)) {
      return {
        ...row,
        hasCollision: true,
        collisionReason: 'exists-in-folder',
      };
    }
    return {
      ...row,
      hasCollision: false,
    };
  });
}
