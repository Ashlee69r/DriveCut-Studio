import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Edit3,
  Loader2,
  X,
} from 'lucide-react';
import { DriveFile } from '../types/drive';
import { renameFile } from '../lib/driveApi';
import {
  BATCH_RENAME_PRESETS,
  BATCH_RENAME_TOKENS,
  computeBatchRenameRows,
  RenameCaseTransform,
  RenameMode,
  RenameOrderMode,
  sortFilesForBatchRename,
} from '../lib/batchRename';

export interface RenameRecord {
  id: string;
  oldName: string;
  newName: string;
}

interface BatchRenameModalProps {
  isOpen: boolean;
  files: DriveFile[];
  existingSiblings?: Array<Pick<DriveFile, 'id' | 'name'>>;
  defaultMode?: RenameMode;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onRenamed: (updatedFiles: DriveFile[], renameRecords: RenameRecord[]) => void;
  onLogError?: (file: DriveFile, errorMessage: string) => void;
  onSessionExpired?: (message: string) => void;
}

export const BatchRenameModal: React.FC<BatchRenameModalProps> = ({
  isOpen,
  files,
  existingSiblings,
  defaultMode = 'prefix-suffix',
  title = 'Batch Rename Media Assets',
  subtitle,
  onClose,
  onRenamed,
  onLogError,
  onSessionExpired,
}) => {
  const patternInputRef = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<RenameMode>(defaultMode);

  // Prefix & suffix state
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');

  // Search & replace state
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);

  // Naming pattern & incrementing counter state
  const [pattern, setPattern] = useState('Clip_{n}');
  const [startNumber, setStartNumber] = useState(1);
  const [step, setStep] = useState(1);
  const [padDigits, setPadDigits] = useState(2);
  const [caseTransform, setCaseTransform] = useState<RenameCaseTransform>('keep');
  const [orderMode, setOrderMode] = useState<RenameOrderMode>('selection');
  const [manualOrderIds, setManualOrderIds] = useState<string[]>([]);

  // Shared option
  const [preserveExtension, setPreserveExtension] = useState(true);

  // Execution state
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{
    completed: number;
    total: number;
    currentText: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || running) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, running, onClose]);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setProgress(null);
      setOrderMode('selection');
      setManualOrderIds(files.map((f) => f.id));
    }
  }, [isOpen, files]);

  const orderedFiles = useMemo(() => {
    if (manualOrderIds.length === 0) {
      return sortFilesForBatchRename(files, orderMode);
    }
    const byId = new Map(files.map((f) => [f.id, f]));
    const resolved: DriveFile[] = [];
    for (const id of manualOrderIds) {
      const item = byId.get(id);
      if (item) {
        resolved.push(item);
        byId.delete(id);
      }
    }
    for (const remaining of byId.values()) {
      resolved.push(remaining);
    }
    return resolved;
  }, [files, manualOrderIds, orderMode]);

  const handleOrderModeChange = (nextOrder: RenameOrderMode) => {
    setOrderMode(nextOrder);
    setManualOrderIds(sortFilesForBatchRename(files, nextOrder).map((f) => f.id));
  };

  const handleMoveItemOrder = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= orderedFiles.length) return;
    const nextIds = orderedFiles.map((f) => f.id);
    const [moved] = nextIds.splice(index, 1);
    nextIds.splice(targetIdx, 0, moved);
    setManualOrderIds(nextIds);
  };

  const handleInsertToken = (token: string) => {
    const input = patternInputRef.current;
    if (!input) {
      setPattern((prev) => `${prev}${token}`);
      return;
    }
    const start = input.selectionStart ?? pattern.length;
    const end = input.selectionEnd ?? pattern.length;
    const nextValue = `${pattern.slice(0, start)}${token}${pattern.slice(end)}`;
    setPattern(nextValue);
    window.requestAnimationFrame(() => {
      input.focus();
      const cursor = start + token.length;
      input.setSelectionRange(cursor, cursor);
    });
  };

  const previewRows = useMemo(
    () =>
      computeBatchRenameRows(orderedFiles, {
        mode,
        findText,
        replaceText,
        caseSensitive,
        pattern,
        startNumber,
        step,
        padDigits,
        caseTransform,
        prefix,
        suffix,
        preserveExtension,
        existingSiblings,
      }),
    [
      orderedFiles,
      mode,
      findText,
      replaceText,
      caseSensitive,
      pattern,
      startNumber,
      step,
      padDigits,
      caseTransform,
      prefix,
      suffix,
      preserveExtension,
      existingSiblings,
    ]
  );

  const actionableRows = useMemo(
    () => previewRows.filter((r) => r.changed),
    [previewRows]
  );

  const collisionRows = useMemo(
    () => previewRows.filter((r) => r.hasCollision),
    [previewRows]
  );

  const invalidRows = useMemo(
    () => previewRows.filter((r) => !r.validName && r.canRename),
    [previewRows]
  );

  const canConfirm =
    !running &&
    actionableRows.length > 0 &&
    collisionRows.length === 0 &&
    invalidRows.length === 0;

  if (!isOpen) return null;

  const handleConfirmRename = async () => {
    if (!canConfirm) return;
    setRunning(true);
    setError(null);
    const updated: DriveFile[] = [];
    const renameRecords: RenameRecord[] = [];
    const total = actionableRows.length;

    setProgress({
      completed: 0,
      total,
      currentText: `Renaming 1/${total}: ${actionableRows[0].file.name} → ${actionableRows[0].newName}`,
    });

    try {
      for (let i = 0; i < total; i++) {
        const row = actionableRows[i];
        setProgress({
          completed: i,
          total,
          currentText: `Renaming ${i + 1}/${total}: ${row.file.name} → ${row.newName}`,
        });
        try {
          const res = await renameFile(row.file.id, row.newName);
          updated.push(res);
          renameRecords.push({
            id: row.file.id,
            oldName: row.file.name,
            newName: row.newName,
          });
          setProgress({
            completed: i + 1,
            total,
            currentText: `Renamed ${i + 1}/${total}: ${row.newName}`,
          });
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Failed to rename one or more files in Google Drive.';
          onLogError?.(row.file, msg);
          if (err instanceof Error && err.name === 'DriveAuthError') {
            onSessionExpired?.(msg);
          }
          throw err;
        }
      }
      onRenamed(updated, renameRecords);
      onClose();
    } catch (err) {
      if (updated.length > 0) {
        onRenamed(updated, renameRecords);
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to rename one or more files in Google Drive.'
      );
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const progressPercent =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] dark:bg-slate-950/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-rename-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Edit3 className="h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
            <div>
              <h2
                id="batch-rename-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                {title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {subtitle ||
                  `Review changes to ${files.length} selected item${
                    files.length === 1 ? '' : 's'
                  } before updating filenames in Google Drive.`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Close batch rename modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switcher & Rules */}
        <div className="border-b border-slate-200 bg-slate-50 px-6 py-4 space-y-4 dark:border-slate-800 dark:bg-slate-800/50">
          <div
            role="tablist"
            aria-label="Rename mode"
            className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'prefix-suffix'}
              data-testid="rename-mode-prefix-suffix"
              disabled={running}
              onClick={() => setMode('prefix-suffix')}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'prefix-suffix'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Prefix / Suffix
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'sequential'}
              data-testid="rename-mode-sequential"
              disabled={running}
              onClick={() => setMode('sequential')}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'sequential'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Pattern &amp; Counter
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'search-replace'}
              data-testid="rename-mode-search-replace"
              disabled={running}
              onClick={() => setMode('search-replace')}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'search-replace'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Search &amp; Replace
            </button>
          </div>

          {mode === 'prefix-suffix' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="batch-rename-prefix"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Prefix (added before name)
                </label>
                <input
                  id="batch-rename-prefix"
                  type="text"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                  disabled={running}
                  placeholder="e.g. 2026_Final_"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
              <div>
                <label
                  htmlFor="batch-rename-suffix"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Suffix (added before extension)
                </label>
                <input
                  id="batch-rename-suffix"
                  type="text"
                  value={suffix}
                  onChange={(e) => setSuffix(e.target.value)}
                  disabled={running}
                  placeholder="e.g. _v2 or _approved"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
            </div>
          ) : mode === 'search-replace' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="batch-rename-find"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Find text
                </label>
                <input
                  id="batch-rename-find"
                  type="text"
                  value={findText}
                  onChange={(e) => setFindText(e.target.value)}
                  disabled={running}
                  placeholder="e.g. IMG_ or raw_"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
              <div>
                <label
                  htmlFor="batch-rename-replace"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Replace with
                </label>
                <input
                  id="batch-rename-replace"
                  type="text"
                  value={replaceText}
                  onChange={(e) => setReplaceText(e.target.value)}
                  disabled={running}
                  placeholder="Leave blank to remove"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="batch-rename-pattern"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Naming Pattern
                  </label>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                      Insert:
                    </span>
                    {BATCH_RENAME_TOKENS.map((item) => (
                      <button
                        key={item.token}
                        type="button"
                        disabled={running}
                        title={`Insert ${item.description}`}
                        onClick={() => handleInsertToken(item.token)}
                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-700 hover:border-blue-400 hover:text-blue-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-500 dark:hover:text-blue-300 whitespace-nowrap shrink-0"
                      >
                        {item.token}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  ref={patternInputRef}
                  id="batch-rename-pattern"
                  data-testid="batch-rename-pattern-input"
                  type="text"
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                  disabled={running}
                  placeholder="Clip_{n}"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Presets:
                  </span>
                  {BATCH_RENAME_PRESETS.map((preset) => {
                    const isActive = pattern === preset.pattern;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={running}
                        data-testid={`rename-preset-${preset.id}`}
                        onClick={() => setPattern(preset.pattern)}
                        className={`rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                          isActive
                            ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label
                    htmlFor="batch-rename-start"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Start at
                  </label>
                  <input
                    id="batch-rename-start"
                    data-testid="batch-rename-start-input"
                    type="number"
                    min={0}
                    value={startNumber}
                    onChange={(e) => setStartNumber(Math.max(0, Number(e.target.value)))}
                    disabled={running}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="batch-rename-step"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Increment by
                  </label>
                  <input
                    id="batch-rename-step"
                    data-testid="batch-rename-step-input"
                    type="number"
                    min={1}
                    value={step}
                    onChange={(e) => setStep(Math.max(1, Number(e.target.value)))}
                    disabled={running}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="batch-rename-pad"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Zero padding
                  </label>
                  <select
                    id="batch-rename-pad"
                    data-testid="batch-rename-pad-select"
                    value={padDigits}
                    onChange={(e) => setPadDigits(Number(e.target.value))}
                    disabled={running}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value={1}>1 digit (1, 2)</option>
                    <option value={2}>2 digits (01, 02)</option>
                    <option value={3}>3 digits (001, 002)</option>
                    <option value={4}>4 digits (0001, 0002)</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="batch-rename-case"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Casing
                  </label>
                  <select
                    id="batch-rename-case"
                    data-testid="batch-rename-case-select"
                    value={caseTransform}
                    onChange={(e) =>
                      setCaseTransform(e.target.value as RenameCaseTransform)
                    }
                    disabled={running}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="keep">Keep original</option>
                    <option value="lower">lowercase</option>
                    <option value="upper">UPPERCASE</option>
                    <option value="slug">kebab-slug</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700 dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-5">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={preserveExtension}
                  onChange={(e) => setPreserveExtension(e.target.checked)}
                  disabled={running}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600 dark:border-slate-600 dark:bg-slate-800"
                />
                Preserve file extension (.mp4, .png, etc.)
              </label>
              {mode === 'search-replace' && (
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={caseSensitive}
                    onChange={(e) => setCaseSensitive(e.target.checked)}
                    disabled={running}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600 dark:border-slate-600 dark:bg-slate-800"
                  />
                  Case sensitive
                </label>
              )}
            </div>

            {mode === 'sequential' && files.length > 1 && (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="batch-rename-order"
                  className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap"
                >
                  Counter order:
                </label>
                <select
                  id="batch-rename-order"
                  data-testid="batch-rename-order-select"
                  value={orderMode}
                  onChange={(e) =>
                    handleOrderModeChange(e.target.value as RenameOrderMode)
                  }
                  disabled={running}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="selection">Selection order</option>
                  <option value="name-asc">Name (A → Z)</option>
                  <option value="name-desc">Name (Z → A)</option>
                  <option value="modified-asc">Modified (Oldest first)</option>
                  <option value="modified-desc">Modified (Newest first)</option>
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Live Preview List */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {error && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {collisionRows.length > 0 && (
            <div
              role="alert"
              data-testid="batch-rename-collision-warning"
              className="mb-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                {collisionRows.length} filename collision
                {collisionRows.length === 1 ? '' : 's'} detected. Include{' '}
                <code className="font-mono font-semibold">{'{n}'}</code> or adjust the
                counter so every file receives a unique name.
              </span>
            </div>
          )}

          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Filename Preview
            </span>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {actionableRows.length} of {orderedFiles.length} will change
            </span>
          </div>

          <div
            data-testid="batch-rename-preview-list"
            className="max-h-60 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100 dark:border-slate-800 dark:divide-slate-800"
          >
            {previewRows.map((row, idx) => (
              <div
                key={row.file.id}
                data-testid={`batch-rename-row-${row.file.id}`}
                className="grid grid-cols-12 items-center gap-2 px-3 py-2 text-xs"
              >
                <div className="col-span-5 flex min-w-0 items-center gap-1.5">
                  {mode === 'sequential' && orderedFiles.length > 1 && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        disabled={running || idx === 0}
                        onClick={() => handleMoveItemOrder(idx, -1)}
                        aria-label={`Move ${row.file.name} earlier in sequence`}
                        title="Move up in counter sequence"
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={running || idx === orderedFiles.length - 1}
                        onClick={() => handleMoveItemOrder(idx, 1)}
                        aria-label={`Move ${row.file.name} later in sequence`}
                        title="Move down in counter sequence"
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                  <span
                    className="truncate text-slate-600 dark:text-slate-300"
                    title={row.file.name}
                  >
                    {row.file.name}
                  </span>
                </div>
                <div className="col-span-1 flex justify-center text-slate-400 dark:text-slate-500">
                  <ArrowRight className="h-3.5 w-3.5" />
                </div>
                <div className="col-span-6 flex min-w-0 items-center justify-between gap-2">
                  <span
                    className={`truncate font-medium ${
                      !row.canRename
                        ? 'text-amber-700 dark:text-amber-400'
                        : row.hasCollision || !row.validName
                          ? 'text-red-700 dark:text-red-400'
                          : row.changed
                            ? 'text-blue-700 dark:text-blue-400'
                            : 'text-slate-400 dark:text-slate-500'
                    }`}
                    title={row.newName}
                  >
                    {!row.canRename
                      ? 'Read-only (no rename permission)'
                      : !row.validName
                        ? 'Invalid filename'
                        : row.changed || row.hasCollision
                          ? row.newName
                          : 'Unchanged'}
                  </span>
                  {row.hasCollision && (
                    <span className="shrink-0 text-[11px] font-medium text-red-700 dark:text-red-400 whitespace-nowrap">
                      {row.collisionReason === 'exists-in-folder'
                        ? 'Already exists'
                        : 'Duplicate'}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {running && progress && (
            <div
              data-testid="batch-rename-progress"
              className="mt-3 space-y-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2.5 dark:border-blue-900/70 dark:bg-blue-950/40"
            >
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-blue-800 dark:text-blue-300">
                <span className="flex min-w-0 items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  <span className="truncate">{progress.currentText}</span>
                </span>
                <span className="shrink-0 font-mono tabular-nums">
                  {progress.completed}/{progress.total} ({progressPercent}%)
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Batch rename progress"
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.completed}
                className="h-1.5 w-full overflow-hidden rounded-full bg-blue-200/80 dark:bg-blue-900/60"
              >
                <div
                  className="h-full rounded-full bg-blue-600 transition-all duration-150 dark:bg-blue-400"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirmRename}
            disabled={!canConfirm}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {running
              ? 'Renaming...'
              : `Confirm & Rename ${actionableRows.length} File${
                  actionableRows.length === 1 ? '' : 's'
                }`}
          </button>
        </div>
      </div>
    </div>
  );
};
