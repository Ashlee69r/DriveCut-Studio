import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  CopyPlus,
  Download,
  Edit3,
  FolderInput,
  FolderPlus,
  History,
  Link2,
  RefreshCw,
  Search,
  Share2,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { ActivityActionType, ActivityLogEntry, ToastItem } from '../types/drive';
import {
  ACTIVITY_ACTION_LABELS,
  buildActivityLogCsv,
  formatActivityCsvFilename,
} from '../lib/activityLog';
import { formatBytes, formatRelativeDate } from '../lib/format';

type ActivityFilterTab =
  | 'all'
  | 'upload'
  | 'transfer'
  | 'rename'
  | 'delete'
  | 'offline-sync'
  | 'organization';

interface ActivityLogViewProps {
  entries: ActivityLogEntry[];
  onClearHistory: () => void;
  onGoToDrive: () => void;
  onOpenUpload: () => void;
  onNotify?: (toast: Omit<ToastItem, 'id'>) => void;
}

const ACTION_META: Record<
  ActivityActionType,
  {
    label: string;
    icon: React.FC<{ className?: string }>;
    textColor: string;
  }
> = {
  upload: {
    label: ACTIVITY_ACTION_LABELS.upload,
    icon: Upload,
    textColor: 'text-blue-700 dark:text-blue-400',
  },
  rename: {
    label: ACTIVITY_ACTION_LABELS.rename,
    icon: Edit3,
    textColor: 'text-indigo-700 dark:text-indigo-400',
  },
  delete: {
    label: ACTIVITY_ACTION_LABELS.delete,
    icon: Trash2,
    textColor: 'text-red-700 dark:text-red-400',
  },
  move: {
    label: ACTIVITY_ACTION_LABELS.move,
    icon: FolderInput,
    textColor: 'text-slate-700 dark:text-slate-300',
  },
  duplicate: {
    label: ACTIVITY_ACTION_LABELS.duplicate,
    icon: CopyPlus,
    textColor: 'text-blue-700 dark:text-blue-400',
  },
  'create-folder': {
    label: ACTIVITY_ACTION_LABELS['create-folder'],
    icon: FolderPlus,
    textColor: 'text-emerald-700 dark:text-emerald-400',
  },
  shortcut: {
    label: ACTIVITY_ACTION_LABELS.shortcut,
    icon: Link2,
    textColor: 'text-slate-700 dark:text-slate-300',
  },
  star: {
    label: ACTIVITY_ACTION_LABELS.star,
    icon: Star,
    textColor: 'text-amber-700 dark:text-amber-400',
  },
  share: {
    label: ACTIVITY_ACTION_LABELS.share,
    icon: Share2,
    textColor: 'text-violet-700 dark:text-violet-400',
  },
  'offline-sync': {
    label: ACTIVITY_ACTION_LABELS['offline-sync'],
    icon: RefreshCw,
    textColor: 'text-teal-700 dark:text-teal-400',
  },
  transfer: {
    label: ACTIVITY_ACTION_LABELS.transfer,
    icon: ArrowLeftRight,
    textColor: 'text-cyan-700 dark:text-cyan-400',
  },
};

function formatExactTimestamp(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ActivityLogView: React.FC<ActivityLogViewProps> = ({
  entries,
  onClearHistory,
  onGoToDrive,
  onOpenUpload,
  onNotify,
}) => {
  const [filterTab, setFilterTab] = useState<ActivityFilterTab>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'error'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const summaryCounts = useMemo(() => {
    let uploads = 0;
    let renames = 0;
    let deletions = 0;
    let offlineSyncs = 0;
    for (const entry of entries) {
      if (entry.action === 'upload') uploads += 1;
      else if (entry.action === 'rename') renames += 1;
      else if (entry.action === 'delete') deletions += 1;
      else if (entry.action === 'offline-sync') offlineSyncs += 1;
    }
    return {
      total: entries.length,
      uploads,
      renames,
      deletions,
      offlineSyncs,
    };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (filterTab === 'upload' && entry.action !== 'upload') return false;
      if (filterTab === 'transfer' && entry.action !== 'transfer') return false;
      if (filterTab === 'rename' && entry.action !== 'rename') return false;
      if (filterTab === 'delete' && entry.action !== 'delete') return false;
      if (filterTab === 'offline-sync' && entry.action !== 'offline-sync') return false;
      if (
        filterTab === 'organization' &&
        !['move', 'duplicate', 'create-folder', 'shortcut', 'star'].includes(entry.action)
      ) {
        return false;
      }

      if (statusFilter !== 'all' && entry.status !== statusFilter) return false;

      if (q) {
        const matchesName = entry.itemName.toLowerCase().includes(q);
        const matchesDetails = (entry.details || '').toLowerCase().includes(q);
        const matchesFolder = (entry.folderName || '').toLowerCase().includes(q);
        if (!matchesName && !matchesDetails && !matchesFolder) return false;
      }

      return true;
    });
  }, [entries, filterTab, statusFilter, searchQuery]);

  const hasActiveFilters =
    filterTab !== 'all' || statusFilter !== 'all' || searchQuery.trim().length > 0;

  const handleExportCsv = (scope: 'filtered' | 'all' = 'filtered') => {
    const targetEntries = scope === 'all' ? entries : filteredEntries;
    if (targetEntries.length === 0) return;

    const csvContent = buildActivityLogCsv(targetEntries, { includeBom: true });
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const filename = formatActivityCsvFilename(
      new Date(),
      scope === 'filtered' && hasActiveFilters ? 'filtered' : undefined
    );
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify?.({
      variant: 'success',
      title: 'Activity Log exported',
      description: `Saved ${targetEntries.length} ${targetEntries.length === 1 ? 'entry' : 'entries'} to ${filename}.`,
    });
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-4">
        <div className="flex items-center gap-3">
          <History className="h-5 w-5 text-blue-600 dark:text-blue-400 shrink-0" />
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Activity Log</h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              History of recent uploads, renames, deletions, and folder actions performed in Google Drive.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasActiveFilters && filteredEntries.length !== entries.length ? (
            <>
              <button
                type="button"
                onClick={() => handleExportCsv('filtered')}
                disabled={filteredEntries.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Export Filtered CSV ({filteredEntries.length})
              </button>
              <button
                type="button"
                onClick={() => handleExportCsv('all')}
                disabled={entries.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Export All CSV ({entries.length})
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => handleExportCsv('all')}
              disabled={entries.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={onClearHistory}
            disabled={entries.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear History
          </button>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
          {[
            { id: 'all', label: 'All Actions' },
            { id: 'upload', label: 'Uploads' },
            { id: 'transfer', label: 'Transfers' },
            { id: 'rename', label: 'Renames' },
            { id: 'delete', label: 'Deletions' },
            { id: 'offline-sync', label: 'Offline Sync' },
            { id: 'organization', label: 'Moves & Folders' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id as ActivityFilterTab)}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filterTab === tab.id
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search filename or folder..."
              className="w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'all' | 'success' | 'error')
            }
            aria-label="Filter by action status"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="success">Completed</option>
            <option value="error">Failed</option>
          </select>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
        {/* Flat Single-Elevation Summary Strip */}
        <div className="grid grid-cols-2 divide-y sm:grid-cols-5 sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="px-5 py-3.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Actions</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {summaryCounts.total}
            </p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Uploads</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {summaryCounts.uploads}
            </p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Renames</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {summaryCounts.renames}
            </p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Deletions</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {summaryCounts.deletions}
            </p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Offline Syncs</p>
            <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
              {summaryCounts.offlineSyncs}
            </p>
          </div>
        </div>

        {/* Empty State or Activity Table */}
        {entries.length === 0 ? (
          <div className="flex h-72 flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
            <History className="mb-3 h-8 w-8 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No Drive activity recorded yet
            </p>
            <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
              File uploads, renames, folder creations, moves, and deletions performed inside DriveCut Studio will appear here automatically.
            </p>
            <div className="mt-4 flex items-center gap-2.5">
              <button
                type="button"
                onClick={onGoToDrive}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Browse My Drive
              </button>
              <button
                type="button"
                onClick={onOpenUpload}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Upload Files
              </button>
            </div>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
            <Search className="mb-3 h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No matching activity entries
            </p>
            <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
              Try adjusting your action filter or clearing the search query.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setFilterTab('all');
                  setStatusFilter('all');
                  setSearchQuery('');
                }}
                className="mt-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/70 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-3 py-2.5">Item</th>
                  <th className="px-3 py-2.5">Details</th>
                  <th className="px-3 py-2.5 text-right">Size</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filteredEntries.map((entry) => {
                  const meta = ACTION_META[entry.action];
                  const Icon = meta.icon;

                  return (
                    <tr
                      key={entry.id}
                      className="h-11 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    >
                      <td className="px-4 py-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-2 text-xs font-semibold ${meta.textColor}`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span>{meta.label}</span>
                        </span>
                      </td>
                      <td className="max-w-xs px-3 py-2">
                        <span
                          className="block truncate font-medium text-slate-900 dark:text-slate-100"
                          title={entry.itemName}
                        >
                          {entry.itemName}
                        </span>
                      </td>
                      <td className="max-w-sm px-3 py-2 text-xs text-slate-600 dark:text-slate-400">
                        <span
                          className="block truncate"
                          title={entry.details || entry.folderName || '—'}
                        >
                          {entry.details || entry.folderName || '—'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {entry.fileSize !== undefined && entry.fileSize > 0
                          ? formatBytes(entry.fileSize)
                          : '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {entry.status === 'success' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span>Completed</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                            <span>Failed</span>
                          </span>
                        )}
                      </td>
                      <td
                        className="px-4 py-2 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap"
                        title={new Date(entry.timestamp).toLocaleString()}
                      >
                        <span>
                          {formatRelativeDate(new Date(entry.timestamp).toISOString())}
                        </span>
                        <span aria-hidden="true" className="mx-1.5 text-slate-300 dark:text-slate-600">
                          ·
                        </span>
                        <span className="text-slate-400 dark:text-slate-500">
                          {formatExactTimestamp(entry.timestamp)}
                        </span>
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
