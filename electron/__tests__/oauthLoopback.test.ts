import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  isAllowedExternalHttpsUrl,
  isAllowedPackagedFileUrl,
  startLoopbackOAuthServer,
} from '../oauthLoopback.ts';

test('isAllowedExternalHttpsUrl permits only valid https URLs', () => {
  assert.equal(
    isAllowedExternalHttpsUrl('https://accounts.google.com/o/oauth2/v2/auth'),
    true
  );
  assert.equal(isAllowedExternalHttpsUrl('http://127.0.0.1:8080/callback'), false);
  assert.equal(isAllowedExternalHttpsUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedExternalHttpsUrl('file:///C:/Windows/System32'), false);
  assert.equal(isAllowedExternalHttpsUrl('data:text/html,<h1>x</h1>'), false);
  assert.equal(isAllowedExternalHttpsUrl('not a url'), false);
  assert.equal(isAllowedExternalHttpsUrl(''), false);
});

test('isAllowedPackagedFileUrl restricts file:// navigation strictly to packaged dist directory', () => {
  const distDir = path.resolve('/tmp/drivecut-app/dist');
  const indexUrl = pathToFileURL(path.join(distDir, 'index.html')).href;
  const assetUrl = pathToFileURL(path.join(distDir, 'assets', 'main.js')).href;
  const outsideUrl = pathToFileURL(path.resolve('/etc/passwd')).href;
  const traversalUrl = `${pathToFileURL(distDir).href}/../secret.txt`;
  const siblingPrefixUrl = pathToFileURL(
    path.resolve('/tmp/drivecut-app/dist-evil/index.html')
  ).href;

  assert.equal(isAllowedPackagedFileUrl(indexUrl, distDir), true);
  assert.equal(isAllowedPackagedFileUrl(assetUrl, distDir), true);
  assert.equal(isAllowedPackagedFileUrl(outsideUrl, distDir), false);
  assert.equal(isAllowedPackagedFileUrl(traversalUrl, distDir), false);
  assert.equal(isAllowedPackagedFileUrl(siblingPrefixUrl, distDir), false);
  assert.equal(isAllowedPackagedFileUrl('https://example.com', distDir), false);
  assert.equal(isAllowedPackagedFileUrl('javascript:alert(1)', distDir), false);
});

test('startLoopbackOAuthServer binds 127.0.0.1, forwards OAuth query params, and guards headers & methods', async () => {
  const receivedCallbacks: Array<Record<string, string>> = [];
  const server = await startLoopbackOAuthServer({
    onCallback: (params) => {
      receivedCallbacks.push(params);
    },
  });

  try {
    assert.ok(server.port > 0);
    assert.equal(
      server.redirectUri,
      `http://127.0.0.1:${server.port}/oauth/callback`
    );

    // 1. Valid OAuth callback with code, state, and XSS-like param that must NOT be reflected in HTML
    const callbackRes = await fetch(
      `${server.redirectUri}?code=auth-code-123&state=csrf-token-xyz&evil=${encodeURIComponent('<script>alert(1)</script>')}`
    );
    assert.equal(callbackRes.status, 200);
    assert.equal(callbackRes.headers.get('cache-control'), 'no-store');
    assert.equal(callbackRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(callbackRes.headers.get('referrer-policy'), 'no-referrer');
    assert.match(
      callbackRes.headers.get('content-security-policy') || '',
      /default-src 'none'/
    );

    const body = await callbackRes.text();
    assert.match(body, /DriveCut Studio Sign-In Complete/);
    assert.equal(body.includes('<script>alert(1)</script>'), false);

    assert.equal(receivedCallbacks.length, 1);
    assert.deepEqual(receivedCallbacks[0], {
      code: 'auth-code-123',
      state: 'csrf-token-xyz',
      evil: '<script>alert(1)</script>',
    });

    // 2. OAuth error query param shows safe static canceled notice
    const errorRes = await fetch(
      `${server.redirectUri}?error=access_denied&error_description=User%20denied`
    );
    assert.equal(errorRes.status, 200);
    const errBody = await errorRes.text();
    assert.match(errBody, /DriveCut Studio Sign-In Canceled/);
    assert.equal(receivedCallbacks.length, 2);
    assert.equal(receivedCallbacks[1].error, 'access_denied');

    // 3. Unknown path returns 404
    const notFoundRes = await fetch(`http://127.0.0.1:${server.port}/unknown`);
    assert.equal(notFoundRes.status, 404);

    // 4. Non-GET method returns 405 Method Not Allowed
    const postRes = await fetch(server.redirectUri, { method: 'POST' });
    assert.equal(postRes.status, 405);
    assert.equal(postRes.headers.get('allow'), 'GET');
  } finally {
    await server.close();
  }
});
