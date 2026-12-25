import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  File as FileIcon,
  Folder,
  ShieldCheck,
  X,
} from 'lucide-react';
import { PendingConfirmation } from '../types/drive';

interface ConfirmationModalProps {
  confirmation: PendingConfirmation | null;
  onClose: () => void;
}

export const ConfirmationModal: React.FC<ConfirmationModalProps> = ({
  confirmation,
  onClose,
}) => {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!confirmation || busy) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [confirmation, busy, onClose]);

  if (!confirmation) return null;

  const handleConfirm = async () => {
    if (confirmation.closeImmediatelyOnConfirm) {
      const action = confirmation.onConfirm;
      onClose();
      await action();
      return;
    }
    setBusy(true);
    try {
      await confirmation.onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const hasItemMeta =
    confirmation.itemMeta && confirmation.itemMeta.length > 0;
  const hasPlainItems =
    !hasItemMeta && confirmation.items && confirmation.items.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] dark:bg-slate-950/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${
                confirmation.destructive
                  ? 'border-red-200 bg-red-50 text-red-600 dark:border-red-800 dark:bg-red-950/60 dark:text-red-400'
                  : 'border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-400'
              }`}
            >
              {confirmation.destructive ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <ShieldCheck className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2
                id="confirm-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                {confirmation.title}
              </h2>
              {confirmation.summaryLine && (
                <p
                  data-testid="confirm-modal-summary"
                  className="mt-0.5 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400"
                >
                  {confirmation.summaryLine}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {confirmation.description}
        </p>

        {confirmation.warningNote && (
          <div
            data-testid="confirm-modal-warning"
            className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>{confirmation.warningNote}</span>
          </div>
        )}

        {hasItemMeta && confirmation.itemMeta && (
          <div className="mt-4 max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/60">
            <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
              {confirmation.itemMeta.slice(0, 12).map((item, index) => (
                <li
                  key={`${item.name}-${index}`}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {item.kind === 'folder' ? (
                      <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                    ) : (
                      <FileIcon className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                    )}
                    <span className="truncate font-medium">{item.name}</span>
                  </span>
                  {item.sizeLabel && (
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {item.sizeLabel}
                    </span>
                  )}
                </li>
              ))}
              {confirmation.itemMeta.length > 12 && (
                <li className="pt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  + {confirmation.itemMeta.length - 12} more item(s)
                </li>
              )}
            </ul>
          </div>
        )}

        {hasPlainItems && confirmation.items && (
          <div className="mt-4 max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/60">
            <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
              {confirmation.items.slice(0, 12).map((item, index) => (
                <li key={`${item}-${index}`} className="truncate font-medium">
                  {item}
                </li>
              ))}
              {confirmation.items.length > 12 && (
                <li className="text-slate-500 dark:text-slate-400">
                  + {confirmation.items.length - 12} more item(s)
                </li>
              )}
            </ul>
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className={`rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${
              confirmation.destructive
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {busy ? 'Applying...' : confirmation.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
