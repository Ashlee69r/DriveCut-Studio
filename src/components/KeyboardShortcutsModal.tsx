import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Info,
  Keyboard,
  LayoutGrid,
  List,
  Search,
  X,
} from 'lucide-react';
import {
  buildShortcutCheatSheetText,
  flattenShortcutBindings,
  ShortcutGroupId,
  ShortcutHelpGroup,
  WORKSPACE_SHORTCUT_GROUPS,
} from '../lib/keyboardShortcuts';
import { DriveSection } from '../types/drive';

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeSection?: DriveSection;
}

type ModalViewMode = 'sections' | 'cheat-sheet';

interface SectionTooltipTriggerProps {
  group: ShortcutHelpGroup;
  isOpen: boolean;
  isPinned: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onTogglePin: () => void;
  onDismiss: () => void;
  align?: 'left' | 'right';
}

const SectionTooltipTrigger: React.FC<SectionTooltipTriggerProps> = ({
  group,
  isOpen,
  isPinned,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  onTogglePin,
  onDismiss,
  align = 'left',
}) => {
  if (!group.sectionTooltip) return null;
  const tooltip = group.sectionTooltip;
  const tooltipId = `shortcut-section-tooltip-${group.id}`;

  return (
    <div
      className="relative inline-flex items-center"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <button
        type="button"
        onClick={onTogglePin}
        onFocus={onFocus}
        onBlur={onBlur}
        aria-label={`${group.shortLabel} section tips`}
        aria-expanded={isOpen}
        aria-describedby={isOpen ? tooltipId : undefined}
        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 ${
          isOpen
            ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:bg-slate-700 dark:hover:text-white'
        }`}
      >
        <Info className="h-3 w-3 shrink-0" />
        <span>Tips</span>
      </button>

      {isOpen && (
        <div
          id={tooltipId}
          role="tooltip"
          data-testid={`section-tooltip-${group.id}`}
          className={`absolute top-full z-30 mt-2 w-80 max-w-[calc(100vw-3rem)] rounded-lg border border-slate-200 bg-slate-900 p-3.5 text-left text-slate-100 shadow-lg dark:border-slate-700 dark:bg-slate-800 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-white">{tooltip.title}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                {tooltip.summary}
              </p>
            </div>
            {isPinned && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismiss();
                }}
                aria-label={`Dismiss ${group.shortLabel} section tips`}
                className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <p className="mt-2.5 border-t border-slate-700/80 pt-2 text-[11px] text-slate-300">
            <span className="font-semibold text-blue-300">Scope: </span>
            {tooltip.whenActive}
          </p>

          <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-slate-200">
            {tooltip.workflowTips.map((tipText) => (
              <li key={tipText} className="flex items-start gap-1.5">
                <span aria-hidden="true" className="mt-1 text-blue-400">
                  ·
                </span>
                <span>{tipText}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  isOpen,
  onClose,
  activeSection,
}) => {
  const [viewMode, setViewMode] = useState<ModalViewMode>('sections');
  const [groupFilter, setGroupFilter] = useState<'all' | ShortcutGroupId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hoveredSectionTooltip, setHoveredSectionTooltip] =
    useState<ShortcutGroupId | null>(null);
  const [pinnedSectionTooltip, setPinnedSectionTooltip] =
    useState<ShortcutGroupId | null>(null);
  const [activeItemTooltipKey, setActiveItemTooltipKey] = useState<string | null>(
    null
  );
  const [pinnedItemTooltipKey, setPinnedItemTooltipKey] = useState<string | null>(
    null
  );
  const [copiedCheatSheet, setCopiedCheatSheet] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setViewMode('sections');
    setGroupFilter('all');
    setSearchQuery('');
    setHoveredSectionTooltip(null);
    setPinnedSectionTooltip(null);
    setActiveItemTooltipKey(null);
    setPinnedItemTooltipKey(null);
    setCopiedCheatSheet(false);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const totalBindingCount = useMemo(
    () =>
      WORKSPACE_SHORTCUT_GROUPS.reduce(
        (sum, group) => sum + group.items.length,
        0
      ),
    []
  );

  const visibleGroups = useMemo(() => {
    if (groupFilter === 'all') return WORKSPACE_SHORTCUT_GROUPS;
    return WORKSPACE_SHORTCUT_GROUPS.filter((g) => g.id === groupFilter);
  }, [groupFilter]);

  const filteredCheatSheetBindings = useMemo(
    () =>
      flattenShortcutBindings(WORKSPACE_SHORTCUT_GROUPS, {
        groupFilter,
        query: searchQuery,
      }),
    [groupFilter, searchQuery]
  );

  const cheatSheetSections = useMemo(() => {
    return visibleGroups
      .map((group) => ({
        group,
        bindings: filteredCheatSheetBindings.filter(
          (binding) => binding.groupId === group.id
        ),
      }))
      .filter((entry) => entry.bindings.length > 0);
  }, [visibleGroups, filteredCheatSheetBindings]);

  const handleCopyCheatSheet = async () => {
    const groupsToCopy =
      groupFilter === 'all'
        ? WORKSPACE_SHORTCUT_GROUPS
        : WORKSPACE_SHORTCUT_GROUPS.filter((g) => g.id === groupFilter);
    const plainText = buildShortcutCheatSheetText(groupsToCopy);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(plainText);
      }
    } catch {
      // Clipboard API may be unavailable in restricted frames; still confirm action cleanly
    }
    setCopiedCheatSheet(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedCheatSheet(false);
      copyTimerRef.current = null;
    }, 2000);
  };

  if (!isOpen) return null;

  const isSectionTooltipOpen = (groupId: ShortcutGroupId) =>
    pinnedSectionTooltip === groupId || hoveredSectionTooltip === groupId;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] dark:bg-slate-950/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="keyboard-shortcuts-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={`flex max-h-[88vh] w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl transition-all duration-150 dark:border-slate-800 dark:bg-slate-900 ${
          viewMode === 'cheat-sheet' ? 'max-w-4xl' : 'max-w-2xl'
        }`}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 shrink-0 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <Keyboard className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2
                id="keyboard-shortcuts-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Keyboard Shortcuts
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Global workspace navigation, Media Bank actions, and Video Studio timeline controls.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              role="tablist"
              aria-label="Shortcuts display mode"
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'sections'}
                onClick={() => {
                  setViewMode('sections');
                  setPinnedSectionTooltip(null);
                  setPinnedItemTooltipKey(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'sections'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>Sections</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'cheat-sheet'}
                onClick={() => {
                  setViewMode('cheat-sheet');
                  setPinnedSectionTooltip(null);
                  setPinnedItemTooltipKey(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'cheat-sheet'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Cheat Sheet</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              aria-label="Close keyboard shortcuts"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Category filter bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-2.5 shrink-0 dark:border-slate-800 dark:bg-slate-800/50">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setGroupFilter('all')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                groupFilter === 'all'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              All Shortcuts
            </button>
            {WORKSPACE_SHORTCUT_GROUPS.map((group) => {
              const isCurrentContext =
                (group.id === 'media-bank' && activeSection === 'media-bank') ||
                (group.id === 'video-studio' && activeSection === 'video-studio');
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => setGroupFilter(group.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    groupFilter === group.id
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{group.shortLabel}</span>
                  {isCurrentContext && (
                    <span
                      className={`text-[10px] font-semibold ${
                        groupFilter === group.id
                          ? 'text-blue-100'
                          : 'text-blue-700 dark:text-blue-400'
                      }`}
                    >
                      Active
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
            {viewMode === 'cheat-sheet'
              ? `${filteredCheatSheetBindings.length} of ${totalBindingCount} bindings`
              : `${totalBindingCount} bindings`}
          </span>
        </div>

        {/* Cheat Sheet Search & Actions Toolbar */}
        {viewMode === 'cheat-sheet' && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-white px-5 py-2.5 shrink-0 dark:border-slate-800 dark:bg-slate-900">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Filter keyboard bindings"
                placeholder="Filter bindings by key, action, or section..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50/60 py-1.5 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-800"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear binding search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleCopyCheatSheet}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {copiedCheatSheet ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Copied Cheat Sheet</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Copy Cheat Sheet</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* Body */}
        {viewMode === 'sections' ? (
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-5 pt-2 pb-16 dark:divide-slate-800">
            {visibleGroups.map((group) => {
              const showItemTooltips =
                group.id === 'media-bank' || group.id === 'video-studio';
              return (
                <div key={group.id} className="py-3.5">
                  <div className="mb-2.5 flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          {group.title}
                        </p>
                        <SectionTooltipTrigger
                          group={group}
                          isOpen={isSectionTooltipOpen(group.id)}
                          isPinned={pinnedSectionTooltip === group.id}
                          onMouseEnter={() => setHoveredSectionTooltip(group.id)}
                          onMouseLeave={() =>
                            setHoveredSectionTooltip((prev) =>
                              prev === group.id ? null : prev
                            )
                          }
                          onFocus={() => setHoveredSectionTooltip(group.id)}
                          onBlur={() =>
                            setHoveredSectionTooltip((prev) =>
                              prev === group.id ? null : prev
                            )
                          }
                          onTogglePin={() =>
                            setPinnedSectionTooltip((prev) =>
                              prev === group.id ? null : group.id
                            )
                          }
                          onDismiss={() => {
                            setPinnedSectionTooltip(null);
                            setHoveredSectionTooltip(null);
                          }}
                        />
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {group.subtitle}
                      </p>
                    </div>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      {group.items.length} shortcuts
                    </span>
                  </div>

                  <ul className="space-y-2">
                    {group.items.map((item) => {
                      const itemKey = `${group.id}-${item.description}`;
                      const isItemTooltipOpen =
                        showItemTooltips &&
                        Boolean(item.tooltip) &&
                        (pinnedItemTooltipKey === itemKey ||
                          activeItemTooltipKey === itemKey);

                      return (
                        <li
                          key={itemKey}
                          className="flex items-center justify-between gap-4 text-sm"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-slate-700 dark:text-slate-300">
                              {item.description}
                            </span>
                            {showItemTooltips && item.tooltip && (
                              <span
                                className="relative inline-flex items-center shrink-0"
                                onMouseEnter={() =>
                                  setActiveItemTooltipKey(itemKey)
                                }
                                onMouseLeave={() =>
                                  setActiveItemTooltipKey((prev) =>
                                    prev === itemKey ? null : prev
                                  )
                                }
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPinnedItemTooltipKey((prev) =>
                                      prev === itemKey ? null : itemKey
                                    )
                                  }
                                  onFocus={() => setActiveItemTooltipKey(itemKey)}
                                  onBlur={() =>
                                    setActiveItemTooltipKey((prev) =>
                                      prev === itemKey ? null : prev
                                    )
                                  }
                                  aria-label={`Details for ${item.description}`}
                                  aria-expanded={isItemTooltipOpen}
                                  className={`rounded p-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                                    isItemTooltipOpen
                                      ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400'
                                      : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                                  }`}
                                >
                                  <Info className="h-3.5 w-3.5" />
                                </button>
                                {isItemTooltipOpen && (
                                  <div
                                    role="tooltip"
                                    className="absolute left-0 top-full z-30 mt-1.5 w-64 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-[11px] leading-relaxed text-slate-100 shadow-lg dark:border-slate-600 dark:bg-slate-800"
                                  >
                                    <p className="font-semibold text-white">
                                      {item.category ?? group.shortLabel}
                                    </p>
                                    <p className="mt-0.5 text-slate-200">
                                      {item.tooltip}
                                    </p>
                                  </div>
                                )}
                              </span>
                            )}
                          </div>

                          <span className="flex items-center gap-1 shrink-0">
                            {item.keys.map((keyLabel, idx) => (
                              <React.Fragment
                                key={`${itemKey}-${keyLabel}`}
                              >
                                {idx > 0 && (
                                  <span className="text-xs text-slate-400 dark:text-slate-500">
                                    +
                                  </span>
                                )}
                                <kbd className="inline-flex min-w-6 items-center justify-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                  {keyLabel}
                                </kbd>
                              </React.Fragment>
                            ))}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        ) : (
          <div
            role="tabpanel"
            aria-label="Keyboard shortcuts cheat sheet"
            data-testid="shortcuts-cheat-sheet"
            className="flex-1 overflow-y-auto px-5 py-4 pb-16"
          >
            {cheatSheetSections.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-6 py-10 text-center dark:border-slate-700 dark:bg-slate-800/40">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  No keyboard bindings match "{searchQuery}".
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Try searching by a key name (like Alt, Space, Ctrl, or S) or an action word.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setGroupFilter('all');
                  }}
                  className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Reset Filter
                </button>
              </div>
            ) : (
              <div
                className={`grid gap-5 ${
                  cheatSheetSections.length >= 3
                    ? 'grid-cols-1 md:grid-cols-3'
                    : cheatSheetSections.length === 2
                      ? 'grid-cols-1 md:grid-cols-2'
                      : 'grid-cols-1'
                }`}
              >
                {cheatSheetSections.map(({ group, bindings }) => {
                  const isCurrentContext =
                    (group.id === 'media-bank' &&
                      activeSection === 'media-bank') ||
                    (group.id === 'video-studio' &&
                      activeSection === 'video-studio');
                  return (
                    <section
                      key={group.id}
                      aria-label={`${group.shortLabel} cheat sheet`}
                      className="flex flex-col border-t border-slate-200 pt-3 dark:border-slate-800"
                    >
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <h3 className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {group.title}
                          </h3>
                          {isCurrentContext && (
                            <span className="text-[10px] font-semibold text-blue-700 dark:text-blue-400 shrink-0">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <SectionTooltipTrigger
                            group={group}
                            isOpen={isSectionTooltipOpen(group.id)}
                            isPinned={pinnedSectionTooltip === group.id}
                            onMouseEnter={() =>
                              setHoveredSectionTooltip(group.id)
                            }
                            onMouseLeave={() =>
                              setHoveredSectionTooltip((prev) =>
                                prev === group.id ? null : prev
                              )
                            }
                            onFocus={() => setHoveredSectionTooltip(group.id)}
                            onBlur={() =>
                              setHoveredSectionTooltip((prev) =>
                                prev === group.id ? null : prev
                              )
                            }
                            onTogglePin={() =>
                              setPinnedSectionTooltip((prev) =>
                                prev === group.id ? null : group.id
                              )
                            }
                            onDismiss={() => {
                              setPinnedSectionTooltip(null);
                              setHoveredSectionTooltip(null);
                            }}
                            align={group.id === 'video-studio' ? 'right' : 'left'}
                          />
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                            {bindings.length}
                          </span>
                        </div>
                      </div>

                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {bindings.map((binding) => (
                          <div
                            key={binding.id}
                            title={binding.tooltip}
                            className="flex items-start justify-between gap-2.5 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="leading-snug text-slate-800 dark:text-slate-200">
                                {binding.description}
                              </p>
                              <p className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                                {binding.category}
                              </p>
                            </div>
                            <span className="flex flex-wrap items-center justify-end gap-1 shrink-0 pt-0.5">
                              {binding.keys.map((keyLabel, idx) => (
                                <React.Fragment
                                  key={`${binding.id}-${keyLabel}`}
                                >
                                  {idx > 0 && (
                                    <span className="text-[10px] text-slate-400 dark:text-slate-500">
                                      +
                                    </span>
                                  )}
                                  <kbd className="inline-flex min-w-5 items-center justify-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                    {keyLabel}
                                  </kbd>
                                </React.Fragment>
                              ))}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-500 shrink-0 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400">
          <span>Shortcuts pause automatically while typing in inputs.</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
