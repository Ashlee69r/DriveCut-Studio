import React, { useEffect, useState } from 'react';
import { FileText, Film, Folder, Image as ImageIcon, Loader2, Music } from 'lucide-react';
import { DriveFile } from '../types/drive';
import { getEffectiveMimeType, getMediaKind, isFolder } from '../lib/format';

interface DriveThumbnailProps {
  file: DriveFile;
  previewUrl?: string | null;
  generating?: boolean;
  onThumbnailError?: () => void;
  iconSizeClass?: string;
  className?: string;
}

export const DriveThumbnail: React.FC<DriveThumbnailProps> = ({
  file,
  previewUrl = null,
  generating = false,
  onThumbnailError,
  iconSizeClass = 'h-9 w-9',
  className = 'h-full w-full object-cover',
}) => {
  const [linkErrored, setLinkErrored] = useState(false);
  const [previewErrored, setPreviewErrored] = useState(false);

  useEffect(() => {
    setLinkErrored(false);
  }, [file.id, file.thumbnailLink]);

  useEffect(() => {
    setPreviewErrored(false);
  }, [file.id, previewUrl]);

  const folderFlag = isFolder(file);
  const kind = getMediaKind(getEffectiveMimeType(file));

  const resolvedSrc = !folderFlag
    ? previewUrl && !previewErrored
      ? previewUrl
      : file.thumbnailLink && !linkErrored
        ? file.thumbnailLink
        : null
    : null;

  if (resolvedSrc) {
    const isUsingPreview = Boolean(previewUrl && !previewErrored);
    return (
      <img
        src={resolvedSrc}
        alt={`${file.name} preview`}
        referrerPolicy="no-referrer"
        data-testid="media-thumbnail-img"
        onError={() => {
          if (isUsingPreview) {
            setPreviewErrored(true);
          } else {
            setLinkErrored(true);
            onThumbnailError?.();
          }
        }}
        className={className}
      />
    );
  }

  return (
    <div className="relative flex h-full w-full items-center justify-center bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
      {folderFlag ? (
        <Folder className={`${iconSizeClass} text-blue-600 dark:text-blue-400`} />
      ) : kind === 'video' ? (
        <Film className={`${iconSizeClass} text-indigo-500 dark:text-indigo-400`} />
      ) : kind === 'audio' ? (
        <Music className={`${iconSizeClass} text-amber-500 dark:text-amber-400`} />
      ) : kind === 'image' ? (
        <ImageIcon className={`${iconSizeClass} text-emerald-500 dark:text-emerald-400`} />
      ) : (
        <FileText className={`${iconSizeClass} text-slate-400 dark:text-slate-500`} />
      )}
      {generating && !folderFlag && (
        <div
          data-testid="media-thumbnail-loading"
          className="absolute bottom-8 right-2.5 inline-flex items-center gap-1 rounded bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-medium text-slate-100"
        >
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>Preview</span>
        </div>
      )}
    </div>
  );
};
