import React from 'react';
import { Upload, WifiOff } from 'lucide-react';

interface DriveDropOverlayProps {
  isOnline: boolean;
  destinationName: string;
}

export const DriveDropOverlay: React.FC<DriveDropOverlayProps> = ({
  isOnline,
  destinationName,
}) => (
  <div
    data-testid="drive-drop-overlay"
    aria-live="polite"
    className={`pointer-events-none absolute inset-3 z-30 flex items-end justify-center rounded-xl border-2 border-dashed transition-colors ${
      isOnline
        ? 'border-blue-500 bg-blue-50/20 dark:bg-blue-950/30'
        : 'border-red-400 bg-red-50/30 dark:bg-red-950/30'
    }`}
  >
    <div className="mb-6 flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-5 py-3.5 shadow-lg ring-1 ring-slate-900/5 dark:ring-white/10 backdrop-blur-xs">
      <div
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
          isOnline ? 'bg-blue-600 text-white' : 'bg-red-600 text-white'
        }`}
      >
        {isOnline ? <Upload className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
      </div>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {isOnline
            ? `Drop files or folders to upload to "${destinationName}"`
            : 'Reconnect to Google Drive to upload dropped files'}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isOnline
            ? 'Automatically preserves local folder & subfolder structures in Upload Manager.'
            : 'File uploads are unavailable while offline.'}
        </p>
      </div>
    </div>
  </div>
);
