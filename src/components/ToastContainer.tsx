import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { ToastItem } from '../types/drive';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  onDismiss,
}) => {
  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => {
        const isError = toast.variant === 'error';
        const isSuccess = toast.variant === 'success';
        const isWarning = toast.variant === 'warning';

        return (
          <div
            key={toast.id}
            data-testid="toast-item"
            data-toast-variant={toast.variant}
            role={isError ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-start gap-3 rounded-xl border bg-white p-3.5 shadow-lg dark:bg-slate-900 ${
              isError
                ? 'border-red-200 dark:border-red-800'
                : isSuccess
                  ? 'border-emerald-200 dark:border-emerald-800'
                  : isWarning
                    ? 'border-amber-200 dark:border-amber-800'
                    : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            <div className="mt-0.5 shrink-0">
              {isSuccess ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              ) : isError ? (
                <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400" />
              ) : isWarning ? (
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              ) : (
                <Info className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {toast.title}
              </p>
              {toast.description && (
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300 break-words">
                  {toast.description}
                </p>
              )}

              {(toast.action || toast.secondaryAction) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {toast.action && (
                    <button
                      type="button"
                      data-testid="toast-action-primary"
                      onClick={() => {
                        toast.action?.onClick();
                        onDismiss(toast.id);
                      }}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold text-white transition-colors whitespace-nowrap shrink-0 ${
                        isError
                          ? 'bg-red-600 hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-red-600'
                          : 'bg-blue-600 hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600'
                      }`}
                    >
                      {toast.action.label}
                    </button>
                  )}
                  {toast.secondaryAction && (
                    <button
                      type="button"
                      data-testid="toast-action-secondary"
                      onClick={() => {
                        toast.secondaryAction?.onClick();
                        onDismiss(toast.id);
                      }}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                    >
                      {toast.secondaryAction.label}
                    </button>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200 shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
