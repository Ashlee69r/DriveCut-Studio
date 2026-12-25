import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  buildFfmpegArgs,
  isValidFfmpegPreset,
  parseAvailableGpuEncoders,
  resolveBundledFfmpegCandidatePaths,
  validateSafeMediaFilePath,
} from '../ffmpegSidecar';

describe('electron/ffmpegSidecar: safe native FFmpeg argument & path security', () => {
  it('validates strictly allowlisted CPU and GPU presets only', () => {
    assert.equal(isValidFfmpegPreset('mp4-h264'), true);
    assert.equal(isValidFfmpegPreset('remux-mp4'), true);
    assert.equal(isValidFfmpegPreset('prores-mov'), true);
    assert.equal(isValidFfmpegPreset('nvenc-h264'), true);
    assert.equal(isValidFfmpegPreset('nvenc-hevc-4k'), true);
    assert.equal(isValidFfmpegPreset('qsv-h264'), true);
    assert.equal(isValidFfmpegPreset('videotoolbox-hevc'), true);
    assert.equal(isValidFfmpegPreset('videotoolbox-prores'), true);
    assert.equal(isValidFfmpegPreset('custom; rm -rf /'), false);
    assert.equal(isValidFfmpegPreset(null), false);
  });

  it('builds safe argument arrays for CPU and GPU hardware presets', () => {
    const h264Args = buildFfmpegArgs('mp4-h264', '/tmp/input.mkv', '/tmp/output.mp4');
    assert.ok(h264Args.includes('libx264'));
    assert.ok(h264Args.includes('+faststart'));
    assert.equal(h264Args[h264Args.length - 1], path.resolve('/tmp/output.mp4'));

    const remuxArgs = buildFfmpegArgs('remux-mp4', '/tmp/input.mkv', '/tmp/output.mp4');
    assert.ok(remuxArgs.includes('copy'));

    const proresArgs = buildFfmpegArgs('prores-mov', '/tmp/input.mp4', '/tmp/master.mov');
    assert.ok(proresArgs.includes('prores_ks'));

    const nvencH264Args = buildFfmpegArgs('nvenc-h264', '/tmp/input.mkv', '/tmp/out-nv.mp4');
    assert.ok(nvencH264Args.includes('h264_nvenc'));

    const nvenc4kArgs = buildFfmpegArgs('nvenc-hevc-4k', '/tmp/input.mkv', '/tmp/out-4k.mp4');
    assert.ok(nvenc4kArgs.includes('hevc_nvenc'));
    assert.ok(nvenc4kArgs.includes('hvc1'));

    const qsvArgs = buildFfmpegArgs('qsv-h264', '/tmp/input.mkv', '/tmp/out-qsv.mp4');
    assert.ok(qsvArgs.includes('h264_qsv'));

    const vtHevcArgs = buildFfmpegArgs('videotoolbox-hevc', '/tmp/input.mov', '/tmp/out-vt.mp4');
    assert.ok(vtHevcArgs.includes('hevc_videotoolbox'));

    const vtProresArgs = buildFfmpegArgs('videotoolbox-prores', '/tmp/input.mp4', '/tmp/out-vt.mov');
    assert.ok(vtProresArgs.includes('prores_videotoolbox'));
  });

  it('detects supported NVIDIA, Intel, and Apple hardware encoders from ffmpeg -encoders output', () => {
    const sampleOut = `
 V..... h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)
 V..... hevc_nvenc           NVIDIA NVENC hevc encoder (codec hevc)
 V..... h264_qsv             H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (Intel Quick Sync Video acceleration)
 V..... hevc_videotoolbox    VideoToolbox H.265 Encoder (codec hevc)
 V..... libx264              libx264 H.264 / AVC
`;
    const detected = parseAvailableGpuEncoders(sampleOut);
    assert.deepEqual(detected, ['h264_nvenc', 'hevc_nvenc', 'h264_qsv', 'hevc_videotoolbox']);
  });

  it('rejects null bytes, newlines, leading-dash filenames, and identical in/out paths', () => {
    assert.throws(() => validateSafeMediaFilePath('/tmp/bad\0file.mp4'), /control characters/i);
    assert.throws(() => validateSafeMediaFilePath('/tmp/bad\nfile.mp4'), /control characters/i);
    assert.throws(() => validateSafeMediaFilePath('/tmp/-injected-flag.mp4'), /leading dash/i);
    assert.throws(
      () => buildFfmpegArgs('remux-mp4', '/tmp/same.mp4', '/tmp/same.mp4'),
      /must be different/i
    );
  });

  it('resolves platform-specific bundled bin/ffmpeg candidate paths', () => {
    const winPaths = resolveBundledFfmpegCandidatePaths({
      portableExeDir: 'C:\\DriveCut',
      resourcesPath: 'C:\\DriveCut\\resources',
      platform: 'win32',
    });
    assert.equal(winPaths.length, 2);
    assert.ok(winPaths[0].endsWith('ffmpeg.exe'));

    const macPaths = resolveBundledFfmpegCandidatePaths({
      portableExeDir: '/Applications/DriveCut',
      platform: 'darwin',
    });
    assert.equal(macPaths.length, 1);
    assert.ok(macPaths[0].endsWith('ffmpeg'));
  });
});
