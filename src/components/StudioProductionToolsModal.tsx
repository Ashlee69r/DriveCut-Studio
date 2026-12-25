import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Stamp,
  Subtitles,
  Trash2,
  X,
} from 'lucide-react';
import {
  AspectRatioOption,
  DriveFile,
  RenderPresetId,
  TimelineClip,
  WatermarkConfig,
} from '../types/drive';
import type { StudioBrandKit } from '../lib/brandKit';
import { WatermarkOverlayEditor } from './studio/WatermarkOverlayEditor';
import {
  deleteStudioProject,
  loadStudioProjects,
  saveStudioProjects,
  StudioProjectDraft,
  upsertStudioProject,
} from '../lib/studioProjects';
import {
  BUILT_IN_STUDIO_TEMPLATES,
  loadCustomStudioTemplates,
  saveCustomStudioTemplates,
  StudioOverlayTemplate,
} from '../lib/studioTemplates';
import {
  buildSubtitleCuesFromClips,
  buildTimelineChapters,
  formatSrtSubtitles,
  formatVttSubtitles,
  formatYouTubeChapters,
} from '../lib/subtitlesAndChapters';
import { formatRenderTimecode } from '../lib/videoPresets';
import {
  buildSrtFromAiCaptions,
  buildVttFromAiCaptions,
  GeneratedStudioCaption,
  GeneratedStudioMetadata,
  generateStudioCaptionsAndMetadata,
} from '../lib/geminiStudioMetadata';
import {
  buildCmx3600Edl,
  buildFcpxmlDocument,
  buildPremiereXmlDocument,
  type NleFrameRate,
} from '../lib/nleInterchange';

export type StudioToolsModalTab = 'projects' | 'templates' | 'chapters' | 'ai-metadata';

interface StudioProductionToolsModalProps {
  isOpen: boolean;
  initialTab: StudioToolsModalTab;
  userCacheKey: string;
  activeProjectName: string;
  clips: TimelineClip[];
  selectedClip: TimelineClip | null;
  aspectRatio: AspectRatioOption;
  presetId: RenderPresetId;
  exportFormat: 'webm' | 'mp4';
  bgAudioFile: DriveFile | null;
  bgAudioVolume: number;
  audioDuckingEnabled: boolean;
  audioDuckingLevel: number;
  watermark: WatermarkConfig;
  onChangeWatermark: (next: WatermarkConfig) => void;
  imageFilesInBank?: DriveFile[];
  totalDurationSec?: number;
  brandKit?: StudioBrandKit;
  onApplyTextOverlayTemplate: (
    text: string,
    position: 'center' | 'lower-third' | 'top',
    scope: 'selected' | 'all'
  ) => void;
  onApplyAiCaptionsToClips?: (captions: GeneratedStudioCaption[]) => void;
  onLoadProject: (project: StudioProjectDraft) => void;
  onActiveProjectNameChange: (name: string) => void;
  onNotify?: (toast: {
    variant: 'success' | 'info' | 'warning' | 'error';
    title: string;
    description?: string;
  }) => void;
  onClose: () => void;
}

function triggerTextFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const StudioProductionToolsModal: React.FC<StudioProductionToolsModalProps> = ({
  isOpen,
  initialTab,
  userCacheKey,
  activeProjectName,
  clips,
  selectedClip,
  aspectRatio,
  presetId,
  exportFormat,
  bgAudioFile,
  bgAudioVolume,
  audioDuckingEnabled,
  audioDuckingLevel,
  watermark,
  onChangeWatermark,
  imageFilesInBank,
  totalDurationSec,
  brandKit,
  onApplyTextOverlayTemplate,
  onApplyAiCaptionsToClips,
  onLoadProject,
  onActiveProjectNameChange,
  onNotify,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<StudioToolsModalTab>(initialTab);
  const [projects, setProjects] = useState<StudioProjectDraft[]>(() =>
    loadStudioProjects(userCacheKey)
  );
  const [projectNameInput, setProjectNameInput] = useState(
    activeProjectName || 'Untitled Project'
  );
  const [customTemplates, setCustomTemplates] = useState<StudioOverlayTemplate[]>(() =>
    loadCustomStudioTemplates(userCacheKey)
  );
  const [newTemplateName, setNewTemplateName] = useState('');
  const [includeUntextedClips, setIncludeUntextedClips] = useState(true);
  const [copiedChapters, setCopiedChapters] = useState(false);
  const [aiTone, setAiTone] = useState('Engaging creator');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<GeneratedStudioMetadata | null>(null);
  const [copiedAiDescription, setCopiedAiDescription] = useState(false);
  const [nleFps, setNleFps] = useState<NleFrameRate>(30);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setProjects(loadStudioProjects(userCacheKey));
    setCustomTemplates(loadCustomStudioTemplates(userCacheKey));
    setProjectNameInput(activeProjectName || 'Untitled Project');
  }, [isOpen, initialTab, userCacheKey, activeProjectName]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const chapters = useMemo(() => buildTimelineChapters(clips), [clips]);
  const youtubeChaptersText = useMemo(() => formatYouTubeChapters(chapters), [chapters]);
  const subtitleCues = useMemo(
    () => buildSubtitleCuesFromClips(clips, { includeUntextedClips }),
    [clips, includeUntextedClips]
  );
  const srtText = useMemo(() => formatSrtSubtitles(subtitleCues), [subtitleCues]);
  const vttText = useMemo(() => formatVttSubtitles(subtitleCues), [subtitleCues]);
  const edlText = useMemo(
    () =>
      buildCmx3600Edl(clips, {
        projectName: activeProjectName || 'DriveCut Studio Sequence',
        aspectRatio,
        fps: nleFps,
      }),
    [clips, activeProjectName, aspectRatio, nleFps]
  );

  if (!isOpen) return null;

  const allTemplates = [...BUILT_IN_STUDIO_TEMPLATES, ...customTemplates];

  const handleSaveProject = () => {
    if (clips.length === 0) {
      onNotify?.({
        variant: 'warning',
        title: 'Add clips before saving',
        description: 'Place at least one clip on the timeline to save a project draft.',
      });
      return;
    }
    const cleanName = projectNameInput.trim() || 'Untitled Project';
    const { projects: next, saved } = upsertStudioProject(projects, {
      name: cleanName,
      clips,
      aspectRatio,
      presetId,
      exportFormat,
      bgAudioFile,
      bgAudioVolume,
      audioDuckingEnabled,
      audioDuckingLevel,
      watermark,
    });
    setProjects(next);
    saveStudioProjects(userCacheKey, next);
    onActiveProjectNameChange(saved.name);
    onNotify?.({
      variant: 'success',
      title: 'Project draft saved',
      description: `Saved "${saved.name}" with ${saved.clips.length} clip${saved.clips.length === 1 ? '' : 's'}.`,
    });
  };

  const handleDeleteProject = (project: StudioProjectDraft) => {
    const next = deleteStudioProject(projects, project.id);
    setProjects(next);
    saveStudioProjects(userCacheKey, next);
    if (activeProjectName.trim().toLowerCase() === project.name.trim().toLowerCase()) {
      onActiveProjectNameChange('Untitled Project');
    }
    onNotify?.({
      variant: 'info',
      title: 'Project draft deleted',
      description: `Removed "${project.name}" from saved drafts.`,
    });
  };

  const handleSaveCurrentAsTemplate = (kind: 'overlay' | 'watermark') => {
    const cleanName =
      newTemplateName.trim() ||
      (kind === 'watermark'
        ? `Watermark · ${watermark.text || 'Brand'}`
        : `Overlay · ${selectedClip?.overlayText.slice(0, 24) || 'Custom'}`);
    const tpl: StudioOverlayTemplate =
      kind === 'watermark'
        ? {
            id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: cleanName,
            kind: 'watermark',
            builtIn: false,
            watermark: { ...watermark, enabled: true },
            createdAt: Date.now(),
          }
        : {
            id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: cleanName,
            kind:
              selectedClip?.overlayPosition === 'lower-third' ? 'lower-third' : 'title-card',
            builtIn: false,
            overlayText: selectedClip?.overlayText || 'Title Overlay',
            overlayPosition: selectedClip?.overlayPosition || 'lower-third',
            createdAt: Date.now(),
          };
    const next = [tpl, ...customTemplates];
    setCustomTemplates(next);
    saveCustomStudioTemplates(userCacheKey, next);
    setNewTemplateName('');
    onNotify?.({
      variant: 'success',
      title: 'Template saved',
      description: `"${tpl.name}" is ready to reuse in Video Studio.`,
    });
  };

  const handleDeleteTemplate = (tplId: string) => {
    const next = customTemplates.filter((t) => t.id !== tplId);
    setCustomTemplates(next);
    saveCustomStudioTemplates(userCacheKey, next);
  };

  const handleCopyChapters = async () => {
    if (!youtubeChaptersText) return;
    try {
      await navigator.clipboard.writeText(youtubeChaptersText);
      setCopiedChapters(true);
      window.setTimeout(() => setCopiedChapters(false), 1800);
    } catch {
      onNotify?.({
        variant: 'warning',
        title: 'Clipboard unavailable',
        description: 'Select and copy the chapter timestamps directly from the preview box.',
      });
    }
  };

  const slugName = (activeProjectName || 'drivecut-timeline')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'drivecut-timeline';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Video Studio Production Tools"
      data-testid="studio-production-tools-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Studio Production Tools
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Manage saved project drafts, reusable overlay &amp; watermark templates, and chapter / caption exports.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Studio Production Tools"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 px-5 py-2">
          {[
            { id: 'projects' as const, label: `Projects (${projects.length})`, icon: FolderOpen },
            { id: 'templates' as const, label: 'Templates & Watermark', icon: Stamp },
            { id: 'chapters' as const, label: 'Chapters & Subtitles', icon: Subtitles },
            { id: 'ai-metadata' as const, label: 'AI Captions & SEO', icon: Sparkles },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`studio-tools-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {activeTab === 'projects' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Save Current Timeline as Draft
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Saves clip order, trims, speeds, filters, overlays, watermark, background music, ducking, and export preset locally for this account.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSaveProject();
                  }}
                  className="mt-3 flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={projectNameInput}
                    onChange={(e) => setProjectNameInput(e.target.value)}
                    placeholder="e.g. Q4 Product Launch Cut"
                    maxLength={80}
                    className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    data-testid="save-project-draft-btn"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Draft ({clips.length} clips)
                  </button>
                </form>
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Saved Project Drafts
                </h3>
                {projects.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No saved project drafts yet. Save your active timeline above to switch between edits anytime.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                    {projects.map((proj) => {
                      const totalDur = proj.clips.reduce((acc, c) => acc + c.durationSec, 0);
                      const isCurrent =
                        activeProjectName.trim().toLowerCase() === proj.name.trim().toLowerCase();
                      return (
                        <div
                          key={proj.id}
                          className={`flex items-center justify-between gap-3 px-4 py-3 ${
                            isCurrent
                              ? 'bg-blue-50/50 dark:bg-blue-950/20'
                              : 'bg-white dark:bg-slate-900'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {proj.name}
                              {isCurrent && (
                                <span className="ml-2 text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                                  Active
                                </span>
                              )}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                              {proj.clips.length} clip{proj.clips.length === 1 ? '' : 's'} ·{' '}
                              {formatRenderTimecode(totalDur)} · {proj.aspectRatio} ·{' '}
                              {proj.exportFormat.toUpperCase()} · Updated{' '}
                              {new Date(proj.updatedAt).toLocaleDateString()}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                onLoadProject(proj);
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                              Load
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteProject(proj)}
                              aria-label={`Delete project ${proj.name}`}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'templates' && (
            <div className="space-y-5">
              {/* Customizable Watermark & Logo Overlay Editor */}
              <WatermarkOverlayEditor
                watermark={watermark}
                onChangeWatermark={onChangeWatermark}
                aspectRatio={aspectRatio}
                totalDurationSec={totalDurationSec}
                imageFilesInBank={imageFilesInBank}
                brandKit={brandKit}
                onNotify={onNotify}
              />

              {/* Save custom template */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-3">
                <input
                  type="text"
                  value={newTemplateName}
                  onChange={(e) => setNewTemplateName(e.target.value)}
                  placeholder="New template name…"
                  maxLength={50}
                  className="flex-1 min-w-[160px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={!selectedClip}
                  onClick={() => handleSaveCurrentAsTemplate('overlay')}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save Clip Text Style
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveCurrentAsTemplate('watermark')}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save Watermark Preset
                </button>
              </div>

              {/* Template gallery */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {allTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {tpl.name}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {tpl.watermark
                            ? `Watermark · ${tpl.watermark.position} · "${tpl.watermark.text}"`
                            : `${tpl.overlayPosition} · "${tpl.overlayText}"`}
                        </p>
                      </div>
                      {!tpl.builtIn && (
                        <button
                          type="button"
                          onClick={() => handleDeleteTemplate(tpl.id)}
                          aria-label={`Delete template ${tpl.name}`}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 pt-1">
                      {tpl.watermark ? (
                        <button
                          type="button"
                          onClick={() => {
                            onChangeWatermark({ ...tpl.watermark!, enabled: true });
                            onNotify?.({
                              variant: 'success',
                              title: 'Watermark template applied',
                              description: tpl.name,
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-900 dark:bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-white dark:text-slate-900 hover:opacity-90 whitespace-nowrap"
                        >
                          <Stamp className="h-3 w-3" />
                          Apply Watermark
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={!selectedClip}
                            onClick={() => {
                              onApplyTextOverlayTemplate(
                                tpl.overlayText || '',
                                tpl.overlayPosition || 'lower-third',
                                'selected'
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                          >
                            Apply to Clip
                          </button>
                          <button
                            type="button"
                            disabled={clips.length === 0}
                            onClick={() => {
                              onApplyTextOverlayTemplate(
                                tpl.overlayText || '',
                                tpl.overlayPosition || 'lower-third',
                                'all'
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                          >
                            <Layers className="h-3 w-3" />
                            Apply All
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'chapters' && (
            <div className="space-y-5">
              {/* YouTube Chapters */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      YouTube Chapter Markers ({chapters.length})
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Generated automatically from clip boundaries and overlay titles.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={chapters.length === 0}
                      onClick={() => void handleCopyChapters()}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      {copiedChapters ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedChapters ? 'Copied' : 'Copy Chapters'}
                    </button>
                    <button
                      type="button"
                      disabled={chapters.length === 0}
                      onClick={() =>
                        triggerTextFileDownload(
                          `${slugName}-chapters.txt`,
                          youtubeChaptersText,
                          'text/plain;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      .TXT
                    </button>
                  </div>
                </div>
                <pre className="max-h-36 overflow-auto rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-3 font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
                  {youtubeChaptersText || 'Add clips to the timeline to generate chapter timestamps.'}
                </pre>
              </div>

              {/* Subtitles (.SRT / .VTT) */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Subtitle / Caption Track ({subtitleCues.length} cues)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Export timed captions from timeline overlay text for YouTube, Vimeo, or HTML5 players.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="download-srt-btn"
                      disabled={subtitleCues.length === 0}
                      onClick={() =>
                        triggerTextFileDownload(
                          `${slugName}.srt`,
                          srtText,
                          'application/x-subrip;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download .SRT
                    </button>
                    <button
                      type="button"
                      data-testid="download-vtt-btn"
                      disabled={subtitleCues.length === 0}
                      onClick={() =>
                        triggerTextFileDownload(
                          `${slugName}.vtt`,
                          vttText,
                          'text/vtt;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download .VTT
                    </button>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeUntextedClips}
                    onChange={(e) => setIncludeUntextedClips(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-blue-600"
                  />
                  Fallback to clip filenames when overlay text is empty
                </label>

                <pre className="max-h-44 overflow-auto rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-3 font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
                  {srtText || 'Add overlay text to clips (or enable filename fallback) to generate SRT/VTT captions.'}
                </pre>
              </div>

              {/* Pro NLE Round-Trip Interchange (.EDL / .FCPXML / .XML) */}
              <div
                className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3"
                data-testid="nle-interchange-panel"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Pro NLE Round-Trip Export (DaVinci Resolve, Premiere Pro &amp; Final Cut Pro)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Export exact timeline cuts, trim points, transitions, and caption markers to finish grading in desktop NLEs.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label="NLE export frame rate"
                      value={nleFps}
                      onChange={(e) => setNleFps(Number(e.target.value) as NleFrameRate)}
                      data-testid="nle-fps-select"
                      className="h-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 text-xs font-mono text-slate-700 dark:text-slate-200"
                    >
                      <option value={24}>24 fps</option>
                      <option value={25}>25 fps</option>
                      <option value={30}>30 fps</option>
                      <option value={60}>60 fps</option>
                    </select>
                    <button
                      type="button"
                      data-testid="download-edl-btn"
                      disabled={clips.length === 0}
                      onClick={() =>
                        triggerTextFileDownload(
                          `${slugName}.edl`,
                          edlText,
                          'text/plain;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      .EDL (CMX 3600)
                    </button>
                    <button
                      type="button"
                      data-testid="download-fcpxml-btn"
                      disabled={clips.length === 0}
                      onClick={() =>
                        triggerTextFileDownload(
                          `${slugName}.fcpxml`,
                          buildFcpxmlDocument(clips, {
                            projectName: activeProjectName || 'DriveCut Studio Sequence',
                            aspectRatio,
                            fps: nleFps,
                          }),
                          'application/xml;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      .FCPXML (Resolve/FCP)
                    </button>
                    <button
                      type="button"
                      data-testid="download-premiere-xml-btn"
                      disabled={clips.length === 0}
                      onClick={() =>
                        triggerTextFileDownload(
                          `${slugName}-premiere.xml`,
                          buildPremiereXmlDocument(clips, {
                            projectName: activeProjectName || 'DriveCut Studio Sequence',
                            aspectRatio,
                            fps: nleFps,
                          }),
                          'application/xml;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      .XML (Premiere)
                    </button>
                  </div>
                </div>
                <pre className="max-h-36 overflow-auto rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-3 font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
                  {clips.length > 0
                    ? edlText
                    : 'Add clips to the timeline to preview and export CMX 3600 EDL, FCPXML, or Premiere Pro XML.'}
                </pre>
              </div>
            </div>
          )}

          {activeTab === 'ai-metadata' && (
            <div className="space-y-4" data-testid="ai-captions-seo-panel">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                      AI Captions, YouTube Titles &amp; SEO Pack
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Generate timed clip captions, high-CTR titles, chapter description, hashtags, and an opening hook from your active timeline.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      aria-label="Metadata tone"
                      value={aiTone}
                      onChange={(e) => setAiTone(e.target.value)}
                      className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-800 dark:text-slate-200"
                    >
                      <option value="Engaging creator">Engaging Creator</option>
                      <option value="Product launch">Product Launch</option>
                      <option value="Tutorial / educational">Tutorial / How-To</option>
                      <option value="Punchy short-form">Short-Form / Reels</option>
                    </select>
                    <button
                      type="button"
                      data-testid="generate-ai-metadata-btn"
                      disabled={aiLoading || clips.length === 0}
                      onClick={async () => {
                        setAiLoading(true);
                        setAiError(null);
                        try {
                          const generated = await generateStudioCaptionsAndMetadata({
                            projectName: activeProjectName,
                            clips,
                            tone: aiTone,
                          });
                          setAiResult(generated);
                        } catch (err) {
                          setAiError(
                            err instanceof Error
                              ? err.message
                              : 'Unable to generate AI metadata right now.'
                          );
                        } finally {
                          setAiLoading(false);
                        }
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      {aiLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {aiLoading ? 'Generating...' : 'Generate Pack'}
                    </button>
                  </div>
                </div>

                {clips.length === 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    Add at least one clip to the timeline to generate AI captions and metadata.
                  </p>
                )}

                {aiError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300"
                  >
                    {aiError}
                  </p>
                )}
              </div>

              {aiResult && (
                <div className="space-y-4">
                  {/* Opening Hook & Titles */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Opening 5-Second Hook
                      </p>
                      <p className="mt-1 text-xs font-medium text-slate-900 dark:text-slate-100">
                        {aiResult.hookSuggestion}
                      </p>
                    </div>
                    <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Title Ideas
                      </p>
                      <ul className="mt-1.5 space-y-1">
                        {aiResult.youtubeTitles.map((title, idx) => (
                          <li
                            key={`${title}-${idx}`}
                            className="flex items-center justify-between gap-2 text-xs text-slate-800 dark:text-slate-200"
                          >
                            <span>
                              {idx + 1}. {title}
                            </span>
                            <button
                              type="button"
                              onClick={() => onActiveProjectNameChange(title)}
                              className="shrink-0 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                            >
                              Use as Project Name
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                    {aiResult.hashtags.length > 0 && (
                      <div className="border-t border-slate-100 dark:border-slate-800 pt-2.5 font-mono text-[11px] text-blue-700 dark:text-blue-400">
                        {aiResult.hashtags.map((h) => `#${h}`).join('  ')}
                      </div>
                    )}
                  </div>

                  {/* Description */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Video Description
                      </h4>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(
                              `${aiResult.description}\n\n${aiResult.hashtags.map((h) => `#${h}`).join(' ')}`
                            );
                            setCopiedAiDescription(true);
                            window.setTimeout(() => setCopiedAiDescription(false), 1800);
                          } catch {
                            // Clipboard unavailable
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {copiedAiDescription ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedAiDescription ? 'Copied' : 'Copy Description'}
                      </button>
                    </div>
                    <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 text-[11px] text-slate-700 dark:text-slate-300">
                      {aiResult.description}
                    </pre>
                  </div>

                  {/* Timed AI Captions */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Generated Timed Captions ({aiResult.captions.length})
                        </h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Apply directly to clip overlays or export as .SRT / .VTT subtitles.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {onApplyAiCaptionsToClips && (
                          <button
                            type="button"
                            data-testid="apply-ai-captions-btn"
                            onClick={() => {
                              onApplyAiCaptionsToClips(aiResult.captions);
                              onNotify?.({
                                variant: 'success',
                                title: 'AI captions applied to timeline',
                                description: `Updated overlay captions on ${aiResult.captions.length} clips.`,
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                          >
                            <Subtitles className="h-3.5 w-3.5" />
                            Apply to Timeline
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            triggerTextFileDownload(
                              `${slugName}-ai-captions.srt`,
                              buildSrtFromAiCaptions(aiResult.captions),
                              'application/x-subrip;charset=utf-8'
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" />
                          .SRT
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerTextFileDownload(
                              `${slugName}-ai-captions.vtt`,
                              buildVttFromAiCaptions(aiResult.captions),
                              'text/vtt;charset=utf-8'
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" />
                          .VTT
                        </button>
                      </div>
                    </div>
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                      {aiResult.captions.map((cap) => (
                        <li
                          key={`${cap.clipIndex}-${cap.startSec}`}
                          className="flex items-baseline justify-between gap-3 py-1.5"
                        >
                          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                            {formatRenderTimecode(cap.startSec)}–{formatRenderTimecode(cap.endSec)}
                          </span>
                          <span className="flex-1 text-slate-800 dark:text-slate-200">
                            {cap.text}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
