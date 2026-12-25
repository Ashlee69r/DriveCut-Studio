import React, { useEffect, useState } from 'react';
import { Check, Plus, Tag, Trash2, X } from 'lucide-react';
import { DriveFile, FolderLabel } from '../types/drive';
import { LABEL_COLOR_PALETTE } from '../lib/folderTags';
import { getEffectiveFileId, isFolder } from '../lib/format';

interface FolderTagModalProps {
  isOpen: boolean;
  folders: DriveFile[]; // empty = Manage Labels mode
  labels: FolderLabel[];
  getFolderLabelIds: (folderId: string) => string[];
  onToggleLabelForFolders: (
    folders: DriveFile[],
    labelId: string,
    assign: boolean
  ) => void;
  onCreateLabel: (name: string, color: string) => FolderLabel;
  onUpdateLabel: (labelId: string, name: string, color: string) => void;
  onDeleteLabel: (labelId: string) => void;
  onClose: () => void;
}

export const FolderTagModal: React.FC<FolderTagModalProps> = ({
  isOpen,
  folders,
  labels,
  getFolderLabelIds,
  onToggleLabelForFolders,
  onCreateLabel,
  onUpdateLabel,
  onDeleteLabel,
  onClose,
}) => {
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(LABEL_COLOR_PALETTE[0].hex);
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setNewName('');
      setEditingLabelId(null);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isAssignMode = folders.length > 0;
  const folderCount = folders.filter(isFolder).length;
  const fileCount = folders.length - folderCount;
  const modalTitle = !isAssignMode
    ? 'Manage Labels'
    : folders.length === 1
      ? `Labels for "${folders[0].name}"`
      : fileCount === 0
        ? `Assign Labels to ${folders.length} Folders`
        : folderCount === 0
          ? `Assign Labels to ${folders.length} Files`
          : `Assign Labels to ${folders.length} Items`;
  const modalSubtitle = !isAssignMode
    ? 'Create, recolor, or remove custom labels.'
    : folders.length > 1
      ? 'Toggle labels below to apply or remove them across all selected items.'
      : 'Assign color-coded labels for fast filtering and navigation.';
  const selectedPreviewNames =
    folders.length > 1
      ? folders.length <= 3
        ? folders.map((f) => f.name).join(', ')
        : `${folders
            .slice(0, 2)
            .map((f) => f.name)
            .join(', ')} +${folders.length - 2} more`
      : null;

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const created = onCreateLabel(trimmed, newColor);
    if (isAssignMode) {
      onToggleLabelForFolders(folders, created.id, true);
    }
    setNewName('');
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLabelId || !editName.trim()) return;
    onUpdateLabel(editingLabelId, editName.trim(), editColor);
    setEditingLabelId(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] dark:bg-slate-950/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="folder-tag-modal-title"
    >
      <div className="flex w-full max-w-md flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-start gap-2.5 min-w-0">
            <Tag className="mt-0.5 h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2
                id="folder-tag-modal-title"
                className="truncate text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                {modalTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{modalSubtitle}</p>
              {selectedPreviewNames && (
                <p
                  className="mt-1 truncate text-[11px] font-medium text-slate-600 dark:text-slate-300"
                  title={folders.map((f) => f.name).join(', ')}
                >
                  Selected: {selectedPreviewNames}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200 shrink-0"
            aria-label="Close label dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Create New Label Form */}
        <form
          onSubmit={handleCreateSubmit}
          className="border-b border-slate-200 bg-slate-50 px-5 py-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-800/50"
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New label name (e.g. Raw Footage)..."
              maxLength={32}
              className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={!newName.trim()}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Create
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Color:</span>
            <div className="flex items-center gap-1.5">
              {LABEL_COLOR_PALETTE.map((swatch) => {
                const selected = newColor === swatch.hex;
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    onClick={() => setNewColor(swatch.hex)}
                    title={swatch.name}
                    aria-label={`Select ${swatch.name} color`}
                    className={`flex h-5 w-5 items-center justify-center rounded-full transition-transform ${
                      selected ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-slate-100 dark:ring-offset-slate-900 scale-110' : ''
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  >
                    {selected && <Check className="h-3 w-3 text-white" />}
                  </button>
                );
              })}
            </div>
          </div>
        </form>

        {/* Labels List */}
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 px-5 py-2 dark:divide-slate-800">
          {labels.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No custom labels yet. Create one above.
            </p>
          ) : (
            labels.map((label) => {
              const assignedCount = isAssignMode
                ? folders.filter((f) =>
                    getFolderLabelIds(getEffectiveFileId(f)).includes(label.id)
                  ).length
                : 0;
              const allAssigned = isAssignMode && assignedCount === folders.length;
              const someAssigned =
                isAssignMode && assignedCount > 0 && assignedCount < folders.length;

              if (editingLabelId === label.id) {
                return (
                  <form
                    key={label.id}
                    onSubmit={handleSaveEdit}
                    className="py-2.5 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        autoFocus
                        maxLength={32}
                        className="flex-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <button
                        type="submit"
                        className="rounded bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingLabelId(null)}
                        className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {LABEL_COLOR_PALETTE.map((swatch) => (
                        <button
                          key={swatch.hex}
                          type="button"
                          onClick={() => setEditColor(swatch.hex)}
                          className={`h-4 w-4 rounded-full ${
                            editColor === swatch.hex
                              ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-slate-100 dark:ring-offset-slate-900'
                              : ''
                          }`}
                          style={{ backgroundColor: swatch.hex }}
                          aria-label={swatch.name}
                        />
                      ))}
                    </div>
                  </form>
                );
              }

              return (
                <div
                  key={label.id}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  {isAssignMode ? (
                    <label className="flex flex-1 cursor-pointer items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={allAssigned}
                        ref={(el) => {
                          if (el) el.indeterminate = someAssigned;
                        }}
                        onChange={(e) =>
                          onToggleLabelForFolders(folders, label.id, e.target.checked)
                        }
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-600 dark:border-slate-600 dark:bg-slate-800"
                      />
                      <Tag
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: label.color }}
                        fill={label.color}
                      />
                      <span className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">
                        {label.name}
                      </span>
                      {someAssigned && (
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                          {assignedCount}/{folders.length}
                        </span>
                      )}
                    </label>
                  ) : (
                    <div className="flex flex-1 items-center gap-2.5 min-w-0">
                      <Tag
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: label.color }}
                        fill={label.color}
                      />
                      <span className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">
                        {label.name}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingLabelId(label.id);
                        setEditName(label.name);
                        setEditColor(label.color);
                      }}
                      className="rounded px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteLabel(label.id)}
                      title="Delete label"
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
