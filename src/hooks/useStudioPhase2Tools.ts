import { useCallback, useEffect, useState } from 'react';
import type { KaraokeCaptionConfig } from '../lib/transcriptEditor';
import {
  loadBrandKit,
  saveBrandKit,
  type SafeZoneGuideMode,
  type StudioBrandKit,
} from '../lib/brandKit';
import type { ReviewCommentItem } from '../lib/reviewClient';

export interface PinnedTimelineReview {
  reviewTitle: string;
  comments: ReviewCommentItem[];
}

export interface StudioPhase2ToolsState {
  showRecorderModal: boolean;
  openRecorderModal: () => void;
  closeRecorderModal: () => void;
  showTranscriptModal: boolean;
  openTranscriptModal: () => void;
  closeTranscriptModal: () => void;
  showReviewCollabModal: boolean;
  reviewCollabInitialTab: 'review' | 'collab';
  openReviewCollabModal: (tab?: 'review' | 'collab') => void;
  closeReviewCollabModal: () => void;
  showPublishHubModal: boolean;
  openPublishHubModal: () => void;
  closePublishHubModal: () => void;
  showBrandKitModal: boolean;
  openBrandKitModal: () => void;
  closeBrandKitModal: () => void;
  showRetentionModal: boolean;
  openRetentionModal: () => void;
  closeRetentionModal: () => void;
  karaokeConfig: KaraokeCaptionConfig;
  setKaraokeConfig: (config: KaraokeCaptionConfig) => void;
  brandKit: StudioBrandKit;
  updateBrandKit: (next: StudioBrandKit) => void;
  setSafeZoneGuide: (mode: SafeZoneGuideMode) => void;
  pinnedReview: PinnedTimelineReview | null;
  pinReviewComments: (reviewTitle: string, comments: ReviewCommentItem[]) => void;
  clearPinnedReview: () => void;
}

export function useStudioPhase2Tools(userKey = 'default'): StudioPhase2ToolsState {
  const [showRecorderModal, setShowRecorderModal] = useState(false);
  const [showTranscriptModal, setShowTranscriptModal] = useState(false);
  const [showReviewCollabModal, setShowReviewCollabModal] = useState(false);
  const [reviewCollabInitialTab, setReviewCollabInitialTab] = useState<'review' | 'collab'>(
    'review'
  );
  const [showPublishHubModal, setShowPublishHubModal] = useState(false);
  const [showBrandKitModal, setShowBrandKitModal] = useState(false);
  const [showRetentionModal, setShowRetentionModal] = useState(false);
  const [brandKit, setBrandKit] = useState<StudioBrandKit>(() => loadBrandKit(userKey));
  const [pinnedReview, setPinnedReview] = useState<PinnedTimelineReview | null>(null);
  const [karaokeConfig, setKaraokeConfig] = useState<KaraokeCaptionConfig>({
    enabled: false,
    style: brandKit.defaultKaraokeStyle,
    accentColor: brandKit.accentColor,
    words: [],
  });

  useEffect(() => {
    setBrandKit(loadBrandKit(userKey));
  }, [userKey]);

  const openRecorderModal = useCallback(() => setShowRecorderModal(true), []);
  const closeRecorderModal = useCallback(() => setShowRecorderModal(false), []);
  const openTranscriptModal = useCallback(() => setShowTranscriptModal(true), []);
  const closeTranscriptModal = useCallback(() => setShowTranscriptModal(false), []);
  const openReviewCollabModal = useCallback((tab: 'review' | 'collab' = 'review') => {
    setReviewCollabInitialTab(tab);
    setShowReviewCollabModal(true);
  }, []);
  const closeReviewCollabModal = useCallback(() => setShowReviewCollabModal(false), []);
  const openPublishHubModal = useCallback(() => setShowPublishHubModal(true), []);
  const closePublishHubModal = useCallback(() => setShowPublishHubModal(false), []);
  const openBrandKitModal = useCallback(() => setShowBrandKitModal(true), []);
  const closeBrandKitModal = useCallback(() => setShowBrandKitModal(false), []);
  const openRetentionModal = useCallback(() => setShowRetentionModal(true), []);
  const closeRetentionModal = useCallback(() => setShowRetentionModal(false), []);

  const updateBrandKit = useCallback(
    (next: StudioBrandKit) => {
      setBrandKit(next);
      saveBrandKit(userKey, next);
    },
    [userKey]
  );

  const setSafeZoneGuide = useCallback(
    (mode: SafeZoneGuideMode) => {
      setBrandKit((prev) => {
        const next = { ...prev, safeZoneGuide: mode, updatedAt: Date.now() };
        saveBrandKit(userKey, next);
        return next;
      });
    },
    [userKey]
  );

  const pinReviewComments = useCallback(
    (reviewTitle: string, comments: ReviewCommentItem[]) => {
      setPinnedReview({ reviewTitle, comments });
    },
    []
  );
  const clearPinnedReview = useCallback(() => setPinnedReview(null), []);

  return {
    showRecorderModal,
    openRecorderModal,
    closeRecorderModal,
    showTranscriptModal,
    openTranscriptModal,
    closeTranscriptModal,
    showReviewCollabModal,
    reviewCollabInitialTab,
    openReviewCollabModal,
    closeReviewCollabModal,
    showPublishHubModal,
    openPublishHubModal,
    closePublishHubModal,
    showBrandKitModal,
    openBrandKitModal,
    closeBrandKitModal,
    showRetentionModal,
    openRetentionModal,
    closeRetentionModal,
    karaokeConfig,
    setKaraokeConfig,
    brandKit,
    updateBrandKit,
    setSafeZoneGuide,
    pinnedReview,
    pinReviewComments,
    clearPinnedReview,
  };
}
