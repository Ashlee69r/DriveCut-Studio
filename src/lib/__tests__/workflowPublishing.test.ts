import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextSyncRunAt,
  createScheduledSyncRule,
  executeScheduledSyncRule,
  getDueSyncRules,
} from '../driveSyncScheduler';
import {
  buildYouTubeDescriptionWithChapters,
  formatYouTubeChaptersBlock,
  publishYouTubeStudioDraft,
  validateYouTubeDraftInput,
} from '../youtubePublish';
import { DriveFile } from '../../types/drive';

describe('driveSyncScheduler: recurring multi-account Drive-to-Drive sync', () => {
  it('computes schedules, detects due rules, and executes delta non-destructive copy runs', async () => {
    const startMs = 1_700_000_000_000;
    const rule = createScheduledSyncRule({
      name: 'Hourly Client Mirror',
      sourceAccountId: 'acct-a',
      sourceEmail: 'a@example.com',
      sourceFolderId: 'fld-src',
      sourceFolderName: 'Masters',
      destinations: [
        {
          id: 'd1',
          accountId: 'acct-b',
          email: 'b@example.com',
          displayName: 'Backup B',
          folderId: 'fld-dst',
          folderName: 'Mirror B',
        },
      ],
      intervalMinutes: 60,
      now: startMs,
    });

    assert.equal(rule.nextRunAt, computeNextSyncRunAt(startMs, 60));
    assert.equal(getDueSyncRules([rule], startMs + 30 * 60_000).length, 0);
    assert.equal(getDueSyncRules([rule], startMs + 61 * 60_000).length, 1);

    let receivedOp: string | undefined;
    let receivedPolicy: string | undefined;

    const mockItems: DriveFile[] = [
      {
        id: 'f1',
        name: 'clip.mp4',
        mimeType: 'video/mp4',
        size: '4096',
      },
    ];

    const { updatedRule } = await executeScheduledSyncRule(
      rule,
      {
        getAccessTokenForAccount: (id) => (id === 'acct-a' ? 'tok-a' : 'tok-b'),
        listChildren: async () => mockItems,
        transferExecutor: async (input) => {
          receivedOp = input.operation;
          receivedPolicy = input.conflictPolicy;
          return {
            completed: [
              {
                itemId: 'f1',
                itemName: 'clip.mp4',
                destinationId: 'd1',
                destinationAccountId: 'acct-b',
                destinationEmail: 'b@example.com',
                destinationFolderId: 'fld-dst',
                destinationFolderName: 'Mirror B',
                transport: 'cross-account-stream',
                status: 'completed',
                bytesTransferred: 4096,
              },
            ],
            skipped: [],
            failed: [],
            sourceTrashedIds: [],
            totalBytesTransferred: 4096,
            cancelled: false,
          };
        },
      },
      startMs + 61 * 60_000
    );

    assert.equal(receivedOp, 'copy', 'Recurring sync must never trash source items');
    assert.equal(receivedPolicy, 'skip-existing');
    assert.equal(updatedRule.lastStatus, 'success');
    assert.equal(updatedRule.runHistory.length, 1);
    assert.equal(updatedRule.runHistory[0].copiedCount, 1);
  });

  it('gracefully records an error without throwing when an account token is disconnected', async () => {
    const rule = createScheduledSyncRule({
      name: 'Disconnected Test',
      sourceAccountId: 'acct-a',
      sourceEmail: 'a@example.com',
      sourceFolderId: 'root',
      sourceFolderName: 'My Drive',
      destinations: [
        {
          id: 'd1',
          accountId: 'acct-b',
          email: 'b@example.com',
          displayName: 'B',
          folderId: 'root',
          folderName: 'My Drive',
        },
      ],
      intervalMinutes: 60,
    });

    const { updatedRule } = await executeScheduledSyncRule(rule, {
      getAccessTokenForAccount: () => null,
    });

    assert.equal(updatedRule.lastStatus, 'error');
    assert.match(updatedRule.lastSummary, /not signed in/i);
  });
});

describe('youtubePublish: direct YouTube Studio draft uploading', () => {
  it('validates draft inputs and normalizes chapter lists starting at 00:00', () => {
    const bad = validateYouTubeDraftInput({
      title: '',
      description: 'Desc',
      tags: [],
      privacyStatus: 'public',
      videoSizeBytes: 0,
    });
    assert.equal(bad.valid, false);
    assert.equal(bad.errors.length, 3);

    const chapters = formatYouTubeChaptersBlock([
      { timeSec: 12, title: 'Demo' },
      { timeSec: 3, title: 'Intro' },
    ]);
    assert.equal(chapters, '00:00 Intro\n00:12 Demo');
    const desc = buildYouTubeDescriptionWithChapters('Main video', [
      { timeSec: 0, title: 'Hook' },
    ]);
    assert.ok(desc.includes('Chapters:\n00:00 Hook'));
  });

  it('performs resumable video upload + multipart SRT caption upload', async () => {
    const calls: Array<{ url: string; method: string; auth?: string | null }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, method: init?.method || 'GET', auth: headers.get('Authorization') });

      if (url.includes('/upload/youtube/v3/videos')) {
        return new Response(null, {
          status: 200,
          headers: { Location: 'https://www.googleapis.com/upload/youtube/v3/session/abc' },
        });
      }
      if (url.includes('/session/abc')) {
        return new Response(JSON.stringify({ id: 'yt_vid_987' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/upload/youtube/v3/captions')) {
        return new Response(JSON.stringify({ id: 'cap_1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Unexpected URL', { status: 404 });
    };

    const result = await publishYouTubeStudioDraft(
      {
        accessToken: 'yt-secret-token',
        videoBlob: new Blob(['fake-mp4-data'], { type: 'video/mp4' }),
        fileName: 'launch.mp4',
        title: 'Launch Demo',
        description: 'Built with DriveCut',
        tags: ['drivecut', '#demo'],
        chapters: [{ timeSec: 0, title: 'Intro' }],
        srtCaptions: '1\n00:00:00,000 --> 00:00:02,000\nHello world',
        privacyStatus: 'private',
      },
      { fetchImpl: mockFetch }
    );

    assert.equal(result.videoId, 'yt_vid_987');
    assert.equal(result.captionUploaded, true);
    assert.equal(result.studioUrl, 'https://studio.youtube.com/video/yt_vid_987/edit');
    assert.equal(calls.length, 3);
    assert.equal(calls[0].auth, 'Bearer yt-secret-token');
    assert.equal(calls[2].auth, 'Bearer yt-secret-token');
  });
});
