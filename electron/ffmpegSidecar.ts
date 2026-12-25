import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export type FfmpegSidecarPresetId =
  | 'mp4-h264'
  | 'remux-mp4'
  | 'prores-mov'
  | 'nvenc-h264'
  | 'nvenc-hevc-4k'
  | 'qsv-h264'
  | 'videotoolbox-hevc'
  | 'videotoolbox-prores';

export type FfmpegHardwareVendor = 'cpu' | 'nvidia' | 'intel' | 'apple';

export interface FfmpegPresetDescriptor {
  id: FfmpegSidecarPresetId;
  label: string;
  extension: 'mp4' | 'mov';
  hardware: FfmpegHardwareVendor;
  requiredEncoder?: string;
}

export const FFMPEG_SIDECAR_PRESETS: readonly FfmpegPresetDescriptor[] = [
  {
    id: 'mp4-h264',
    label: 'H.264 1080p MP4 (CPU x264 Universal)',
    extension: 'mp4',
    hardware: 'cpu',
  },
  {
    id: 'remux-mp4',
    label: 'Lossless Stream Remux (MKV/MOV → MP4)',
    extension: 'mp4',
    hardware: 'cpu',
  },
  {
    id: 'prores-mov',
    label: 'Apple ProRes 422 HQ Mezzanine (.mov)',
    extension: 'mov',
    hardware: 'cpu',
  },
  {
    id: 'nvenc-h264',
    label: 'NVIDIA NVENC H.264 GPU Fast MP4',
    extension: 'mp4',
    hardware: 'nvidia',
    requiredEncoder: 'h264_nvenc',
  },
  {
    id: 'nvenc-hevc-4k',
    label: 'NVIDIA NVENC 4K HEVC (H.265) GPU MP4',
    extension: 'mp4',
    hardware: 'nvidia',
    requiredEncoder: 'hevc_nvenc',
  },
  {
    id: 'qsv-h264',
    label: 'Intel QuickSync H.264 GPU MP4',
    extension: 'mp4',
    hardware: 'intel',
    requiredEncoder: 'h264_qsv',
  },
  {
    id: 'videotoolbox-hevc',
    label: 'Apple VideoToolbox HEVC (macOS GPU MP4)',
    extension: 'mp4',
    hardware: 'apple',
    requiredEncoder: 'hevc_videotoolbox',
  },
  {
    id: 'videotoolbox-prores',
    label: 'Apple VideoToolbox ProRes 422 (macOS GPU .mov)',
    extension: 'mov',
    hardware: 'apple',
    requiredEncoder: 'prores_videotoolbox',
  },
] as const;

export const GPU_ENCODER_NAMES = [
  'h264_nvenc',
  'hevc_nvenc',
  'h264_qsv',
  'hevc_qsv',
  'hevc_videotoolbox',
  'h264_videotoolbox',
  'prores_videotoolbox',
] as const;

export interface FfmpegSidecarStatus {
  available: boolean;
  source: 'bundled' | 'path' | 'none';
  binaryPath: string | null;
  version?: string;
  detectedGpuEncoders: string[];
  supportedPresets: readonly FfmpegPresetDescriptor[];
}

const ALLOWED_PRESET_IDS = new Set<string>(FFMPEG_SIDECAR_PRESETS.map((p) => p.id));

export function isValidFfmpegPreset(preset: unknown): preset is FfmpegSidecarPresetId {
  return typeof preset === 'string' && ALLOWED_PRESET_IDS.has(preset);
}

export function validateSafeMediaFilePath(filePath: string): string {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('Media file path is required.');
  }
  if (filePath.includes('\0') || filePath.includes('\r') || filePath.includes('\n')) {
    throw new Error('Invalid control characters in media file path.');
  }
  const normalized = path.resolve(filePath.trim());
  const base = path.basename(normalized);
  if (!base || base.startsWith('-')) {
    throw new Error('Media filename cannot start with a leading dash.');
  }
  return normalized;
}

/**
 * Parses `ffmpeg -hide_banner -encoders` output and returns supported GPU hardware encoders.
 */
export function parseAvailableGpuEncoders(encodersOutput: string): string[] {
  if (!encodersOutput) return [];
  const found: string[] = [];
  for (const encoder of GPU_ENCODER_NAMES) {
    const pattern = new RegExp(`\\b${encoder}\\b`);
    if (pattern.test(encodersOutput)) {
      found.push(encoder);
    }
  }
  return found;
}

/**
 * Constructs a strictly allowlisted FFmpeg argument array (never passed through a shell).
 */
export function buildFfmpegArgs(
  preset: FfmpegSidecarPresetId,
  inputPath: string,
  outputPath: string
): string[] {
  if (!isValidFfmpegPreset(preset)) {
    throw new Error(`Unsupported FFmpeg preset: ${String(preset)}`);
  }
  const safeInput = validateSafeMediaFilePath(inputPath);
  const safeOutput = validateSafeMediaFilePath(outputPath);

  if (safeInput === safeOutput) {
    throw new Error('Output file path must be different from the input file path.');
  }

  switch (preset) {
    case 'remux-mp4':
      return [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        safeInput,
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        safeOutput,
      ];
    case 'prores-mov':
      return [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        safeInput,
        '-c:v',
        'prores_ks',
        '-profile:v',
        '3',
        '-pix_fmt',
        'yuv422p10le',
        '-c:a',
        'pcm_s16le',
        safeOutput,
      ];
    case 'nvenc-h264':
      return [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        safeInput,
        '-vf',
        'scale=min(1920\\,iw):-2',
        '-c:v',
        'h264_nvenc',
        '-preset',
        'p4',
        '-cq',
        '21',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        safeOutput,
      ];
    case 'nvenc-hevc-4k':
      return [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        safeInput,
        '-vf',
        'scale=min(3840\\,iw):-2',
        '-c:v',
        'hevc_nvenc',
        '-preset',
        'p5',
        '-cq',
        '23',
        '-tag:v',
        'hvc1',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '256k',
        '-movflags',
        '+faststart',
        safeOutput,
      ];
    case 'qsv-h264':
      return [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        safeInput,
        '-vf',
        'scale=min(1920\\,iw):-2',
        '-c:v',
        'h264_qsv',
        '-global_quality',
        '21',
        '-pix_fmt',
        'nv12',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        safeOutput,
      ];
    case 'videotoolbox-hevc':
      return [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        safeInput,
        '-c:v',
        'hevc_videotoolbox',
        '-q:v',
        '65',
        '-tag:v',
        'hvc1',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '256k',
        '-movflags',
        '+faststart',
        safeOutput,
      ];
    case 'videotoolbox-prores':
      return [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        safeInput,
        '-c:v',
        'prores_videotoolbox',
        '-profile:v',
        '2',
        '-pix_fmt',
        'yuv422p10le',
        '-c:a',
        'pcm_s16le',
        safeOutput,
      ];
    case 'mp4-h264':
    default:
      return [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        safeInput,
        '-vf',
        'scale=min(1920\\,iw):-2',
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        safeOutput,
      ];
  }
}

export function resolveBundledFfmpegCandidatePaths(options: {
  portableExeDir: string;
  resourcesPath?: string;
  platform?: NodeJS.Platform;
}): string[] {
  const plat = options.platform ?? process.platform;
  const exeName = plat === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [path.join(options.portableExeDir, 'bin', exeName)];
  if (options.resourcesPath) {
    candidates.push(path.join(options.resourcesPath, 'bin', exeName));
  }
  return candidates;
}

function probeBinaryVersion(binaryPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const child = spawn(binaryPath, ['-version'], {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let out = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        if (out.length < 256) out += chunk.toString('utf8');
      });
      child.on('error', () => resolve(null));
      child.on('close', (code) => {
        if (code === 0) {
          resolve(out.split(/\r?\n/)[0]?.trim() || 'ffmpeg');
        } else {
          resolve(null);
        }
      });
    } catch {
      resolve(null);
    }
  });
}

export function detectAvailableGpuEncoders(binaryPath: string): Promise<string[]> {
  return new Promise((resolve) => {
    try {
      const child = spawn(binaryPath, ['-hide_banner', '-encoders'], {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let out = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        if (out.length < 120_000) out += chunk.toString('utf8');
      });
      child.on('error', () => resolve([]));
      child.on('close', (code) => {
        if (code === 0) {
          resolve(parseAvailableGpuEncoders(out));
        } else {
          resolve([]);
        }
      });
    } catch {
      resolve([]);
    }
  });
}

export async function detectFfmpegSidecar(options: {
  portableExeDir: string;
  resourcesPath?: string;
}): Promise<FfmpegSidecarStatus> {
  const candidates = resolveBundledFfmpegCandidatePaths(options);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const version = await probeBinaryVersion(candidate);
      if (version) {
        const detectedGpuEncoders = await detectAvailableGpuEncoders(candidate);
        return {
          available: true,
          source: 'bundled',
          binaryPath: candidate,
          version,
          detectedGpuEncoders,
          supportedPresets: FFMPEG_SIDECAR_PRESETS,
        };
      }
    }
  }

  // Optional fallback probe for system-installed ffmpeg on PATH
  const systemBin = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const sysVersion = await probeBinaryVersion(systemBin);
  if (sysVersion) {
    const detectedGpuEncoders = await detectAvailableGpuEncoders(systemBin);
    return {
      available: true,
      source: 'path',
      binaryPath: systemBin,
      version: sysVersion,
      detectedGpuEncoders,
      supportedPresets: FFMPEG_SIDECAR_PRESETS,
    };
  }

  return {
    available: false,
    source: 'none',
    binaryPath: null,
    detectedGpuEncoders: [],
    supportedPresets: FFMPEG_SIDECAR_PRESETS,
  };
}

export async function runFfmpegSidecarTranscode(params: {
  binaryPath: string;
  preset: FfmpegSidecarPresetId;
  inputPath: string;
  outputPath: string;
}): Promise<{ ok: boolean; outputPath: string; stderr?: string }> {
  const args = buildFfmpegArgs(params.preset, params.inputPath, params.outputPath);

  return new Promise((resolve, reject) => {
    const child = spawn(params.binaryPath, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 2000) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      reject(new Error(`Failed to start FFmpeg sidecar: ${err.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ ok: true, outputPath: params.outputPath });
      } else {
        resolve({
          ok: false,
          outputPath: params.outputPath,
          stderr: stderr.trim() || `FFmpeg exited with status ${code}`,
        });
      }
    });
  });
}
