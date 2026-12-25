import { DriveFile } from '../types/drive';
import { getEffectiveMimeType, getMediaKind } from './format';

export type AutoTagFileKind = 'any' | 'video' | 'image' | 'audio' | 'document';

export interface AutoTagRule {
  id: string;
  name: string;
  enabled: boolean;
  namePattern: string;
  fileKind: AutoTagFileKind;
  minSizeMb?: number;
  applyLabel: string;
  addToMediaBank: boolean;
  createdAt: number;
}

export interface AutoTagMatchResult {
  file: DriveFile;
  matchedRuleIds: string[];
  labelsToAdd: string[];
  shouldAddToMediaBank: boolean;
}

export interface AutoTagEvaluationSummary {
  matches: AutoTagMatchResult[];
  totalFilesMatched: number;
  totalLabelsAdded: number;
  totalBankAdditions: number;
}

const STORAGE_PREFIX = 'drivecut_auto_tag_rules_v1:';
const VALID_KINDS = new Set<AutoTagFileKind>(['any', 'video', 'image', 'audio', 'document']);

export const DEFAULT_STARTER_AUTO_TAG_RULES: ReadonlyArray<Omit<AutoTagRule, 'id' | 'createdAt'>> = [
  {
    name: 'Auto-tag B-Roll videos',
    enabled: true,
    namePattern: 'broll|b-roll|clip',
    fileKind: 'video',
    applyLabel: 'B-Roll',
    addToMediaBank: true,
  },
  {
    name: 'Flag large 4K / raw footage (>100 MB)',
    enabled: true,
    namePattern: '',
    fileKind: 'video',
    minSizeMb: 100,
    applyLabel: 'Heavy Footage',
    addToMediaBank: false,
  },
  {
    name: 'Collect soundtrack audio',
    enabled: false,
    namePattern: 'music|bgm|track|sfx',
    fileKind: 'audio',
    applyLabel: 'Audio Bed',
    addToMediaBank: true,
  },
];

function getStorageKey(userKey?: string): string {
  return `${STORAGE_PREFIX}${(userKey || '').trim() || 'default'}`;
}

export function sanitizeAutoTagRule(raw: unknown): AutoTagRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<AutoTagRule>;
  if (typeof c.id !== 'string' || !c.id.trim()) return null;
  if (typeof c.name !== 'string' || !c.name.trim()) return null;
  const applyLabel = typeof c.applyLabel === 'string' ? c.applyLabel.trim().slice(0, 40) : '';
  if (!applyLabel && !c.addToMediaBank) return null;

  const fileKind: AutoTagFileKind =
    typeof c.fileKind === 'string' && VALID_KINDS.has(c.fileKind as AutoTagFileKind)
      ? (c.fileKind as AutoTagFileKind)
      : 'any';

  const minSizeMb =
    typeof c.minSizeMb === 'number' && Number.isFinite(c.minSizeMb) && c.minSizeMb > 0
      ? Math.min(100_000, Number(c.minSizeMb.toFixed(1)))
      : undefined;

  return {
    id: c.id.trim().slice(0, 80),
    name: c.name.trim().slice(0, 80),
    enabled: Boolean(c.enabled),
    namePattern: typeof c.namePattern === 'string' ? c.namePattern.trim().slice(0, 120) : '',
    fileKind,
    minSizeMb,
    applyLabel,
    addToMediaBank: Boolean(c.addToMediaBank),
    createdAt:
      typeof c.createdAt === 'number' && Number.isFinite(c.createdAt) && c.createdAt > 0
        ? c.createdAt
        : Date.now(),
  };
}

export function loadAutoTagRules(userKey?: string): AutoTagRule[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(getStorageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const rules: AutoTagRule[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const clean = sanitizeAutoTagRule(item);
      if (clean && !seen.has(clean.id)) {
        seen.add(clean.id);
        rules.push(clean);
      }
    }
    return rules;
  } catch {
    return [];
  }
}

export function saveAutoTagRules(userKey: string | undefined, rules: AutoTagRule[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const clean = rules
      .map((r) => sanitizeAutoTagRule(r))
      .filter((r): r is AutoTagRule => r !== null);
    window.localStorage.setItem(getStorageKey(userKey), JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

export function createAutoTagRule(
  input: Omit<AutoTagRule, 'id' | 'createdAt'>
): AutoTagRule {
  const id = `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const sanitized = sanitizeAutoTagRule({
    ...input,
    id,
    createdAt: Date.now(),
  });
  if (!sanitized) {
    throw new Error('Rule requires a name and either a label or Media Bank action.');
  }
  return sanitized;
}

function matchesPattern(fileName: string, pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) return true;
  const lowerName = fileName.toLowerCase();
  const tokens = trimmed
    .split('|')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  return tokens.some((token) => lowerName.includes(token));
}

function matchesFileKind(file: DriveFile, kind: AutoTagFileKind): boolean {
  if (kind === 'any') return true;
  const mime = getEffectiveMimeType(file);
  const mediaKind = getMediaKind(mime);
  if (kind === 'video') return mediaKind === 'video';
  if (kind === 'image') return mediaKind === 'image';
  if (kind === 'audio') return mediaKind === 'audio';
  if (kind === 'document') {
    return (
      mime !== 'application/vnd.google-apps.folder' &&
      mediaKind === null
    );
  }
  return true;
}

/**
 * Evaluates all enabled Auto-Tag Rules against a list of Drive files.
 * Pure, deterministic, and safe against malformed patterns.
 */
export function evaluateAutoTagRules(
  files: ReadonlyArray<DriveFile>,
  rules: ReadonlyArray<AutoTagRule>,
  existingLabelsByFileId?: Record<string, string[]>,
  existingBankIds?: ReadonlySet<string>
): AutoTagEvaluationSummary {
  const activeRules = rules.filter((r) => r.enabled);
  if (activeRules.length === 0 || files.length === 0) {
    return {
      matches: [],
      totalFilesMatched: 0,
      totalLabelsAdded: 0,
      totalBankAdditions: 0,
    };
  }

  const matches: AutoTagMatchResult[] = [];
  let totalLabelsAdded = 0;
  let totalBankAdditions = 0;

  for (const file of files) {
    const mime = getEffectiveMimeType(file);
    if (mime === 'application/vnd.google-apps.folder') continue;

    const sizeBytes = file.size ? Number(file.size) : 0;
    const sizeMb = Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes / (1024 * 1024) : 0;

    const matchedRuleIds: string[] = [];
    const labelSet = new Set<string>();
    const existingLabels = new Set(
      (existingLabelsByFileId?.[file.id] ?? []).map((l) => l.toLowerCase())
    );
    let shouldAddToMediaBank = false;

    for (const rule of activeRules) {
      if (!matchesFileKind(file, rule.fileKind)) continue;
      if (!matchesPattern(file.name, rule.namePattern)) continue;
      if (rule.minSizeMb && sizeMb < rule.minSizeMb) continue;

      matchedRuleIds.push(rule.id);
      if (rule.applyLabel && !existingLabels.has(rule.applyLabel.toLowerCase())) {
        labelSet.add(rule.applyLabel);
      }
      if (
        rule.addToMediaBank &&
        getMediaKind(mime) !== null &&
        !existingBankIds?.has(file.id)
      ) {
        shouldAddToMediaBank = true;
      }
    }

    const labelsToAdd = Array.from(labelSet);
    if (matchedRuleIds.length > 0 && (labelsToAdd.length > 0 || shouldAddToMediaBank)) {
      matches.push({
        file,
        matchedRuleIds,
        labelsToAdd,
        shouldAddToMediaBank,
      });
      totalLabelsAdded += labelsToAdd.length;
      if (shouldAddToMediaBank) totalBankAdditions += 1;
    }
  }

  return {
    matches,
    totalFilesMatched: matches.length,
    totalLabelsAdded,
    totalBankAdditions,
  };
}
