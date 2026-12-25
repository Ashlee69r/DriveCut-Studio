import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isSafeReviewUrl, ReviewStore } from '../../server/reviewStore';

describe('reviewStore security hardening', () => {
  it('blocks loopback, private, CGNAT, metadata, and IPv4-mapped IPv6 URLs', () => {
    const blockedUrls = [
      'http://localhost:3000/secret',
      'http://app.localhost/admin',
      'http://127.0.0.1/internal',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://10.0.0.1/admin',
      'http://172.16.0.5/internal',
      'http://192.168.1.1/router',
      'http://100.64.0.1/cgnat',
      'http://[::1]/loopback',
      'http://[::]/unspecified',
      'http://[::ffff:127.0.0.1]/mapped-loopback',
      'http://[::ffff:169.254.169.254]/mapped-metadata',
      'http://[::ffff:10.0.0.1]/mapped-rfc1918',
      'http://[::ffff:192.168.1.1]/mapped-lan',
      'http://[fe80::1]/link-local',
      'http://[fd00::1]/ula',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '//evil.example.com/protocol-relative',
    ];

    for (const candidate of blockedUrls) {
      assert.equal(
        isSafeReviewUrl(candidate),
        false,
        `Expected unsafe URL to be blocked: ${candidate}`
      );
    }
  });

  it('allows public HTTPS URLs and safe same-origin relative paths', () => {
    const allowedUrls = [
      'https://drive.google.com/file/d/abc123/preview',
      'https://cdn.example.com/video/cut_1080p.mp4',
      '/review/preview/video.mp4',
    ];

    for (const candidate of allowedUrls) {
      assert.equal(
        isSafeReviewUrl(candidate),
        true,
        `Expected safe URL to be allowed: ${candidate}`
      );
    }
  });

  it('validates comment IDs and enforces owner-only editor role and deletion', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drivecut-review-sec-'));
    try {
      const store = new ReviewStore(tmpDir);
      const created = store.create({
        title: 'Security Check Cut',
        videoName: 'cut.mp4',
        videoUrl: 'http://[::ffff:169.254.169.254]/latest/meta-data/',
        durationSec: 45,
        ownerUid: 'owner-uid-1',
      });
      assert.equal(created.videoUrl, undefined);

      // Non-owner claiming editor role is downgraded to client
      const anonComment = store.addComment(created.shareId, {
        authorName: 'External Reviewer',
        authorRole: 'editor',
        timecodeSec: 12,
        text: 'Please tighten intro',
        requesterUid: null,
      });
      assert.ok(anonComment);
      assert.equal(anonComment.comment.authorRole, 'client');

      // Malformed commentId is rejected
      assert.equal(
        store.toggleCommentResolved(created.shareId, '../invalid', true),
        null
      );

      // Valid commentId works
      const toggled = store.toggleCommentResolved(
        created.shareId,
        anonComment.comment.id,
        true
      );
      assert.ok(toggled);
      assert.equal(toggled.comment.resolved, true);

      // Non-owner cannot delete session
      assert.equal(store.remove(created.shareId, 'other-uid'), false);
      assert.equal(store.remove(created.shareId, 'owner-uid-1'), true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
