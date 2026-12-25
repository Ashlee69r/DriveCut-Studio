import React from 'react';
import {
  Clock,
  FileText,
  Film,
  Folder,
  Image as ImageIcon,
  Maximize2,
  Music,
} from 'lucide-react';
import type { DriveFile } from '../../types/drive';
import { getEffectiveFileId } from '../../lib/format';
import { buildFilePreviewTooltipData } from '../../lib/filePreviewTooltip';

interface DriveFileHoverTooltipProps {
  file: DriveFile;
  top: number;
  left: number;
  probedDims?: { width: number; height: number };
  imgError: boolean;
  onImageError: (fileId: string) => void;
  onImageDimensionsProbed: (
    effectiveId: string,
    dims: { width: number; height: number }
  ) => void;
}

export const DriveFileHoverTooltip: React.FC<DriveFileHoverTooltipProps> = ({
  file,
  top,
  left,
  probedDims,
  imgError,
  onImageError,
  onImageDimensionsProbed,
}) => {
  const effectiveId = getEffectiveFileId(file);
  const tooltipData = buildFilePreviewTooltipData(file, probedDims);
  const showThumb = Boolean(tooltipData.thumbnailUrl) && !imgError;

  return (
    <div
      id="drive-file-preview-tooltip"
      role="tooltip"
      data-testid="file-preview-tooltip"
      style={{ top, left }}
      className="pointer-events-none fixed z-50 w-64 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl ring-1 ring-slate-900/5 dark:ring-white/10"
    >
      <div className="relative flex h-28 w-full items-center justify-center overflow-hidden border-b border-slate-100 dark:border-slate-800 bg-slate-100 dark:bg-slate-800">
        {showThumb ? (
          <img
            src={tooltipData.thumbnailUrl!}
            alt={tooltipData.title}
            referrerPolicy="no-referrer"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (
                tooltipData.kind === 'image' &&
                !file.imageMediaMetadata?.width &&
                img.naturalWidth > 0 &&
                img.naturalHeight > 0
              ) {
                onImageDimensionsProbed(effectiveId, {
                  width: img.naturalWidth,
                  height: img.naturalHeight,
                });
              }
            }}
            onError={() => onImageError(file.id)}
            className="h-full w-full object-cover"
          />
        ) : tooltipData.kind === 'folder' ? (
          <Folder className="h-10 w-10 text-blue-600 dark:text-blue-400" />
        ) : tooltipData.kind === 'video' ? (
          <Film className="h-10 w-10 text-indigo-500 dark:text-indigo-400" />
        ) : tooltipData.kind === 'audio' ? (
          <Music className="h-10 w-10 text-amber-500 dark:text-amber-400" />
        ) : tooltipData.kind === 'image' ? (
          <ImageIcon className="h-10 w-10 text-emerald-500 dark:text-emerald-400" />
        ) : (
          <FileText className="h-10 w-10 text-slate-400 dark:text-slate-500" />
        )}

        {(tooltipData.duration || tooltipData.dimensions) && (
          <span className="absolute right-2 bottom-2 rounded bg-slate-900/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-white shadow-sm">
            {tooltipData.duration || tooltipData.dimensions}
          </span>
        )}
      </div>

      <div className="space-y-2 p-3">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
            {tooltipData.title}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span>{tooltipData.typeLabel}</span>
            {tooltipData.fileSize && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{tooltipData.fileSize}</span>
              </>
            )}
          </p>
        </div>

        {tooltipData.hasMediaMetadata && (
          <div className="grid grid-cols-2 gap-2 border-t border-slate-100 dark:border-slate-800 pt-2">
            {tooltipData.kind === 'video' && tooltipData.duration && (
              <div>
                <span className="flex items-center gap-1 text-[10px] font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wide">
                  <Clock className="h-2.5 w-2.5" />
                  Duration
                </span>
                <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {tooltipData.duration}
                </p>
              </div>
            )}

            {tooltipData.dimensions && (
              <div>
                <span className="flex items-center gap-1 text-[10px] font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wide">
                  <Maximize2 className="h-2.5 w-2.5" />
                  {tooltipData.kind === 'video' ? 'Resolution' : 'Dimensions'}
                </span>
                <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {tooltipData.dimensions}
                </p>
              </div>
            )}

            {tooltipData.kind === 'image' && tooltipData.aspectRatio && (
              <div>
                <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wide">
                  Aspect
                </span>
                <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {tooltipData.aspectRatio}
                </p>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-1.5 text-[10px] text-slate-400 dark:text-slate-500">
          <span>Modified {tooltipData.modifiedLabel}</span>
          <span>
            {tooltipData.kind === 'folder' ? 'Open folder' : 'Click for preview'}
          </span>
        </div>
      </div>
    </div>
  );
};
