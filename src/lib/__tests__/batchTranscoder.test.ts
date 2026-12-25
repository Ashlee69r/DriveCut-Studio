import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DriveFile } from '../../types/drive';
import {
  applyBatchTranscodeQuickPreset,
  BATCH_TRANSCODE_QUICK_PRESETS,
  buildBatchTranscodeJobs,
  buildStandardizedOutputFileName,
  computeTranscodeFrameRect,
  DEFAULT_BATCH_TRANSCODE_CONFIG,
  estimateBatchTranscodeSummary,
  extractDriveFileDurationSec,
  getStandard1080pProfile,
  inspectTranscodeSourceCompatibility,
  isTranscodableDriveFile,
} from '../batchTranscoder';
import {
  buildRenderQueueCsvManifest,
  RenderJobOutput,
  RenderQueueJob,
} from '../renderQueue';
import { createVideoExportInputFromRenderJob } from '../videoExportLog';

function makeDriveFile(overrides: Partial<DriveFile> = {}): DriveFile {
  return {
    id: 'file-1',
    name: 'camera_raw_01.mov',
    mimeType: 'video/quicktime',
    size: '45000000',
    ...overrides,
  };
}

describe('batchTranscoder', () => {
  it('filters transcodable Google Drive media files accurately', () => {
    assert.equal(isTranscodableDriveFile(makeDriveFile()), true);
    assert.equal(
      isTranscodableDriveFile(
        makeDriveFile({ id: 'img-1', name: 'slide.png', mimeType: 'image/png' })
      ),
      true
    );
    assert.equal(
      isTranscodableDriveFile(
        makeDriveFile({
          id: 'shortcut-1',
          name: 'linked.mp4',
          mimeType: 'application/vnd.google-apps.shortcut',
          shortcutDetails: { targetId: 'real-1', targetMimeType: 'video/mp4' },
        })
      ),
      true
    );

    // Non-transcodable files
    assert.equal(
      isTranscodableDriveFile(
        makeDriveFile({
          id: 'folder-1',
          name: 'Footage',
          mimeType: 'application/vnd.google-apps.folder',
        })
      ),
      false
    );
    assert.equal(
      isTranscodableDriveFile(
        makeDriveFile({ id: 'doc-1', name: 'script.pdf', mimeType: 'application/pdf' })
      ),
      false
    );
    assert.equal(
      isTranscodableDriveFile(
        makeDriveFile({ id: 'aud-1', name: 'track.mp3', mimeType: 'audio/mpeg' })
      ),
      false
    );
    assert.equal(isTranscodableDriveFile(makeDriveFile({ trashed: true })), false);
  });

  it('resolves standardized 1080p orientation profiles', () => {
    const landscape = getStandard1080pProfile('16:9');
    assert.equal(landscape.width, 1920);
    assert.equal(landscape.height, 1080);
    assert.equal(landscape.dimensionsLabel, '1920×1080');

    const vertical = getStandard1080pProfile('9:16');
    assert.equal(vertical.width, 1080);
    assert.equal(vertical.height, 1920);
    assert.equal(vertical.dimensionsLabel, '1080×1920');

    const square = getStandard1080pProfile('1:1');
    assert.equal(square.width, 1080);
    assert.equal(square.height, 1080);
    assert.equal(square.dimensionsLabel, '1080×1080');
  });

  it('builds sanitized and deduplicated output filenames', () => {
    const used = new Set<string>();
    assert.equal(
      buildStandardizedOutputFileName('Drone:Shot/01.MOV', 'mp4', '_1080p', used),
      'Drone_Shot_01_1080p.mp4'
    );
    // Duplicate stem gets incremented cleanly
    assert.equal(
      buildStandardizedOutputFileName('Drone:Shot/01.mkv', 'mp4', '_1080p', used),
      'Drone_Shot_01_1080p_2.mp4'
    );
    // Avoids duplicating an already-present suffix
    assert.equal(
      buildStandardizedOutputFileName('Promo_1080p.mp4', 'webm', '_1080p', used),
      'Promo_1080p.webm'
    );
  });

  it('extracts video and image durations with sensible fallbacks', () => {
    const videoWithMeta = makeDriveFile({
      videoMediaMetadata: { width: 3840, height: 2160, durationMillis: '24500' },
    });
    assert.deepEqual(extractDriveFileDurationSec(videoWithMeta), {
      durationSec: 24.5,
      isKnown: true,
    });

    const videoUnknown = makeDriveFile({ videoMediaMetadata: undefined });
    assert.deepEqual(
      extractDriveFileDurationSec(videoUnknown, { fallbackVideoSec: 12 }),
      {
        durationSec: 12,
        isKnown: false,
      }
    );

    assert.deepEqual(
      extractDriveFileDurationSec(videoUnknown, { knownDurationSec: 42.3 }),
      {
        durationSec: 42.3,
        isKnown: true,
      }
    );

    const stillImage = makeDriveFile({
      id: 'img-1',
      name: 'title.jpg',
      mimeType: 'image/jpeg',
    });
    assert.deepEqual(
      extractDriveFileDurationSec(stillImage, { imageDurationSec: 7 }),
      {
        durationSec: 7,
        isKnown: true,
      }
    );
  });

  it('computes contain vs cover scaling geometry accurately', () => {
    // 1080x1920 vertical source into 1920x1080 landscape canvas
    const contain = computeTranscodeFrameRect(1080, 1920, 1920, 1080, 'contain');
    assert.ok(Math.abs(contain.drawH - 1080) < 0.01);
    assert.ok(Math.abs(contain.drawW - 607.5) < 0.01);
    assert.ok(Math.abs(contain.dx - (1920 - 607.5) / 2) < 0.01);
    assert.ok(Math.abs(contain.dy) < 0.01);

    const cover = computeTranscodeFrameRect(1080, 1920, 1920, 1080, 'cover');
    assert.ok(Math.abs(cover.drawW - 1920) < 0.01);
    assert.ok(Math.abs(cover.drawH - 3413.33) < 0.1);
    assert.ok(Math.abs(cover.dx) < 0.01);
    assert.ok(cover.dy < 0);
  });

  it('estimates batch summary across mixed video and image files', () => {
    const files: DriveFile[] = [
      makeDriveFile({
        id: 'v1',
        name: 'clipA.mov',
        videoMediaMetadata: { durationMillis: '20000' },
      }),
      makeDriveFile({
        id: 'v2',
        name: 'clipB.mkv',
      }),
      makeDriveFile({
        id: 'i1',
        name: 'banner.png',
        mimeType: 'image/png',
      }),
    ];

    const summary = estimateBatchTranscodeSummary(files, {
      ...DEFAULT_BATCH_TRANSCODE_CONFIG,
      format: 'webm',
      webmCodec: 'vp9',
      bitrateMbps: 8,
      imageDurationSec: 6,
    });

    assert.equal(summary.fileCount, 3);
    assert.equal(summary.videoCount, 2);
    assert.equal(summary.imageCount, 1);
    assert.equal(summary.hasUnknownDuration, true);
    assert.ok(Math.abs(summary.totalDurationSec - 36) < 0.1);
    assert.equal(summary.dimensionsLabel, '1920×1080');
    assert.ok(summary.formatLabel.includes('1080p WebM'));
    assert.ok(summary.estimatedTotalBytes > 0);
  });

  it('builds standardized 1080p MP4 and WebM background render jobs', () => {
    const files: DriveFile[] = [
      makeDriveFile({
        id: 'v1',
        name: 'interview.mov',
        videoMediaMetadata: { durationMillis: '30000' },
      }),
      makeDriveFile({
        id: 'v2',
        name: 'interview.avi',
      }),
      makeDriveFile({
        id: 'i1',
        name: 'cover.png',
        mimeType: 'image/png',
      }),
    ];

    const mp4Jobs = buildBatchTranscodeJobs(
      files,
      {
        ...DEFAULT_BATCH_TRANSCODE_CONFIG,
        format: 'mp4',
        orientation: '16:9',
        scalingMode: 'contain',
        fps: 30,
        bitrateMbps: 8,
        preserveAudio: true,
        autoUploadToDrive: true,
        fileNameSuffix: '_1080p',
      },
      {
        hardwareAccelerationEnabled: true,
        destinationFolder: { id: 'folder-abc', name: 'Transcoded 1080p' },
      }
    );

    assert.equal(mp4Jobs.length, 3);
    assert.equal(mp4Jobs[0].outputFileName, 'interview_1080p.mp4');
    assert.equal(mp4Jobs[1].outputFileName, 'interview_1080p_2.mp4');
    assert.equal(mp4Jobs[2].outputFileName, 'cover_1080p.mp4');

    assert.equal(mp4Jobs[0].snapshot.width, 1920);
    assert.equal(mp4Jobs[0].snapshot.height, 1080);
    assert.equal(mp4Jobs[0].snapshot.fps, 30);
    assert.equal(mp4Jobs[0].snapshot.bitrateBps, 8_000_000);
    assert.equal(mp4Jobs[0].snapshot.exportFormat, 'mp4');
    assert.equal(mp4Jobs[0].snapshot.scalingMode, 'contain');
    assert.equal(mp4Jobs[0].snapshot.useSourceDuration, true);
    assert.equal(mp4Jobs[0].snapshot.autoUploadToDrive, true);
    assert.equal(mp4Jobs[0].snapshot.jobKind, 'batch-transcode');
    assert.equal(mp4Jobs[0].snapshot.outputFileName, 'interview_1080p.mp4');
    assert.deepEqual(mp4Jobs[0].snapshot.destinationFolder, {
      id: 'folder-abc',
      name: 'Transcoded 1080p',
    });
    assert.equal(mp4Jobs[0].snapshot.clips[0].muted, false);
    assert.equal(mp4Jobs[2].snapshot.useSourceDuration, false);

    const webmJobs = buildBatchTranscodeJobs(
      [files[0]],
      {
        ...DEFAULT_BATCH_TRANSCODE_CONFIG,
        format: 'webm',
        webmCodec: 'vp9',
        orientation: '9:16',
        scalingMode: 'cover',
        fps: 60,
        bitrateMbps: 12,
        preserveAudio: false,
        autoUploadToDrive: false,
      },
      {
        hardwareAccelerationEnabled: false,
        destinationFolder: { id: 'root', name: 'My Drive' },
      }
    );

    assert.equal(webmJobs.length, 1);
    assert.equal(webmJobs[0].snapshot.width, 1080);
    assert.equal(webmJobs[0].snapshot.height, 1920);
    assert.equal(webmJobs[0].snapshot.fps, 60);
    assert.equal(webmJobs[0].snapshot.bitrateBps, 12_000_000);
    assert.equal(webmJobs[0].snapshot.exportFormat, 'webm');
    assert.equal(webmJobs[0].snapshot.codec, 'vp9');
    assert.equal(webmJobs[0].snapshot.scalingMode, 'cover');
    assert.equal(webmJobs[0].snapshot.autoUploadToDrive, false);
    assert.equal(webmJobs[0].snapshot.clips[0].muted, true);
  });

  it('inspects source resolution compatibility for 4K downscales, upscales, and already-1080p files', () => {
    const fourK = makeDriveFile({
      id: '4k',
      mimeType: 'video/quicktime',
      videoMediaMetadata: { width: 3840, height: 2160, durationMillis: '12000' },
    });
    const exact1080pMp4 = makeDriveFile({
      id: 'exact',
      mimeType: 'video/mp4',
      videoMediaMetadata: { width: 1920, height: 1080, durationMillis: '10000' },
    });
    const small720p = makeDriveFile({
      id: '720p',
      mimeType: 'video/mp4',
      videoMediaMetadata: { width: 1280, height: 720, durationMillis: '10000' },
    });

    const fourKCompat = inspectTranscodeSourceCompatibility(fourK, {
      format: 'mp4',
      orientation: '16:9',
    });
    assert.equal(fourKCompat.sourceTierLabel, '4K');
    assert.equal(fourKCompat.needsDownscale, true);
    assert.equal(fourKCompat.alreadyStandardized, false);

    const exactCompatMp4 = inspectTranscodeSourceCompatibility(exact1080pMp4, {
      format: 'mp4',
      orientation: '16:9',
    });
    assert.equal(exactCompatMp4.sourceTierLabel, '1080p');
    assert.equal(exactCompatMp4.alreadyStandardized, true);
    assert.equal(exactCompatMp4.needsDownscale, false);
    assert.equal(exactCompatMp4.needsUpscale, false);

    const exactCompatWebm = inspectTranscodeSourceCompatibility(exact1080pMp4, {
      format: 'webm',
      orientation: '16:9',
    });
    assert.equal(exactCompatWebm.alreadyStandardized, false);

    const smallCompat = inspectTranscodeSourceCompatibility(small720p, {
      format: 'mp4',
      orientation: '16:9',
    });
    assert.equal(smallCompat.sourceTierLabel, '720p');
    assert.equal(smallCompat.needsUpscale, true);
    assert.equal(smallCompat.alreadyStandardized, false);
  });

  it('builds a spreadsheet-safe CSV manifest neutralizing formula cells', () => {
    const built = buildBatchTranscodeJobs(
      [makeDriveFile({ id: 'f-csv', name: '=CMD|calc.mov' })],
      DEFAULT_BATCH_TRANSCODE_CONFIG,
      {
        hardwareAccelerationEnabled: true,
        destinationFolder: { id: 'dir-1', name: '+Exports, 1080p' },
      }
    )[0];

    const job: RenderQueueJob = {
      id: 'job-csv-1',
      title: '=HYPERLINK("http://evil")',
      status: 'completed',
      progress: 100,
      preparedClips: 1,
      renderedSec: 14.5,
      renderedFrames: 435,
      totalFrames: 435,
      remainingSeconds: 0,
      createdAt: 1700000000000,
      completedAt: 1700000020000,
      snapshot: built.snapshot,
      output: {
        file: new File([new Uint8Array(2048)], built.outputFileName, { type: 'video/mp4' }),
        url: 'blob:test-csv',
        presetLabel: '1080p 16:9 HD Transcode · H.264',
        dimensions: '1920×1080',
        format: 'mp4',
        durationSec: 14.5,
      },
    };

    const csv = buildRenderQueueCsvManifest([job]);
    const lines = csv.trim().split('\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[0].startsWith('Job ID,Kind,Title,Status,Output File'));
    assert.ok(lines[1].includes('1080p Batch Transcode'));
    assert.ok(lines[1].includes("'=HYPERLINK("));
    assert.ok(lines[1].includes("'+Exports, 1080p"));
    assert.ok(lines[1].includes('14.5'));
  });
});
