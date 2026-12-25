import React, { useEffect, useState } from 'react';
import { ChevronRight, Folder, FolderPlus, HardDrive, Loader2, Users, X } from 'lucide-react';
import { BreadcrumbItem, DriveFile, SharedDrive } from '../types/drive';
import { createFolder, listDriveFiles, listSharedDrives } from '../lib/driveApi';
import { FOLDER_MIME } from '../lib/format';
import { escapeDriveQueryLiteral } from '../lib/globalSearchFilters';

import {
  getCachedSubfolders,
  getSharedDrivesCache,
  indexFoldersCache,
  isNetworkOfflineError,
  saveSharedDrivesCache,
} from '../lib/driveCache';

interface FolderPickerModalProps {
  isOpen: boolean;
  title: string;
  confirmLabel: string;
  userCacheKey?: string;
  isOnline?: boolean;
  onClose: () => void;
  onSelect: (folder: { id: string; name: string; driveId?: string }) => void;
}

export const FolderPickerModal: React.FC<FolderPickerModalProps> = ({
  isOpen,
  title,
  confirmLabel,
  userCacheKey = 'default',
  isOnline = true,
  onClose,
  onSelect,
}) => {
  const [rootScope, setRootScope] = useState<'my-drive' | 'shared-drives'>('my-drive');
  const [sharedDrives, setSharedDrives] = useState<SharedDrive[]>([]);
  const [activeDrive, setActiveDrive] = useState<SharedDrive | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'My Drive' },
  ]);
  const [folders, setFolders] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creatingName, setCreatingName] = useState('');
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [creatingBusy, setCreatingBusy] = useState(false);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1];

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    loadFolders('root', undefined);
    if (!isOnline) {
      getSharedDrivesCache(userCacheKey).then((cached) => {
        setSharedDrives(cached?.drives || []);
      });
      return;
    }
    listSharedDrives()
      .then((drives) => {
        setSharedDrives(drives);
        void saveSharedDrivesCache(userCacheKey, drives);
      })
      .catch(async () => {
        const cached = await getSharedDrivesCache(userCacheKey);
        setSharedDrives(cached?.drives || []);
      });
  }, [isOpen, isOnline, userCacheKey]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const loadFolders = async (parentId: string, driveId?: string) => {
    setLoading(true);
    setError(null);
    try {
      if (!isOnline) {
        const cached = await getCachedSubfolders(userCacheKey, parentId, driveId);
        setFolders(cached);
        return;
      }

      const q =
        driveId && parentId === driveId
          ? `mimeType = '${FOLDER_MIME}' and trashed = false and '${escapeDriveQueryLiteral(driveId)}' in parents`
          : `mimeType = '${FOLDER_MIME}' and trashed = false and '${escapeDriveQueryLiteral(parentId)}' in parents`;

      const res = await listDriveFiles({
        query: q,
        orderBy: 'name',
        pageSize: 100,
        driveId,
      });
      setFolders(res.files);
      void indexFoldersCache(userCacheKey, res.files);
    } catch (err) {
      if (isNetworkOfflineError(err)) {
        const cached = await getCachedSubfolders(userCacheKey, parentId, driveId);
        setFolders(cached);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load folders.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchToMyDrive = () => {
    setRootScope('my-drive');
    setActiveDrive(null);
    setBreadcrumbs([{ id: 'root', name: 'My Drive' }]);
    loadFolders('root', undefined);
  };

  const handleSelectSharedDrive = (drive: SharedDrive) => {
    setRootScope('shared-drives');
    setActiveDrive(drive);
    setBreadcrumbs([{ id: drive.id, name: drive.name, driveId: drive.id }]);
    loadFolders(drive.id, drive.id);
  };

  const handleOpenFolder = (folder: DriveFile) => {
    const driveId = activeDrive?.id || folder.driveId;
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name, driveId }]);
    loadFolders(folder.id, driveId);
  };

  const handleBreadcrumbClick = (index: number) => {
    const target = breadcrumbs[index];
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
    loadFolders(target.id, target.driveId);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!creatingName.trim()) return;
    setCreatingBusy(true);
    try {
      const created = await createFolder(creatingName.trim(), currentFolder.id);
      setFolders((prev) => [created, ...prev].sort((a, b) => a.name.localeCompare(b.name)));
      setCreatingName('');
      setShowNewFolderInput(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create folder.');
    } finally {
      setCreatingBusy(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] dark:bg-slate-950/70"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex w-full max-w-lg flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Close folder picker"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scope switcher */}
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-800/50">
          <button
            type="button"
            onClick={handleSwitchToMyDrive}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              rootScope === 'my-drive'
                ? 'bg-white text-slate-900 shadow-xs border border-slate-200 dark:border-slate-600 dark:bg-slate-700 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <HardDrive className="h-3.5 w-3.5" />
            My Drive
          </button>
          {sharedDrives.length > 0 && (
            <div className="flex items-center gap-1 overflow-x-auto">
              {sharedDrives.map((drive) => (
                <button
                  key={drive.id}
                  type="button"
                  onClick={() => handleSelectSharedDrive(drive)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    activeDrive?.id === drive.id
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-200 dark:border-slate-600 dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  {drive.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Breadcrumbs */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-2.5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto text-xs text-slate-600 dark:text-slate-400">
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={crumb.id}>
                {idx > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />}
                <button
                  type="button"
                  onClick={() => handleBreadcrumbClick(idx)}
                  className={`truncate rounded px-1.5 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap ${
                    idx === breadcrumbs.length - 1 ? 'font-semibold text-slate-900 dark:text-slate-100' : ''
                  }`}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            ))}
          </div>
          <button
            type="button"
            disabled={!isOnline}
            title={isOnline ? 'Create subfolder' : 'Reconnect to create folders'}
            onClick={() => setShowNewFolderInput((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 disabled:opacity-40 dark:text-blue-400 dark:hover:bg-blue-950/60 whitespace-nowrap shrink-0"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New Folder
          </button>
        </div>

        {showNewFolderInput && (
          <form
            onSubmit={handleCreateFolder}
            className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-800/50"
          >
            <input
              type="text"
              value={creatingName}
              onChange={(e) => setCreatingName(e.target.value)}
              placeholder="Folder name..."
              autoFocus
              className="flex-1 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={creatingBusy || !creatingName.trim()}
              className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {creatingBusy ? 'Creating...' : 'Create'}
            </button>
          </form>
        )}

        {/* Folder list */}
        <div className="h-64 overflow-y-auto px-3 py-2">
          {error && (
            <div className="m-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading folders...
            </div>
          ) : folders.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
              <Folder className="mb-2 h-7 w-7 text-slate-300 dark:text-slate-600" />
              <p>No subfolders inside {currentFolder.name}.</p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {folders.map((folder) => (
                <li key={folder.id}>
                  <button
                    type="button"
                    onClick={() => handleOpenFolder(folder)}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm text-slate-800 transition-colors hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/60"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Folder className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
                      <span className="truncate font-medium">{folder.name}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="min-w-0 text-xs text-slate-500 dark:text-slate-400">
            Destination:{' '}
            <span className="font-semibold text-slate-800 dark:text-slate-200">{currentFolder.name}</span>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onSelect(currentFolder)}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
