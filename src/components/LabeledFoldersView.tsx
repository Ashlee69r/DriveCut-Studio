import React, { useMemo, useState } from 'react';
import { File, Folder, FolderOpen, Search, Settings2, Tag, Trash2, WifiOff } from 'lucide-react';
import { FolderLabel, TaggedFolderEntry } from '../types/drive';
import { FOLDER_MIME, formatRelativeDate } from '../lib/format';

interface LabeledFoldersViewProps {
  labels: FolderLabel[];
  taggedFolders: Record<string, TaggedFolderEntry>;
  selectedLabelId: string | 'all';
  isOnline?: boolean;
  onSelectLabelId: (labelId: string | 'all') => void;
  onOpenFolderEntry: (entry: TaggedFolderEntry) => void;
  onRemoveLabelFromEntry: (folderId: string, labelId: string) => void;
  onManageLabels: () => void;
}

export const LabeledFoldersView: React.FC<LabeledFoldersViewProps> = ({
  labels,
  taggedFolders,
  selectedLabelId,
  isOnline = true,
  onSelectLabelId,
  onOpenFolderEntry,
  onRemoveLabelFromEntry,
  onManageLabels,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  const labelMap = useMemo(
    () => new Map(labels.map((l) => [l.id, l])),
    [labels]
  );

  const entries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return Object.values(taggedFolders)
      .filter((entry) => {
        if (entry.labelIds.length === 0) return false;
        const validLabelIds = entry.labelIds.filter((id) => labelMap.has(id));
        if (validLabelIds.length === 0) return false;
        if (selectedLabelId !== 'all' && !validLabelIds.includes(selectedLabelId)) {
          return false;
        }
        if (q && !entry.folderName.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [taggedFolders, labelMap, selectedLabelId, searchQuery]);

  const activeLabel =
    selectedLabelId !== 'all' ? labelMap.get(selectedLabelId) : null;

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-4">
        <div className="flex items-center gap-3">
          {activeLabel ? (
            <Tag
              className="h-5 w-5 shrink-0"
              style={{ color: activeLabel.color }}
              fill={activeLabel.color}
            />
          ) : (
            <Tag className="h-5 w-5 text-blue-600 dark:text-blue-400 shrink-0" />
          )}
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {activeLabel ? `Label: ${activeLabel.name}` : 'All Labeled Folders'}
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Jump directly to categorized folders across My Drive, Shared with me, and Shared Drives.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onManageLabels}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
        >
          <Settings2 className="h-3.5 w-3.5" />
          Manage Labels
        </button>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-3">
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
          <button
            type="button"
            onClick={() => onSelectLabelId('all')}
            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              selectedLabelId === 'all'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            All Labels
          </button>
          {labels.map((label) => (
            <button
              key={label.id}
              type="button"
              onClick={() => onSelectLabelId(label.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedLabelId === label.id
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Tag
                className="h-3 w-3 shrink-0"
                style={{ color: label.color }}
                fill={label.color}
              />
              <span>{label.name}</span>
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter labeled folders..."
            className="w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
          />
        </div>
      </div>

      {/* Folder List */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {!isOnline && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 px-4 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-200">
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
            <span>
              Offline mode — existing folder labels are loaded from local cache. Previously visited folders will open from IndexedDB.
            </span>
          </div>
        )}

        {entries.length === 0 ? (
          <div className="flex h-72 flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
            <Tag className="mb-3 h-8 w-8 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {activeLabel
                ? `No folders tagged "${activeLabel.name}" yet`
                : 'No labeled folders yet'}
            </p>
            <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
              Open My Drive, Shared with me, or Shared Drives and click the tag icon on any folder to assign color-coded labels.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/70 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <th className="px-4 py-2.5">Folder</th>
                  <th className="px-3 py-2.5">Location</th>
                  <th className="px-3 py-2.5">Assigned Labels</th>
                  <th className="px-3 py-2.5">Updated</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {entries.map((entry) => {
                  const assignedLabels = entry.labelIds
                    .map((id) => labelMap.get(id))
                    .filter((l): l is FolderLabel => Boolean(l));

                  const locationLabel =
                    entry.section === 'shared-with-me'
                      ? 'Shared with me'
                      : entry.section === 'shared-drives'
                        ? 'Shared Drive'
                        : 'My Drive';

                  return (
                    <tr
                      key={entry.folderId}
                      className="h-11 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    >
                      <td className="px-4 py-2">
                        <button
                          type="button"
                          onClick={() => onOpenFolderEntry(entry)}
                          className="inline-flex items-center gap-2.5 font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400"
                        >
                          {entry.mimeType && entry.mimeType !== FOLDER_MIME ? (
                            <File className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
                          ) : (
                            <Folder className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                          )}
                          <span className="truncate max-w-xs">{entry.folderName}</span>
                        </button>
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {locationLabel}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                          {assignedLabels.map((lbl, idx) => (
                            <React.Fragment key={lbl.id}>
                              {idx > 0 && (
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                  ·
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                <Tag
                                  className="h-3 w-3 shrink-0"
                                  style={{ color: lbl.color }}
                                  fill={lbl.color}
                                />
                                <span>{lbl.name}</span>
                              </span>
                            </React.Fragment>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatRelativeDate(new Date(entry.updatedAt).toISOString())}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenFolderEntry(entry)}
                            className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                            Open
                          </button>
                          {selectedLabelId !== 'all' && (
                            <button
                              type="button"
                              onClick={() =>
                                onRemoveLabelFromEntry(entry.folderId, selectedLabelId)
                              }
                              title="Remove this label from folder"
                              className="rounded p-1.5 text-slate-400 dark:text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
