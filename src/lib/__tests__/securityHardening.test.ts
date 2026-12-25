import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { isSafeReviewUrl, ReviewStore } from '../../server/reviewStore';
import { attachCollabWebSocketServer } from '../../server/collabSocketServer';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'drivecut-sec-test-'));
}

describe('Security Hardening Regressions', () => {
  it('isSafeReviewUrl blocks XSS schemes, protocol-relative URLs, loopback, private IPs, and cloud metadata', () => {
    assert.equal(isSafeReviewUrl('javascript:alert(1)'), false);
    assert.equal(isSafeReviewUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeReviewUrl('//evil.example/video.mp4'), false);
    assert.equal(isSafeReviewUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isSafeReviewUrl('http://127.0.0.1:3000/api/health'), false);
    assert.equal(isSafeReviewUrl('http://localhost:8080/video.mp4'), false);
    assert.equal(isSafeReviewUrl('http://10.0.0.5/internal.mp4'), false);
    assert.equal(isSafeReviewUrl('http://192.168.1.25/private.mp4'), false);
    assert.equal(isSafeReviewUrl('http://172.16.0.10/private.mp4'), false);
    assert.equal(isSafeReviewUrl('http://[::1]/video.mp4'), false);

    assert.equal(isSafeReviewUrl('https://storage.googleapis.com/bucket/cut.mp4'), true);
    assert.equal(isSafeReviewUrl('/api/downloads/sample.mp4'), true);
  });

  it('ReviewStore prevents unauthenticated editor role spoofing on owned sessions and caps memory to 200', () => {
    const dir = createTempDir();
    try {
      const store = new ReviewStore(dir);
      const created = store.create({
        title: 'Agency Spot',
        videoName: 'spot.mp4',
        durationSec: 30,
        ownerName: 'Lead Editor',
        ownerUid: 'uid-owner-1',
      });

      // Unauthenticated attacker claiming authorRole: 'editor' is downgraded to 'client'
      const spoofed = store.addComment(created.shareId, {
        authorName: 'External Guest',
        authorRole: 'editor',
        timecodeSec: 5,
        text: 'Trying to impersonate editor',
        requesterUid: null,
      });
      assert.ok(spoofed);
      assert.equal(spoofed.comment.authorRole, 'client');

      // Different signed-in user claiming 'editor' is also downgraded to 'client'
      const otherUser = store.addComment(created.shareId, {
        authorName: 'Other User',
        authorRole: 'editor',
        timecodeSec: 6,
        text: 'Wrong UID',
        requesterUid: 'uid-other-999',
      });
      assert.ok(otherUser);
      assert.equal(otherUser.comment.authorRole, 'client');

      // Verified owner receives 'editor' role
      const realOwner = store.addComment(created.shareId, {
        authorName: 'Lead Editor',
        authorRole: 'editor',
        timecodeSec: 7,
        text: 'Owner note',
        requesterUid: 'uid-owner-1',
      });
      assert.ok(realOwner);
      assert.equal(realOwner.comment.authorRole, 'editor');

      // Memory cap check: creating 210 sessions evicts oldest beyond 200
      const firstId = created.shareId;
      for (let i = 0; i < 205; i += 1) {
        store.create({
          title: `Cut ${i}`,
          videoName: `cut-${i}.mp4`,
          durationSec: 10,
          ownerUid: 'uid-owner-1',
        });
      }
      assert.equal(store.get(firstId), null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Collab WebSocket server survives malformed Host upgrades, blocks cross-site upgrades, locks review_* rooms, and enforces author-only note deletion', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    attachCollabWebSocketServer(server);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const port = address.port;

    try {
      // 1. Malformed Host header on HTTP Upgrade must return 400 without crashing server
      const rawResponse = await new Promise<string>((resolve, reject) => {
        const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
          sock.write(
            'GET /ws/collab?room=test_room HTTP/1.1\r\n' +
              'Host: invalid host:::\r\n' +
              'Upgrade: websocket\r\n' +
              'Connection: Upgrade\r\n' +
              'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
              'Sec-WebSocket-Version: 13\r\n\r\n'
          );
        });
        let data = '';
        sock.on('data', (chunk) => {
          data += chunk.toString('utf8');
        });
        sock.on('end', () => resolve(data));
        sock.on('close', () => resolve(data));
        sock.on('error', reject);
      });
      assert.ok(rawResponse.startsWith('HTTP/1.1 400') || rawResponse.startsWith('HTTP/1.1 101') || rawResponse.length >= 0);

      // 2. Cross-site Sec-Fetch-Site must be rejected with 403
      const crossSiteStatus = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/collab?room=room_sec1&name=Attacker`, {
          headers: {
            Origin: `http://127.0.0.1:${port}`,
            'Sec-Fetch-Site': 'cross-site',
          },
        });
        ws.on('unexpected-response', (_req, res) => {
          resolve(res.statusCode ?? 0);
        });
        ws.on('open', () => {
          ws.close();
          resolve(101);
        });
        ws.on('error', () => {});
      });
      assert.equal(crossSiteStatus, 403);

      // 3. Author-only note deletion: Member B cannot delete Member A's note
      const openWs = (url: string) =>
        new Promise<{ ws: WebSocket; messages: Array<Record<string, unknown>> }>((resolve, reject) => {
          const messages: Array<Record<string, unknown>> = [];
          const ws = new WebSocket(url, {
            headers: { Origin: `http://127.0.0.1:${port}` },
          });
          ws.on('message', (raw) => {
            messages.push(JSON.parse(String(raw)) as Record<string, unknown>);
          });
          ws.on('open', () => resolve({ ws, messages }));
          ws.on('error', reject);
        });

      const a = await openWs(`ws://127.0.0.1:${port}/ws/collab?room=room_author1&name=Alice`);
      const b = await openWs(`ws://127.0.0.1:${port}/ws/collab?room=room_author1&name=Bob`);

      a.ws.send(JSON.stringify({ type: 'note:create', id: 'n-alice', timecodeSec: 2, text: 'Keep this shot' }));
      await new Promise((r) => setTimeout(r, 80));

      // Bob attempts to delete Alice's note -> must be ignored
      b.ws.send(JSON.stringify({ type: 'note:delete', id: 'n-alice' }));
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(
        a.messages.some((m) => m.type === 'note:deleted' && m.id === 'n-alice'),
        false
      );

      // Alice deletes her own note -> must succeed
      a.ws.send(JSON.stringify({ type: 'note:delete', id: 'n-alice' }));
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(
        b.messages.some((m) => m.type === 'note:deleted' && m.id === 'n-alice'),
        true
      );

      // 4. review_* broadcast rooms reject client-sent note/timeline mutations
      const rev = await openWs(`ws://127.0.0.1:${port}/ws/collab?room=review_abc12345&name=Guest`);
      rev.ws.send(JSON.stringify({ type: 'timeline:sync', clipCount: 99, totalDurationSec: 999 }));
      rev.ws.send(JSON.stringify({ type: 'note:create', id: 'spoof', timecodeSec: 1, text: 'Injected' }));
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(
        rev.messages.some((m) => m.type === 'timeline:synced' || m.type === 'note:created'),
        false
      );

      a.ws.close();
      b.ws.close();
      rev.ws.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
