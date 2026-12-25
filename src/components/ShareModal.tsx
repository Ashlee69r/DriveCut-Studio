import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  Share2,
  Trash2,
  UserPlus,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  DriveFile,
  DrivePermission,
  LogActivityInput,
} from '../types/drive';
import {
  createFilePermission,
  deleteFilePermission,
  listFilePermissions,
  updateFilePermission,
} from '../lib/driveApi';
import {
  ASSIGNABLE_SHARE_ROLES,
  getDriveShareUrl,
  isValidShareEmail,
  normalizeEditablePermissionRole,
  partitionDrivePermissions,
  SHARE_ROLE_LABELS,
} from '../lib/permissions';
import { getEffectiveFileId, isFolder } from '../lib/format';

interface ShareModalProps {
  isOpen: boolean;
  files: DriveFile[];
  isOnline?: boolean;
  onClose: () => void;
  onSharedStateChanged?: (fileId: string, isShared: boolean) => void;
  onLogActivity?: (entry: LogActivityInput) => void;
  onSessionExpired: (message: string) => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  isOpen,
  files,
  isOnline = true,
  onClose,
  onSharedStateChanged,
  onLogActivity,
  onSessionExpired,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [permissions, setPermissions] = useState<DrivePermission[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyPermId, setBusyPermId] = useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'reader' | 'commenter' | 'writer'>('reader');
  const [sendNotification, setSendNotification] = useState(true);
  const [emailMessage, setEmailMessage] = useState('');
  const [applyToAllSelected, setApplyToAllSelected] = useState(false);
  const [submittingInvite, setSubmittingInvite] = useState(false);
  const [updatingLinkAccess, setUpdatingLinkAccess] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const activeFile = files[activeIndex] || files[0] || null;
  const targetFileId = activeFile ? getEffectiveFileId(activeFile) : '';
  const canManageSharing = activeFile?.capabilities?.canShare !== false;

  const activeFileRef = React.useRef(activeFile);
  activeFileRef.current = activeFile;
  const onSharedStateChangedRef = React.useRef(onSharedStateChanged);
  onSharedStateChangedRef.current = onSharedStateChanged;
  const onSessionExpiredRef = React.useRef(onSessionExpired);
  onSessionExpiredRef.current = onSessionExpired;
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    setActiveIndex(0);
    setInviteEmail('');
    setInviteRole('reader');
    setSendNotification(true);
    setEmailMessage('');
    setApplyToAllSelected(files.length > 1);
    setCopiedLink(false);
    setError(null);
    setStatusNotice(null);
  }, [isOpen, files]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const loadPermissions = useCallback(async () => {
    if (!isOpen || !targetFileId) return;
    if (!isOnline) {
      setError('You are offline. Reconnect to view or update Google Drive permissions.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await listFilePermissions(targetFileId);
      setPermissions(list);
      const hasShared = list.some((p) => !p.deleted && p.role !== 'owner');
      const currentFile = activeFileRef.current;
      if (currentFile) {
        onSharedStateChangedRef.current?.(currentFile.id, hasShared);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to load sharing permissions.';
      if (err instanceof Error && err.name === 'DriveAuthError') {
        onSessionExpiredRef.current(msg);
        onCloseRef.current();
        return;
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [isOpen, targetFileId, isOnline]);

  useEffect(() => {
    if (isOpen && targetFileId) {
      void loadPermissions();
    }
  }, [isOpen, targetFileId, loadPermissions]);

  const { collaborators, anyonePermission } = useMemo(
    () => partitionDrivePermissions(permissions),
    [permissions]
  );

  if (!isOpen || !activeFile) return null;

  const targetFilesBatch =
    applyToAllSelected && files.length > 1 ? files : [activeFile];

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !canManageSharing) return;

    const trimmedEmail = inviteEmail.trim();
    if (!isValidShareEmail(trimmedEmail)) {
      setError('Enter a valid email address to share this file.');
      return;
    }

    setSubmittingInvite(true);
    setError(null);
    setStatusNotice(null);

    try {
      let primaryCreated: DrivePermission | null = null;
      for (const item of targetFilesBatch) {
        const effId = getEffectiveFileId(item);
        const created = await createFilePermission(effId, {
          type: 'user',
          role: inviteRole,
          emailAddress: trimmedEmail,
          sendNotificationEmail: sendNotification,
          emailMessage: sendNotification ? emailMessage : undefined,
        });
        if (effId === targetFileId) {
          primaryCreated = created;
        }
        onSharedStateChanged?.(item.id, true);
        onLogActivity?.({
          action: 'share',
          itemName: item.name,
          fileId: item.id,
          details: `Granted ${SHARE_ROLE_LABELS[inviteRole]} access to ${trimmedEmail}`,
          status: 'success',
        });
      }

      if (primaryCreated) {
        setPermissions((prev) => [
          ...prev.filter((p) => p.id !== primaryCreated!.id),
          primaryCreated!,
        ]);
      } else {
        await loadPermissions();
      }

      setInviteEmail('');
      setEmailMessage('');
      setStatusNotice(
        targetFilesBatch.length > 1
          ? `Shared ${targetFilesBatch.length} items with ${trimmedEmail}.`
          : `Added ${trimmedEmail} as ${SHARE_ROLE_LABELS[inviteRole]}.`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to add collaborator permission.';
      if (err instanceof Error && err.name === 'DriveAuthError') {
        onSessionExpired(msg);
        onClose();
        return;
      }
      onLogActivity?.({
        action: 'share',
        itemName: activeFile.name,
        fileId: activeFile.id,
        details: msg,
        status: 'error',
      });
      setError(msg);
    } finally {
      setSubmittingInvite(false);
    }
  };

  const handleRoleChange = async (
    perm: DrivePermission,
    nextRole: 'reader' | 'commenter' | 'writer'
  ) => {
    if (!isOnline || !canManageSharing) return;
    setBusyPermId(perm.id);
    setError(null);
    setStatusNotice(null);
    try {
      const updated = await updateFilePermission(targetFileId, perm.id, {
        role: nextRole,
      });
      setPermissions((prev) => prev.map((p) => (p.id === perm.id ? updated : p)));
      onLogActivity?.({
        action: 'share',
        itemName: activeFile.name,
        fileId: activeFile.id,
        details: `Updated ${perm.emailAddress || perm.displayName || perm.type} to ${SHARE_ROLE_LABELS[nextRole]}`,
        status: 'success',
      });
      setStatusNotice(
        `Updated role for ${perm.emailAddress || perm.displayName || 'collaborator'} to ${SHARE_ROLE_LABELS[nextRole]}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update role.';
      if (err instanceof Error && err.name === 'DriveAuthError') {
        onSessionExpired(msg);
        onClose();
        return;
      }
      setError(msg);
    } finally {
      setBusyPermId(null);
    }
  };

  const handleRemovePermission = async (perm: DrivePermission) => {
    if (!isOnline || !canManageSharing) return;
    setBusyPermId(perm.id);
    setError(null);
    setStatusNotice(null);
    try {
      await deleteFilePermission(targetFileId, perm.id);
      const nextList = permissions.filter((p) => p.id !== perm.id);
      setPermissions(nextList);
      onSharedStateChanged?.(
        activeFile.id,
        nextList.some((p) => !p.deleted && p.role !== 'owner')
      );
      onLogActivity?.({
        action: 'share',
        itemName: activeFile.name,
        fileId: activeFile.id,
        details: `Removed access for ${perm.emailAddress || perm.displayName || perm.domain || perm.type}`,
        status: 'success',
      });
      setStatusNotice(
        `Removed access for ${perm.emailAddress || perm.displayName || 'collaborator'}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to remove permission.';
      if (err instanceof Error && err.name === 'DriveAuthError') {
        onSessionExpired(msg);
        onClose();
        return;
      }
      setError(msg);
    } finally {
      setBusyPermId(null);
    }
  };

  const handleGeneralAccessModeChange = async (mode: 'restricted' | 'anyone') => {
    if (!isOnline || !canManageSharing) return;
    setUpdatingLinkAccess(true);
    setError(null);
    setStatusNotice(null);

    try {
      if (mode === 'restricted') {
        if (anyonePermission) {
          await deleteFilePermission(targetFileId, anyonePermission.id);
          const nextList = permissions.filter((p) => p.id !== anyonePermission.id);
          setPermissions(nextList);
          onSharedStateChanged?.(
            activeFile.id,
            nextList.some((p) => !p.deleted && p.role !== 'owner')
          );
          onLogActivity?.({
            action: 'share',
            itemName: activeFile.name,
            fileId: activeFile.id,
            details: 'Changed general access to Restricted',
            status: 'success',
          });
          setStatusNotice('General access set to Restricted.');
        }
      } else if (!anyonePermission) {
        const created = await createFilePermission(targetFileId, {
          type: 'anyone',
          role: 'reader',
          allowFileDiscovery: false,
        });
        setPermissions((prev) => [...prev, created]);
        onSharedStateChanged?.(activeFile.id, true);
        onLogActivity?.({
          action: 'share',
          itemName: activeFile.name,
          fileId: activeFile.id,
          details: 'Enabled Anyone with the link (Viewer)',
          status: 'success',
        });
        setStatusNotice('Anyone with the link can now view.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update link access.';
      if (err instanceof Error && err.name === 'DriveAuthError') {
        onSessionExpired(msg);
        onClose();
        return;
      }
      setError(msg);
    } finally {
      setUpdatingLinkAccess(false);
    }
  };

  const handleAnyoneRoleChange = async (
    nextRole: 'reader' | 'commenter' | 'writer'
  ) => {
    if (!anyonePermission || !isOnline || !canManageSharing) return;
    setUpdatingLinkAccess(true);
    setError(null);
    setStatusNotice(null);
    try {
      const updated = await updateFilePermission(targetFileId, anyonePermission.id, {
        role: nextRole,
        allowFileDiscovery: anyonePermission.allowFileDiscovery ?? false,
      });
      setPermissions((prev) =>
        prev.map((p) => (p.id === anyonePermission.id ? updated : p))
      );
      onLogActivity?.({
        action: 'share',
        itemName: activeFile.name,
        fileId: activeFile.id,
        details: `Updated link sharing role to ${SHARE_ROLE_LABELS[nextRole]}`,
        status: 'success',
      });
      setStatusNotice(`Anyone with the link is now ${SHARE_ROLE_LABELS[nextRole]}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update link role.';
      if (err instanceof Error && err.name === 'DriveAuthError') {
        onSessionExpired(msg);
        onClose();
        return;
      }
      setError(msg);
    } finally {
      setUpdatingLinkAccess(false);
    }
  };

  const handleCopyShareLink = async () => {
    const url = getDriveShareUrl(activeFile);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setStatusNotice(`Share link: ${url}`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] dark:bg-slate-950/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 shrink-0 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <Share2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="share-modal-title"
                className="truncate text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                {files.length > 1
                  ? `Share "${activeFile.name}" (${activeIndex + 1} of ${files.length})`
                  : `Share "${activeFile.name}"`}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Manage Google Drive collaborators, roles, and link sharing permissions.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void loadPermissions()}
              disabled={loading || !isOnline}
              title="Refresh permissions"
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close share dialog"
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Multi-file switcher */}
        {files.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/60">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-medium text-slate-600 dark:text-slate-300 shrink-0">File:</span>
              <select
                value={activeIndex}
                onChange={(e) => setActiveIndex(Number(e.target.value))}
                aria-label="Select file to manage permissions"
                className="max-w-[210px] truncate rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {files.map((f, idx) => (
                  <option key={f.id} value={idx}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={applyToAllSelected}
                onChange={(e) => setApplyToAllSelected(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600 dark:border-slate-600 dark:bg-slate-800"
              />
              Apply new invites to all {files.length} selected
            </label>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {!isOnline && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
              <span>Offline — reconnect to inspect or update Google Drive permissions.</span>
            </div>
          )}

          {!canManageSharing && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
              You have view-only sharing permissions on this item. Only editors/owners can add or modify permissions.
            </div>
          )}

          {error && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadPermissions()}
                className="font-semibold underline shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {statusNotice && !error && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
              {statusNotice}
            </div>
          )}

          {/* Add Collaborator Form */}
          <form onSubmit={handleInviteSubmit} className="space-y-2.5">
            <label
              htmlFor="share-invite-email"
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              <UserPlus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Add people or groups
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="share-invite-email"
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                disabled={!isOnline || !canManageSharing || submittingInvite}
                placeholder="Enter email address (e.g. alex@company.com)"
                className="min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-800/50"
              />
              <select
                value={inviteRole}
                onChange={(e) =>
                  setInviteRole(e.target.value as 'reader' | 'commenter' | 'writer')
                }
                aria-label="Invite role"
                disabled={!isOnline || !canManageSharing || submittingInvite}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:disabled:bg-slate-800/50"
              >
                {ASSIGNABLE_SHARE_ROLES.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={
                  !isOnline ||
                  !canManageSharing ||
                  submittingInvite ||
                  !inviteEmail.trim()
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                {submittingInvite ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Adding...
                  </>
                ) : (
                  'Add Access'
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={sendNotification}
                  onChange={(e) => setSendNotification(e.target.checked)}
                  disabled={!isOnline || !canManageSharing}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600 dark:border-slate-600 dark:bg-slate-800"
                />
                <Mail className="h-3 w-3 text-slate-400 dark:text-slate-500" />
                Notify people by email
              </label>
            </div>

            {sendNotification && inviteEmail.trim().length > 0 && (
              <input
                type="text"
                value={emailMessage}
                onChange={(e) => setEmailMessage(e.target.value)}
                disabled={!isOnline || !canManageSharing || submittingInvite}
                placeholder="Optional invitation message..."
                aria-label="Optional invitation message"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-800"
              />
            )}
          </form>

          {/* People with Access */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Users className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                People with access
              </h3>
              <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                {collaborators.length} {collaborators.length === 1 ? 'person' : 'people'}
              </span>
            </div>

            {loading ? (
              <div className="flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 py-6 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-blue-600 dark:text-blue-400" />
                Loading Google Drive permissions...
              </div>
            ) : collaborators.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                No individual collaborators listed yet.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {collaborators.map((perm) => {
                  const primaryLabel =
                    perm.displayName ||
                    perm.emailAddress ||
                    perm.domain ||
                    `Permission (${perm.type})`;
                  const secondaryLabel =
                    perm.displayName && perm.emailAddress
                      ? perm.emailAddress
                      : perm.type === 'domain' && perm.domain
                        ? `Domain: ${perm.domain}`
                        : perm.type;
                  const isOwner = perm.role === 'owner';
                  const isBusy = busyPermId === perm.id;
                  const initial = primaryLabel.charAt(0).toUpperCase();

                  return (
                    <li
                      key={perm.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {perm.photoLink ? (
                          <img
                            src={perm.photoLink}
                            alt=""
                            className="h-7 w-7 rounded-full border border-slate-200 object-cover shrink-0 dark:border-slate-700"
                          />
                        ) : (
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            {initial}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                            {primaryLabel}
                          </p>
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {secondaryLabel}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isOwner ? (
                          <span className="rounded-md bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            Owner
                          </span>
                        ) : (
                          <>
                            <select
                              value={normalizeEditablePermissionRole(perm.role)}
                              onChange={(e) =>
                                void handleRoleChange(
                                  perm,
                                  e.target.value as 'reader' | 'commenter' | 'writer'
                                )
                              }
                              aria-label={`Role for ${primaryLabel}`}
                              disabled={!isOnline || !canManageSharing || isBusy}
                              className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 focus:border-blue-600 focus:bg-white focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:focus:bg-slate-800"
                            >
                              {ASSIGNABLE_SHARE_ROLES.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => void handleRemovePermission(perm)}
                              disabled={!isOnline || !canManageSharing || isBusy}
                              aria-label={`Remove access for ${primaryLabel}`}
                              title="Remove access"
                              className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* General Access */}
          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/50">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                    anyonePermission
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-400'
                      : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                  }`}
                >
                  {anyonePermission ? (
                    <Globe className="h-4 w-4" />
                  ) : (
                    <Lock className="h-4 w-4" />
                  )}
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">General access</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {anyonePermission
                      ? `Anyone on the internet with the link can ${
                          anyonePermission.role === 'writer'
                            ? 'edit'
                            : anyonePermission.role === 'commenter'
                              ? 'comment on'
                              : 'view'
                        } this ${isFolder(activeFile) ? 'folder' : 'file'}.`
                      : 'Restricted — only people with explicit access can open.'}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <select
                value={anyonePermission ? 'anyone' : 'restricted'}
                onChange={(e) =>
                  void handleGeneralAccessModeChange(
                    e.target.value as 'restricted' | 'anyone'
                  )
                }
                aria-label="General access mode"
                disabled={!isOnline || !canManageSharing || updatingLinkAccess || loading}
                className="flex-1 min-w-[160px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="restricted">Restricted</option>
                <option value="anyone">Anyone with the link</option>
              </select>

              {anyonePermission && (
                <select
                  value={normalizeEditablePermissionRole(anyonePermission.role)}
                  onChange={(e) =>
                    void handleAnyoneRoleChange(
                      e.target.value as 'reader' | 'commenter' | 'writer'
                    )
                  }
                  aria-label="General access role"
                  disabled={!isOnline || !canManageSharing || updatingLinkAccess}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  {ASSIGNABLE_SHARE_ROLES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3 shrink-0 dark:border-slate-800 dark:bg-slate-800/60">
          <button
            type="button"
            onClick={() => void handleCopyShareLink()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {copiedLink ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Copied Link
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Link
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
