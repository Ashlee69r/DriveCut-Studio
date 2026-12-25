import { MotionPreset, TransitionType } from '../types/drive';
import { getAuthHeaders } from './auth';

export interface RoughCutAssetInput {
  fileId: string;
  fileName: string;
  mediaKind: 'video' | 'image';
  durationSec?: number;
  summary?: string;
  tags?: string[];
  category?: string;
  mood?: string;
}

export interface RoughCutClipPlanItem {
  fileId: string;
  sourceStartSec: number;
  durationSec: number;
  transition: TransitionType;
  motion: MotionPreset;
  overlayText: string;
  reason: string;
}

export interface RoughCutPlan {
  title: string;
  pacingNotes: string;
  clips: RoughCutClipPlanItem[];
  model: string;
}

export async function requestGeminiRoughCut(params: {
  prompt: string;
  targetDurationSec: number;
  assets: RoughCutAssetInput[];
}): Promise<RoughCutPlan> {
  const authHeaders = await getAuthHeaders();
  const response = await fetch('/api/gemini/rough-cut', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify(params),
  });

  const payload = (await response.json().catch(() => null)) as
    | (RoughCutPlan & { error?: string })
    | null;

  if (!response.ok || !payload) {
    throw new Error(
      payload?.error || `Gemini rough-cut request failed (${response.status}).`
    );
  }

  return payload;
}
