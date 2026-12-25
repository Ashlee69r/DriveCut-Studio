import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface LoopbackOAuthServer {
  port: number;
  redirectUri: string;
  close: () => Promise<void>;
}

export interface LoopbackOAuthServerOptions {
  port?: number;
  onCallback?: (params: Record<string, string>) => void;
}

export function isAllowedExternalHttpsUrl(targetUrl: string): boolean {
  if (typeof targetUrl !== 'string' || !targetUrl.trim()) {
    return false;
  }
  try {
    const parsed = new URL(targetUrl);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isAllowedPackagedFileUrl(
  targetUrl: string,
  allowedDistDir: string
): boolean {
  if (typeof targetUrl !== 'string' || !targetUrl.trim() || !allowedDistDir.trim()) {
    return false;
  }
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'file:') {
      return false;
    }
    const resolvedTarget = path.resolve(fileURLToPath(parsed));
    const resolvedRoot = path.resolve(allowedDistDir);
    if (process.platform === 'win32') {
      const targetLower = resolvedTarget.toLowerCase();
      const rootLower = resolvedRoot.toLowerCase();
      return (
        targetLower === rootLower ||
        targetLower.startsWith(rootLower + path.sep)
      );
    }
    return (
      resolvedTarget === resolvedRoot ||
      resolvedTarget.startsWith(resolvedRoot + path.sep)
    );
  } catch {
    return false;
  }
}

function renderCallbackHtml(hasOAuthError: boolean): string {
  const heading = hasOAuthError
    ? 'DriveCut Studio Sign-In Canceled'
    : 'DriveCut Studio Sign-In Complete';
  const bodyText = hasOAuthError
    ? 'Sign-in did not complete. Return to DriveCut Studio to try again.'
    : 'You can close this browser tab and return to DriveCut Studio.';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${heading}</title>
  </head>
  <body style="font-family: system-ui, -apple-system, sans-serif; padding: 32px; color: #0f172a; background: #f8fafc;">
    <h2 style="margin: 0 0 8px 0;">${heading}</h2>
    <p style="margin: 0; color: #475569;">${bodyText}</p>
    <script>window.close();</script>
  </body>
</html>
`;
}

export function startLoopbackOAuthServer(
  options: LoopbackOAuthServerOptions = {}
): Promise<LoopbackOAuthServer> {
  const requestedPort = options.port ?? 0;

  return new Promise((resolve, reject) => {
    let boundPort = requestedPort;
    let settled = false;

    const server = http.createServer((req, res) => {
      const securityHeaders: Record<string, string> = {
        'Cache-Control': 'no-store',
        Pragma: 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      };

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, {
          ...securityHeaders,
          Allow: 'GET',
          'Content-Type': 'text/plain; charset=utf-8',
        });
        res.end('Method Not Allowed');
        return;
      }

      let requestUrl: URL;
      try {
        requestUrl = new URL(
          req.url || '/',
          `http://127.0.0.1:${boundPort || 80}`
        );
      } catch {
        res.writeHead(400, {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
        });
        res.end('Bad Request');
        return;
      }

      if (requestUrl.pathname !== '/oauth/callback') {
        res.writeHead(404, {
          ...securityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
        });
        res.end('Not Found');
        return;
      }

      const queryParams: Record<string, string> = Object.fromEntries(
        requestUrl.searchParams.entries()
      );
      options.onCallback?.(queryParams);

      const hasOAuthError = Boolean(queryParams.error);
      res.writeHead(200, {
        ...securityHeaders,
        'Content-Type': 'text/html; charset=utf-8',
      });
      res.end(req.method === 'HEAD' ? '' : renderCallbackHtml(hasOAuthError));
    });

    server.requestTimeout = 10_000;

    server.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    server.listen(requestedPort, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        if (!settled) {
          settled = true;
          server.close();
          reject(new Error('Failed to bind local OAuth loopback server.'));
        }
        return;
      }

      boundPort = address.port;
      settled = true;
      resolve({
        port: boundPort,
        redirectUri: `http://127.0.0.1:${boundPort}/oauth/callback`,
        close: () =>
          new Promise<void>((closeResolve) => {
            if (!server.listening) {
              closeResolve();
              return;
            }
            server.close(() => closeResolve());
          }),
      });
    });
  });
}
