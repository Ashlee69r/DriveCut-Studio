import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Clock,
  CornerDownLeft,
  ExternalLink,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Loader2,
  Music,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { DriveFile } from '../types/drive';
import { listFolders, searchDriveGlobal } from '../lib/driveApi';
import {
  FOLDER_MIME,
  formatBytes,
  formatRelativeDate,
  getEffectiveFileId,
  getEffectiveMimeType,
  getMediaKind,
  getSafeExternalUrl,
  isFolder,
  openSafeExternalUrl,
} from '../lib/format';
import {
  filterRecentSearches,
  loadRecentSearches,
  RecentSearchEntry,
  RecentSearchScope,
  RecentSearchTarget,
  recordRecentSearch,
  removeRecentSearch,
  saveRecentSearches,
} from '../lib/recentSearches';
import {
  getSuggestedSearches,
  SuggestedSearchItem,
} from '../lib/suggestedSearches';
import {
  countActiveSearchFilters,
  FILE_TYPE_FILTER_OPTIONS,
  formatActiveFilterSummary,
  getFileTypeLabel,
  getLocationFilterLabel,
  GlobalSearchFileType,
  GlobalSearchFilters,
  GlobalSearchFolderOption,
} from '../lib/globalSearchFilters';
import {
  getCachedFolderOptions,
  indexFoldersCache,
  isNetworkOfflineError,
  searchCachedFolders,
} from '../lib/driveCache';

interface GlobalSearchBarProps {
  onOpenFolder: (folder: DriveFile) => void;
  onPreviewMedia: (file: DriveFile) => void;
  onAddToMediaBank: (file: DriveFile) => void;
  mediaBankIds: Set<string>;
  currentFolder?: { id: string; name: string };
  userCacheKey?: string;
  isOnline?: boolean;
  onSessionExpired: (message: string) => void;
}

export const GlobalSearchBar: React.FC<GlobalSearchBarProps> = ({
  onOpenFolder,
  onPreviewMedia,
  onAddToMediaBank,
  mediaBankIds,
  currentFolder,
  userCacheKey = 'default',
  isOnline = true,
  onSessionExpired,
}) => {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<RecentSearchScope>('all');
  const [fileType, setFileType] = useState<GlobalSearchFileType>('all');
  const [selectedFolder, setSelectedFolder] =
    useState<GlobalSearchFolderOption | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [availableFolders, setAvailableFolders] = useState<
    GlobalSearchFolderOption[]
  >([]);
  const [foldersLoading, setFoldersLoading] = useState(false);
  const [results, setResults] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usingCache, setUsingCache] = useState(false);
  const [open, setOpen] = useState(false);
  const [historyViewForced, setHistoryViewForced] = useState(false);
  const [highlightedRecentIdx, setHighlightedRecentIdx] = useState(-1);
  const [recentSearches, setRecentSearches] = useState<RecentSearchEntry[]>(() =>
    loadRecentSearches(userCacheKey)
  );
  const [suggestedSearches, setSuggestedSearches] = useState<SuggestedSearchItem[]>([]);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const activeFilters = useMemo<GlobalSearchFilters>(
    () => ({
      scope,
      fileType,
      folderId: selectedFolder?.id ?? null,
      folderName: selectedFolder?.name ?? null,
      driveId: selectedFolder?.driveId,
    }),
    [scope, fileType, selectedFolder]
  );

  const activeFilterCount = countActiveSearchFilters(activeFilters);
  const hasStrictFilter = fileType !== 'all' || selectedFolder !== null;
  const shouldShowResults = query.trim().length > 0 || hasStrictFilter;

  const matchingRecentSearches = useMemo(
    () => filterRecentSearches(recentSearches, query, 4),
    [recentSearches, query]
  );

  const showRecentPopover =
    open && !filterOpen && (!shouldShowResults || historyViewForced);
  const showResultsPopover =
    open && !filterOpen && shouldShowResults && !historyViewForced;

  const navigableRecentList = useMemo(
    () =>
      showRecentPopover
        ? recentSearches
        : showResultsPopover
          ? matchingRecentSearches
          : [],
    [showRecentPopover, showResultsPopover, recentSearches, matchingRecentSearches]
  );

  const isSubfolderCurrent = Boolean(
    currentFolder &&
      currentFolder.id &&
      currentFolder.id !== 'root' &&
      currentFolder.id !== 'shared-root' &&
      currentFolder.id !== 'starred-root'
  );

  const mergedFolderOptions = useMemo<GlobalSearchFolderOption[]>(() => {
    const byId = new Map<string, GlobalSearchFolderOption>();
    for (const folder of availableFolders) {
      if (folder.id && folder.id !== 'root') {
        byId.set(folder.id, folder);
      }
    }
    if (isSubfolderCurrent && currentFolder && !byId.has(currentFolder.id)) {
      byId.set(currentFolder.id, {
        id: currentFolder.id,
        name: currentFolder.name,
      });
    }
    if (
      selectedFolder &&
      selectedFolder.id !== 'root' &&
      !byId.has(selectedFolder.id)
    ) {
      byId.set(selectedFolder.id, selectedFolder);
    }
    return Array.from(byId.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }, [availableFolders, currentFolder, isSubfolderCurrent, selectedFolder]);

  useEffect(() => {
    setRecentSearches(loadRecentSearches(userCacheKey));
    setHistoryViewForced(false);
    setHighlightedRecentIdx(-1);
  }, [userCacheKey]);

  useEffect(() => {
    setHighlightedRecentIdx(-1);
  }, [open, filterOpen, query, historyViewForced, recentSearches.length]);

  useEffect(() => {
    if (recentSearches.length === 0 && historyViewForced) {
      setHistoryViewForced(false);
    }
  }, [recentSearches.length, historyViewForced]);

  useEffect(() => {
    if (!open || filterOpen) return;
    let cancelled = false;
    const excludeQueries = recentSearches.map((entry) => entry.query);
    getSuggestedSearches(userCacheKey, excludeQueries, 6).then((items) => {
      if (!cancelled) {
        setSuggestedSearches(items);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, filterOpen, userCacheKey, recentSearches]);

  // Populate Drive folder location options when filter dropdown opens
  useEffect(() => {
    if (!filterOpen) return;
    let cancelled = false;

    const toOption = (folder: DriveFile): GlobalSearchFolderOption => ({
      id: getEffectiveFileId(folder),
      name: folder.name,
      driveId: folder.driveId,
      shared: folder.shared,
    });

    const loadFolderOptions = async () => {
      const cached = await getCachedFolderOptions(userCacheKey);
      if (!cancelled && cached.length > 0) {
        setAvailableFolders(cached.map(toOption));
      }

      if (!isOnline) {
        setFoldersLoading(false);
        return;
      }

      setFoldersLoading(true);
      try {
        const liveFolders = await listFolders();
        if (cancelled) return;
        const merged = new Map<string, GlobalSearchFolderOption>();
        for (const f of cached) {
          const opt = toOption(f);
          merged.set(opt.id, opt);
        }
        for (const f of liveFolders) {
          const opt = toOption(f);
          merged.set(opt.id, opt);
        }
        setAvailableFolders(
          Array.from(merged.values()).sort((a, b) =>
            a.name.localeCompare(b.name)
          )
        );
        void indexFoldersCache(userCacheKey, liveFolders);
      } catch (err) {
        if (
          !cancelled &&
          err instanceof Error &&
          err.name === 'DriveAuthError'
        ) {
          onSessionExpired(err.message);
        }
      } finally {
        if (!cancelled) {
          setFoldersLoading(false);
        }
      }
    };

    void loadFolderOptions();
    return () => {
      cancelled = true;
    };
  }, [filterOpen, isOnline, userCacheKey, onSessionExpired]);

  const persistRecentSearch = useCallback(
    (
      searchQuery: string,
      searchScope: RecentSearchScope,
      targetFolder?: RecentSearchTarget,
      searchFileType?: GlobalSearchFileType,
      searchFolder?: RecentSearchTarget | null
    ) => {
      const trimmed = searchQuery.trim();
      if (!trimmed) return;
      setRecentSearches((prev) => {
        const next = recordRecentSearch(prev, {
          query: trimmed,
          scope: searchScope,
          targetFolder,
          fileType: searchFileType,
          folder: searchFolder,
        });
        saveRecentSearches(userCacheKey, next);
        return next;
      });
    },
    [userCacheKey]
  );

  const handleRemoveRecentSearch = (entryQuery: string) => {
    setRecentSearches((prev) => {
      const next = removeRecentSearch(prev, entryQuery);
      saveRecentSearches(userCacheKey, next);
      return next;
    });
  };

  const handleClearRecentSearches = () => {
    setRecentSearches([]);
    saveRecentSearches(userCacheKey, []);
    setHistoryViewForced(false);
    setHighlightedRecentIdx(-1);
  };

  const handleResetFilters = () => {
    setScope('all');
    setFileType('all');
    setSelectedFolder(null);
  };

  // Cmd/Ctrl+K shortcut to focus global search; Escape closes popovers
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setFilterOpen(false);
        setHistoryViewForced(false);
        inputRef.current?.focus();
        setOpen(true);
      } else if (e.key === 'Escape') {
        if (filterOpen) {
          setFilterOpen(false);
        } else if (historyViewForced) {
          setHistoryViewForced(false);
        } else {
          setOpen(false);
          inputRef.current?.blur();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [filterOpen, historyViewForced]);

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
        setFilterOpen(false);
        setHistoryViewForced(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Debounced search query with offline IndexedDB fallback
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed && !hasStrictFilter) {
      setResults([]);
      setError(null);
      setUsingCache(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const timer = setTimeout(async () => {
      if (!isOnline) {
        const cached = await searchCachedFolders(
          userCacheKey,
          trimmed,
          activeFilters
        );
        if (!cancelled) {
          setResults(cached);
          setUsingCache(true);
          setLoading(false);
        }
        return;
      }

      try {
        const files = await searchDriveGlobal(trimmed, activeFilters);
        if (!cancelled) {
          setResults(files);
          setUsingCache(false);
        }
        void indexFoldersCache(userCacheKey, files);
      } catch (err) {
        if (!cancelled) {
          if (isNetworkOfflineError(err)) {
            const cached = await searchCachedFolders(
              userCacheKey,
              trimmed,
              activeFilters
            );
            if (!cancelled) {
              setResults(cached);
              setUsingCache(true);
            }
          } else {
            const msg =
              err instanceof Error ? err.message : 'Unable to search Google Drive.';
            if (err instanceof Error && err.name === 'DriveAuthError') {
              onSessionExpired(msg);
            }
            setError(msg);
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    query,
    activeFilters,
    hasStrictFilter,
    userCacheKey,
    isOnline,
    onSessionExpired,
  ]);

  // Automatically record settled searches after results load so typed queries are saved even without pressing Enter
  useEffect(() => {
    const trimmed = query.trim();
    if (!showResultsPopover || trimmed.length < 2 || loading || error) {
      return;
    }
    const timer = setTimeout(() => {
      persistRecentSearch(trimmed, scope, undefined, fileType, selectedFolder);
    }, 1200);
    return () => clearTimeout(timer);
  }, [
    showResultsPopover,
    query,
    scope,
    fileType,
    selectedFolder,
    loading,
    error,
    persistRecentSearch,
  ]);

  const handleSelectResult = (file: DriveFile) => {
    const folderFlag = isFolder(file);
    persistRecentSearch(
      query,
      scope,
      folderFlag
        ? {
            id: getEffectiveFileId(file),
            name: file.name,
            driveId: file.driveId,
            shared: file.shared,
          }
        : undefined,
      fileType,
      selectedFolder
    );
    setOpen(false);
    setHistoryViewForced(false);
    if (folderFlag) {
      onOpenFolder(file);
      return;
    }
    const kind = getMediaKind(getEffectiveMimeType(file));
    if (kind) {
      onPreviewMedia(file);
      return;
    }
    if (file.webViewLink) {
      openSafeExternalUrl(file.webViewLink);
    }
  };

  const handleSelectRecentSearch = (entry: RecentSearchEntry) => {
    const nextFileType: GlobalSearchFileType = entry.fileType ?? 'all';
    const nextFolder: GlobalSearchFolderOption | null = entry.folder
      ? { ...entry.folder }
      : null;
    setScope(entry.scope);
    setFileType(nextFileType);
    setSelectedFolder(nextFolder);
    setQuery(entry.query);
    setHistoryViewForced(false);
    setHighlightedRecentIdx(-1);
    persistRecentSearch(
      entry.query,
      entry.scope,
      entry.targetFolder,
      nextFileType,
      nextFolder
    );
    setFilterOpen(false);
    setOpen(true);
    inputRef.current?.focus();
  };

  const handleJumpToRecentTarget = (entry: RecentSearchEntry) => {
    if (!entry.targetFolder) return;
    persistRecentSearch(
      entry.query,
      entry.scope,
      entry.targetFolder,
      entry.fileType ?? 'all',
      entry.folder ?? null
    );
    setOpen(false);
    setFilterOpen(false);
    setHistoryViewForced(false);
    onOpenFolder({
      id: entry.targetFolder.id,
      name: entry.targetFolder.name,
      mimeType: FOLDER_MIME,
      driveId: entry.targetFolder.driveId,
      shared: entry.targetFolder.shared,
    });
  };

  const handleSelectSuggestedSearch = (suggestion: SuggestedSearchItem) => {
    const folderFlag = isFolder(suggestion.file);
    persistRecentSearch(
      suggestion.query,
      'all',
      folderFlag
        ? {
            id: getEffectiveFileId(suggestion.file),
            name: suggestion.file.name,
            driveId: suggestion.file.driveId,
            shared: suggestion.file.shared,
          }
        : undefined,
      'all',
      null
    );
    setScope('all');
    setFileType('all');
    setSelectedFolder(null);
    setQuery(suggestion.query);
    setHistoryViewForced(false);
    setFilterOpen(false);
    setOpen(true);
    inputRef.current?.focus();
  };

  const handleOpenSuggestedItem = (suggestion: SuggestedSearchItem) => {
    const folderFlag = isFolder(suggestion.file);
    persistRecentSearch(
      suggestion.query,
      'all',
      folderFlag
        ? {
            id: getEffectiveFileId(suggestion.file),
            name: suggestion.file.name,
            driveId: suggestion.file.driveId,
            shared: suggestion.file.shared,
          }
        : undefined,
      'all',
      null
    );
    setOpen(false);
    setHistoryViewForced(false);
    if (folderFlag) {
      onOpenFolder(suggestion.file);
      return;
    }
    const kind = getMediaKind(getEffectiveMimeType(suggestion.file));
    if (kind) {
      onPreviewMedia(suggestion.file);
      return;
    }
    if (suggestion.file.webViewLink) {
      openSafeExternalUrl(suggestion.file.webViewLink);
    }
  };

  const renderIcon = (file: DriveFile) => {
    if (isFolder(file)) return <Folder className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />;
    const kind = getMediaKind(getEffectiveMimeType(file));
    if (kind === 'video') return <Film className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />;
    if (kind === 'image') return <ImageIcon className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />;
    if (kind === 'audio') return <Music className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />;
    return <FileText className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />;
  };

  const renderFileTypeIcon = (type: GlobalSearchFileType) => {
    if (type === 'video') return <Film className="h-3.5 w-3.5 shrink-0" />;
    if (type === 'audio') return <Music className="h-3.5 w-3.5 shrink-0" />;
    if (type === 'image') return <ImageIcon className="h-3.5 w-3.5 shrink-0" />;
    if (type === 'folder') return <Folder className="h-3.5 w-3.5 shrink-0" />;
    if (type === 'document') return <FileText className="h-3.5 w-3.5 shrink-0" />;
    return <Layers className="h-3.5 w-3.5 shrink-0" />;
  };

  const searchPlaceholder = hasStrictFilter
    ? `Search ${formatActiveFilterSummary(activeFilters)}...`
    : 'Search My Drive & Shared folders...';

  return (
    <div ref={containerRef} className="relative w-full max-w-lg">
      <div className="relative flex items-center rounded-lg border border-slate-200 bg-slate-50 transition-colors focus-within:border-blue-600 focus-within:bg-white dark:border-slate-700 dark:bg-slate-800 dark:focus-within:border-blue-500 dark:focus-within:bg-slate-800">
        <Search className="pointer-events-none ml-3 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onFocus={() => {
            setFilterOpen(false);
            setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setHistoryViewForced(false);
            setFilterOpen(false);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && navigableRecentList.length > 0) {
              e.preventDefault();
              setHighlightedRecentIdx((prev) =>
                prev < navigableRecentList.length - 1 ? prev + 1 : 0
              );
              return;
            }
            if (e.key === 'ArrowUp' && navigableRecentList.length > 0) {
              e.preventDefault();
              setHighlightedRecentIdx((prev) =>
                prev <= 0 ? navigableRecentList.length - 1 : prev - 1
              );
              return;
            }
            if (e.key === 'Enter') {
              if (
                highlightedRecentIdx >= 0 &&
                highlightedRecentIdx < navigableRecentList.length
              ) {
                e.preventDefault();
                handleSelectRecentSearch(navigableRecentList[highlightedRecentIdx]);
                return;
              }
              if (query.trim().length > 0) {
                persistRecentSearch(
                  query,
                  scope,
                  undefined,
                  fileType,
                  selectedFolder
                );
                setHistoryViewForced(false);
                setFilterOpen(false);
                setOpen(true);
              }
            }
          }}
          placeholder={searchPlaceholder}
          aria-label="Global Google Drive search"
          className="h-9 min-w-0 flex-1 bg-transparent pl-2 pr-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
        />
        {query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setHistoryViewForced(false);
              if (!hasStrictFilter) {
                setResults([]);
              }
              setFilterOpen(false);
              setOpen(true);
              inputRef.current?.focus();
            }}
            aria-label="Clear search"
            className="mr-1 rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <kbd className="pointer-events-none mr-1.5 hidden shrink-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-500 sm:inline-block">
            ⌘K
          </kbd>
        )}

        {recentSearches.length > 0 && (
          <button
            type="button"
            data-testid="global-search-history-toggle"
            onClick={() => {
              setFilterOpen(false);
              if (showRecentPopover) {
                if (shouldShowResults) {
                  setHistoryViewForced(false);
                } else {
                  setOpen(false);
                }
              } else {
                setHistoryViewForced(shouldShowResults);
                setOpen(true);
                inputRef.current?.focus();
              }
            }}
            aria-label="Recent search history"
            aria-expanded={showRecentPopover}
            title={`Recent searches (${recentSearches.length})`}
            className={`mr-1 inline-flex items-center justify-center rounded p-1 transition-colors ${
              showRecentPopover
                ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400'
                : 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
          </button>
        )}

        <div
          className="h-4 w-px shrink-0 bg-slate-200 dark:bg-slate-700"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={() => {
            setHistoryViewForced(false);
            setFilterOpen((prev) => {
              const next = !prev;
              if (!next && shouldShowResults) {
                setOpen(true);
              }
              return next;
            });
          }}
          aria-label="Filter search results"
          aria-expanded={filterOpen}
          aria-haspopup="dialog"
          className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-r-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${
            activeFilterCount > 0 || filterOpen
              ? 'bg-blue-50 text-blue-700 hover:bg-blue-100/80 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-950'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700/70 dark:hover:text-white'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">Filters</span>
          {activeFilterCount > 0 && (
            <span className="font-mono text-[11px] font-semibold tabular-nums">
              ({activeFilterCount})
            </span>
          )}
          <ChevronDown
            className={`h-3 w-3 shrink-0 transition-transform ${
              filterOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      {/* Filter Dropdown Panel */}
      {filterOpen && (
        <div
          role="dialog"
          aria-label="Search filters"
          className="absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/60">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
              <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Search Filters
            </span>
            <div className="flex items-center gap-2">
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset filters
                </button>
              )}
              <button
                type="button"
                onClick={() => setFilterOpen(false)}
                aria-label="Close search filters"
                className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-4 p-3.5">
            {/* File Type Filter */}
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                File Type
              </p>
              <div
                className="grid grid-cols-3 gap-1.5"
                role="group"
                aria-label="Filter by file type"
              >
                {FILE_TYPE_FILTER_OPTIONS.map((opt) => {
                  const selected = fileType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setFileType(opt.id)}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        selected
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                      }`}
                    >
                      {renderFileTypeIcon(opt.id)}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Folder Location Filter */}
            <div className="border-t border-slate-100 pt-3.5 dark:border-slate-800">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Folder Location
              </p>
              <div
                className="grid grid-cols-3 gap-1.5"
                role="group"
                aria-label="Filter by Drive scope"
              >
                {[
                  { id: 'all', label: 'All Drive' },
                  { id: 'my-drive', label: 'My Drive' },
                  { id: 'shared', label: 'Shared with Me' },
                ].map((loc) => {
                  const selected = selectedFolder === null && scope === loc.id;
                  return (
                    <button
                      key={loc.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setSelectedFolder(null);
                        setScope(loc.id as RecentSearchScope);
                      }}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        selected
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                      }`}
                    >
                      {loc.label}
                    </button>
                  );
                })}
              </div>

              {isSubfolderCurrent && currentFolder && (
                <button
                  type="button"
                  aria-pressed={selectedFolder?.id === currentFolder.id}
                  onClick={() =>
                    setSelectedFolder({
                      id: currentFolder.id,
                      name: currentFolder.name,
                    })
                  }
                  className={`mt-2 flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                    selectedFolder?.id === currentFolder.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                    <span className="truncate">
                      Current folder: {currentFolder.name}
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] opacity-75">
                    {selectedFolder?.id === currentFolder.id
                      ? 'Active'
                      : 'Select'}
                  </span>
                </button>
              )}

              <div className="mt-2.5">
                <label
                  htmlFor="global-search-folder-select"
                  className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Specific Drive folder
                </label>
                <select
                  id="global-search-folder-select"
                  aria-label="Restrict to folder"
                  value={selectedFolder?.id ?? ''}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    if (!nextId) {
                      setSelectedFolder(null);
                      return;
                    }
                    if (nextId === 'root') {
                      setSelectedFolder({
                        id: 'root',
                        name: 'My Drive (root)',
                      });
                      return;
                    }
                    const found = mergedFolderOptions.find(
                      (f) => f.id === nextId
                    );
                    if (found) {
                      setSelectedFolder(found);
                    }
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-blue-500"
                >
                  <option value="">Any folder (use scope above)</option>
                  <option value="root">My Drive (root folder only)</option>
                  {mergedFolderOptions.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                      {folder.shared ? ' (Shared)' : ''}
                    </option>
                  ))}
                </select>
                {foldersLoading && (
                  <p className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Loading Drive folders...
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/60">
            <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {activeFilterCount > 0
                ? formatActiveFilterSummary(activeFilters)
                : 'No active filters'}
            </span>
            <button
              type="button"
              onClick={() => {
                if (query.trim().length > 0) {
                  persistRecentSearch(
                    query,
                    scope,
                    undefined,
                    fileType,
                    selectedFolder
                  );
                }
                setHistoryViewForced(false);
                setFilterOpen(false);
                setOpen(true);
                inputRef.current?.focus();
              }}
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              Apply Filters
            </button>
          </div>
        </div>
      )}

      {/* Recent & Suggested Searches Popover (shown when input is empty or history view is toggled) */}
      {showRecentPopover && (
        <div className="absolute left-0 right-0 top-11 z-50 max-h-[28rem] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
          <section role="region" aria-label="Recent searches">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3.5 py-2 dark:border-slate-800 dark:bg-slate-800/60">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Clock className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                <span>Recent Searches</span>
                {recentSearches.length > 0 && (
                  <span className="font-mono text-[11px] font-medium text-slate-400 dark:text-slate-500 tabular-nums">
                    ({recentSearches.length})
                  </span>
                )}
              </span>
              <div className="flex items-center gap-3">
                {historyViewForced && shouldShowResults && (
                  <button
                    type="button"
                    onClick={() => setHistoryViewForced(false)}
                    className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Back to results
                  </button>
                )}
                {recentSearches.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearRecentSearches}
                    className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
                  >
                    Clear all
                  </button>
                )}
              </div>
            </div>

            {recentSearches.length === 0 ? (
              <div className="p-3.5 text-center text-xs text-slate-500 dark:text-slate-400">
                Your last 10 Drive searches will appear here for quick navigation.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {recentSearches.map((entry, idx) => {
                  const scopeLabel = entry.folder
                    ? `In ${entry.folder.name}`
                    : entry.scope === 'my-drive'
                      ? 'My Drive'
                      : entry.scope === 'shared'
                        ? 'Shared'
                        : 'All Drive';
                  const fileTypeLabel =
                    entry.fileType && entry.fileType !== 'all'
                      ? getFileTypeLabel(entry.fileType)
                      : null;
                  const isHighlighted = idx === highlightedRecentIdx;

                  return (
                    <div
                      key={`${entry.scope}:${entry.query.toLowerCase()}`}
                      onMouseEnter={() => setHighlightedRecentIdx(idx)}
                      className={`flex items-center justify-between gap-2 px-3.5 py-2 transition-colors ${
                        isHighlighted
                          ? 'bg-blue-50/70 dark:bg-blue-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectRecentSearch(entry)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <Clock
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isHighlighted
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                            {entry.query}
                          </p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                            <span className="truncate max-w-36">{scopeLabel}</span>
                            {fileTypeLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-medium text-blue-600 dark:text-blue-400">
                                  {fileTypeLabel}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">
                              {formatRelativeDate(new Date(entry.timestamp).toISOString())}
                            </span>
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {entry.targetFolder && (
                          <button
                            type="button"
                            onClick={() => handleJumpToRecentTarget(entry)}
                            title={`Jump to folder "${entry.targetFolder.name}"`}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-600 hover:border-blue-300 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-400 dark:hover:border-blue-700 dark:hover:bg-blue-950/60 whitespace-nowrap max-w-36"
                          >
                            <Folder className="h-3 w-3 shrink-0" />
                            <span className="truncate">{entry.targetFolder.name}</span>
                            <CornerDownLeft className="h-2.5 w-2.5 shrink-0 text-blue-400" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveRecentSearch(entry.query)}
                          aria-label={`Remove "${entry.query}" from recent searches`}
                          title="Remove from recent searches"
                          className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {suggestedSearches.length > 0 && !(historyViewForced && shouldShowResults) && (
            <section
              role="region"
              aria-label="Suggested searches"
              className="border-t border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3.5 py-2 dark:border-slate-800 dark:bg-slate-800/60">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Suggested Searches
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">From Drive cache</span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {suggestedSearches.map((suggestion) => {
                  const folderFlag = suggestion.reason === 'folder';
                  const canQuickOpen =
                    folderFlag ||
                    getMediaKind(getEffectiveMimeType(suggestion.file)) !== null ||
                    Boolean(suggestion.file.webViewLink);

                  return (
                    <div
                      key={suggestion.id}
                      className="flex items-center justify-between gap-2 px-3.5 py-2 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectSuggestedSearch(suggestion)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        {renderIcon(suggestion.file)}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                            {suggestion.query}
                          </p>
                          <p className="mt-0.5 truncate text-[11px] text-slate-400 dark:text-slate-500">
                            {suggestion.subtitle}
                          </p>
                        </div>
                      </button>

                      {canQuickOpen && (
                        <button
                          type="button"
                          onClick={() => handleOpenSuggestedItem(suggestion)}
                          title={
                            folderFlag
                              ? `Open folder "${suggestion.query}"`
                              : `Open "${suggestion.query}"`
                          }
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-300 whitespace-nowrap shrink-0"
                        >
                          <span>{folderFlag ? 'Open' : 'Preview'}</span>
                          <CornerDownLeft className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Results Popover */}
      {showResultsPopover && (
        <div
          className="absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
          role="region"
          aria-label="Search results"
        >
          {/* Scope Tabs */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/60">
            <div className="flex items-center gap-1">
              {[
                { id: 'all', label: 'All Drive' },
                { id: 'my-drive', label: 'My Drive' },
                { id: 'shared', label: 'Shared' },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setSelectedFolder(null);
                    setScope(s.id as 'all' | 'my-drive' | 'shared');
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    selectedFolder === null && scope === s.id
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-200 dark:border-slate-600 dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              {usingCache && (
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                  Cached offline
                </span>
              )}
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />}
            </div>
          </div>

          {/* Active Filters Strip */}
          {hasStrictFilter && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-blue-50/60 px-3 py-1.5 text-[11px] dark:border-slate-800 dark:bg-blue-950/30">
              <div className="flex flex-wrap items-center gap-2 min-w-0 text-blue-800 dark:text-blue-200">
                <span className="font-semibold">Active filters:</span>
                {fileType !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFileType('all')}
                    title="Clear file type filter"
                    className="inline-flex items-center gap-1 font-medium hover:text-blue-950 dark:hover:text-white"
                  >
                    <span>Type: {getFileTypeLabel(fileType)}</span>
                    <X className="h-3 w-3 opacity-70" />
                  </button>
                )}
                {fileType !== 'all' && selectedFolder && (
                  <span aria-hidden="true" className="opacity-40">
                    ·
                  </span>
                )}
                {selectedFolder && (
                  <button
                    type="button"
                    onClick={() => setSelectedFolder(null)}
                    title="Clear folder filter"
                    className="inline-flex items-center gap-1 font-medium hover:text-blue-950 dark:hover:text-white max-w-44"
                  >
                    <span className="truncate">
                      Folder: {getLocationFilterLabel(activeFilters)}
                    </span>
                    <X className="h-3 w-3 shrink-0 opacity-70" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setFilterOpen(true)}
                  className="font-medium text-blue-700 hover:underline dark:text-blue-300"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                >
                  Reset
                </button>
              </div>
            </div>
          )}

          {/* Matching Recent Searches Quick-Pick while typing */}
          {matchingRecentSearches.length > 0 && (
            <div
              role="region"
              aria-label="Matching recent searches"
              className="border-b border-slate-100 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40"
            >
              <div className="flex items-center justify-between px-3.5 pt-2 pb-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                  <Clock className="h-3 w-3" />
                  Recent Searches
                </span>
              </div>
              <div className="divide-y divide-slate-100/80 dark:divide-slate-800/80">
                {matchingRecentSearches.map((entry, idx) => {
                  const isHighlighted = idx === highlightedRecentIdx;
                  const metaLabel = entry.folder
                    ? entry.folder.name
                    : entry.fileType && entry.fileType !== 'all'
                      ? getFileTypeLabel(entry.fileType)
                      : entry.scope === 'my-drive'
                        ? 'My Drive'
                        : entry.scope === 'shared'
                          ? 'Shared'
                          : null;

                  return (
                    <div
                      key={`match:${entry.scope}:${entry.query.toLowerCase()}`}
                      onMouseEnter={() => setHighlightedRecentIdx(idx)}
                      className={`flex items-center justify-between gap-2 px-3.5 py-1.5 transition-colors ${
                        isHighlighted
                          ? 'bg-blue-50/80 dark:bg-blue-950/50'
                          : 'hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectRecentSearch(entry)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <Clock
                          className={`h-3 w-3 shrink-0 ${
                            isHighlighted
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        />
                        <span className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                          {entry.query}
                        </span>
                        {metaLabel && (
                          <span className="truncate text-[11px] text-slate-400 dark:text-slate-500">
                            · {metaLabel}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveRecentSearch(entry.query)}
                        aria-label={`Remove "${entry.query}" from recent searches`}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {error ? (
              <div className="p-4 text-xs text-red-600 dark:text-red-400">{error}</div>
            ) : loading && results.length === 0 ? (
              <div className="flex items-center justify-center gap-2 p-6 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                Searching {getLocationFilterLabel(activeFilters)}...
              </div>
            ) : results.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                <p>
                  {query.trim()
                    ? `No ${
                        fileType === 'all'
                          ? 'files or folders'
                          : `${getFileTypeLabel(fileType).toLowerCase()} items`
                      } matched "${query.trim()}"${
                        selectedFolder
                          ? ` in ${selectedFolder.name}`
                          : ''
                      }.`
                    : `No ${
                        fileType === 'all'
                          ? 'files'
                          : `${getFileTypeLabel(fileType).toLowerCase()} items`
                      } found in ${getLocationFilterLabel(activeFilters)}.`}
                </p>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="mt-2.5 inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset filters
                  </button>
                )}
              </div>
            ) : (
              results.map((file) => {
                const folderFlag = isFolder(file);
                const kind = getMediaKind(getEffectiveMimeType(file));
                const inBank = mediaBankIds.has(getEffectiveFileId(file));
                const ownerLabel = file.sharingUser?.displayName
                  ? `Shared by ${file.sharingUser.displayName}`
                  : file.shared
                    ? 'Shared'
                    : 'My Drive';

                return (
                  <div
                    key={file.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectResult(file)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      {renderIcon(file)}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {file.name}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>{ownerLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {formatRelativeDate(file.modifiedTime || file.sharedWithMeTime)}
                          </span>
                          {!folderFlag && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{formatBytes(file.size)}</span>
                            </>
                          )}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {kind && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            persistRecentSearch(
                              query,
                              scope,
                              undefined,
                              fileType,
                              selectedFolder
                            );
                            onAddToMediaBank(file);
                          }}
                          disabled={inBank}
                          title={inBank ? 'Already in Media Bank' : 'Add to Media Bank'}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-blue-600 hover:bg-blue-50 disabled:text-slate-400 dark:text-blue-400 dark:hover:bg-blue-950/60 dark:disabled:text-slate-600 whitespace-nowrap"
                        >
                          <Layers className="h-3 w-3" />
                          <span>{inBank ? 'In Bank' : 'Add'}</span>
                        </button>
                      )}
                      {(() => {
                        const safeLink = getSafeExternalUrl(file.webViewLink);
                        if (!safeLink || folderFlag) return null;
                        return (
                          <a
                            href={safeLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open in Google Drive"
                            onClick={(e) => {
                              e.stopPropagation();
                              persistRecentSearch(
                                query,
                                scope,
                                undefined,
                                fileType,
                                selectedFolder
                              );
                            }}
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        );
                      })()}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
