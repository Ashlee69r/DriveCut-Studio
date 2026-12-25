import React, { useEffect, useMemo, useState } from 'react';
import { FolderTree, Loader2, X } from 'lucide-react';
import { DriveFile, LogActivityInput } from '../types/drive';
import { FOLDER_MIME, getMediaKind, isFolder } from '../lib/format';
import { createFolder, moveFile } from '../lib/driveApi';

export type OrganizeStrategy = 'by-type' | 'by-month' | 'media-vs-docs';

interface SmartOrganizeModalProps {
  isOpen: boolean;
  folderName: string;
  folderId: string;
  files: DriveFile[];
  onClose: () => void;
  onCompleted: () => void;
  onLogActivity?: (entry: LogActivityInput) => void;
}

function getBucketName(file: DriveFile, strategy: OrganizeStrategy): string {
  if (strategy === 'by-type') {
    const kind = getMediaKind(file.mimeType);
    if (kind === 'video') return 'Videos';
    if (kind === 'image') return 'Images';
    if (kind === 'audio') return 'Audio';
    if (
      file.mimeType.includes('document') ||
      file.mimeType.includes('pdf') ||
      file.mimeType.includes('text') ||
      file.mimeType.includes('spreadsheet') ||
      file.mimeType.includes('presentation')
    ) {
      return 'Documents';
    }
    return 'Other Files';
  }

  if (strategy === 'media-vs-docs') {
    const kind = getMediaKind(file.mimeType);
    return kind ? 'Media Bank' : 'Project Files';
  }

  // by-month
  const iso = file.modifiedTime || file.createdTime;
  if (!iso) return 'Undated';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Undated';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

export const SmartOrganizeModal: React.FC<SmartOrganizeModalProps> = ({
  isOpen,
  folderName,
  folderId,
  files,
  onClose,
  onCompleted,
  onLogActivity,
}) => {
  const [strategy, setStrategy] = useState<OrganizeStrategy>('by-type');
  const [running, setRunning] = useState(false);
  const [progressText, setProgressText] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || running) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, running, onClose]);

  const nonFolderFiles = useMemo(
    () => files.filter((f) => !isFolder(f) && f.capabilities?.canMoveItemWithinDrive !== false),
    [files]
  );

  const existingFoldersByName = useMemo(() => {
    const map = new Map<string, DriveFile>();
    for (const f of files) {
      if (f.mimeType === FOLDER_MIME) {
        map.set(f.name.toLowerCase(), f);
      }
    }
    return map;
  }, [files]);

  const plan = useMemo(() => {
    const groups = new Map<string, DriveFile[]>();
    for (const file of nonFolderFiles) {
      const bucket = getBucketName(file, strategy);
      const list = groups.get(bucket) || [];
      list.push(file);
      groups.set(bucket, list);
    }
    return Array.from(groups.entries()).map(([bucketName, items]) => ({
      bucketName,
      existsAlready: existingFoldersByName.has(bucketName.toLowerCase()),
      items,
    }));
  }, [nonFolderFiles, strategy, existingFoldersByName]);

  if (!isOpen) return null;

  const handleExecute = async () => {
    if (plan.length === 0) return;
    setRunning(true);
    setError(null);
    try {
      let moved = 0;
      const total = nonFolderFiles.length;
      for (const group of plan) {
        let targetFolder = existingFoldersByName.get(group.bucketName.toLowerCase());
        if (!targetFolder) {
          setProgressText(`Creating folder "${group.bucketName}"...`);
          targetFolder = await createFolder(group.bucketName, folderId);
          onLogActivity?.({
            action: 'create-folder',
            itemName: group.bucketName,
            folderName,
            fileId: targetFolder.id,
            details: `Created subfolder inside ${folderName}`,
            status: 'success',
          });
        }
        for (const file of group.items) {
          moved += 1;
          setProgressText(`Moving ${moved}/${total}: ${file.name}`);
          await moveFile(file.id, targetFolder.id, file.parents || [folderId]);
          onLogActivity?.({
            action: 'move',
            itemName: file.name,
            folderName: group.bucketName,
            fileId: file.id,
            fileSize: file.size ? Number(file.size) : undefined,
            details: `Organized into ${folderName}/${group.bucketName}`,
            status: 'success',
          });
        }
      }
      onCompleted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to organize folder.');
    } finally {
      setRunning(false);
      setProgressText('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] dark:bg-slate-950/70"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex w-full max-w-xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <FolderTree className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Organize Folder: {folderName}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sort {nonFolderFiles.length} movable file(s) into structured subfolders
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-6 py-4">
          <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {[
              { id: 'by-type', label: 'By File Type' },
              { id: 'media-vs-docs', label: 'Media Bank & Docs' },
              { id: 'by-month', label: 'By Year-Month' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={running}
                onClick={() => setStrategy(opt.id as OrganizeStrategy)}
                className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  strategy === opt.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {error && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="mt-4 max-h-64 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100 dark:border-slate-800 dark:divide-slate-800">
            {plan.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No movable loose files found in this folder to organize.
              </div>
            ) : (
              plan.map((group) => (
                <div key={group.bucketName} className="px-4 py-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {group.bucketName}/
                    </span>
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      {group.items.length} file(s) ·{' '}
                      {group.existsAlready ? 'Existing folder' : 'New folder'}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
                    {group.items.map((i) => i.name).join(', ')}
                  </p>
                </div>
              ))
            )}
          </div>

          {running && (
            <div className="mt-4 flex items-center gap-2 text-xs font-medium text-blue-700 dark:text-blue-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{progressText || 'Organizing files...'}</span>
            </div>
          )}
        </div>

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
            onClick={handleExecute}
            disabled={running || plan.length === 0}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {running
              ? 'Organizing...'
              : `Confirm & Move ${nonFolderFiles.length} File(s)`}
          </button>
        </div>
      </div>
    </div>
  );
};
