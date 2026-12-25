import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, session, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import {
  isAllowedExternalHttpsUrl,
  isAllowedPackagedFileUrl,
  LoopbackOAuthServer,
  startLoopbackOAuthServer,
} from './oauthLoopback';
import {
  detectFfmpegSidecar,
  FFMPEG_SIDECAR_PRESETS,
  isValidFfmpegPreset,
  runFfmpegSidecarTranscode,
} from './ffmpegSidecar';
import { checkForDesktopUpdates, getPortableCrashSummary } from './autoUpdater';

// Ensure userData & offline caches live in a portable ./data/ folder next to the .exe
const portableExeDir = process.env.PORTABLE_EXECUTABLE_DIR
  ? process.env.PORTABLE_EXECUTABLE_DIR
  : app.isPackaged
    ? path.dirname(app.getPath('exe'))
    : process.cwd();

const PORTABLE_DATA_DIR = path.join(portableExeDir, 'data');
if (!fs.existsSync(PORTABLE_DATA_DIR)) {
  fs.mkdirSync(PORTABLE_DATA_DIR, { recursive: true });
}
app.setPath('userData', PORTABLE_DATA_DIR);

let mainWindow: BrowserWindow | null = null;
let loopbackOAuthServer: LoopbackOAuthServer | null = null;

async function ensureLoopbackOAuthServer(): Promise<LoopbackOAuthServer> {
  if (loopbackOAuthServer) {
    return loopbackOAuthServer;
  }
  loopbackOAuthServer = await startLoopbackOAuthServer({
    onCallback: (queryParams) => {
      mainWindow?.webContents.send('oauth:loopback-callback', queryParams);
      if (mainWindow?.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow?.focus();
    },
  });
  return loopbackOAuthServer;
}

async function stopLoopbackOAuthServer(): Promise<void> {
  if (!loopbackOAuthServer) return;
  const active = loopbackOAuthServer;
  loopbackOAuthServer = null;
  await active.close();
}

function isAllowedInAppNavigation(targetUrl: string): boolean {
  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) {
    try {
      const target = new URL(targetUrl);
      const devOrigin = new URL(process.env.VITE_DEV_SERVER_URL).origin;
      return target.origin === devOrigin;
    } catch {
      return false;
    }
  }
  return isAllowedPackagedFileUrl(targetUrl, path.resolve(__dirname, '../dist'));
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'DriveCut Studio',
    backgroundColor: '#F8FAFC',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalHttpsUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (isAllowedInAppNavigation(navigationUrl)) {
      return;
    }
    event.preventDefault();
    if (isAllowedExternalHttpsUrl(navigationUrl)) {
      void shell.openExternal(navigationUrl);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function isTrustedIpcSender(event: Electron.IpcMainInvokeEvent): boolean {
  const frameUrl = event.senderFrame?.url;
  return typeof frameUrl === 'string' && isAllowedInAppNavigation(frameUrl);
}

ipcMain.handle('desktop:get-portable-info', (event) => {
  if (!isTrustedIpcSender(event)) {
    throw new Error('Unauthorized IPC sender.');
  }
  return {
    portableDataDir: PORTABLE_DATA_DIR,
    oauthRedirectUri: loopbackOAuthServer?.redirectUri ?? null,
  };
});

ipcMain.handle('desktop:open-external', async (event, targetUrl: unknown) => {
  if (!isTrustedIpcSender(event)) {
    return;
  }
  if (typeof targetUrl === 'string' && isAllowedExternalHttpsUrl(targetUrl)) {
    await shell.openExternal(targetUrl);
  }
});

ipcMain.handle('desktop:ffmpeg-status', async (event) => {
  if (!isTrustedIpcSender(event)) {
    throw new Error('Unauthorized IPC sender.');
  }
  const status = await detectFfmpegSidecar({
    portableExeDir,
    resourcesPath: process.resourcesPath,
  });
  return {
    available: status.available,
    source: status.source,
    version: status.version,
    detectedGpuEncoders: status.detectedGpuEncoders,
    supportedPresets: status.supportedPresets,
  };
});

ipcMain.handle('desktop:ffmpeg-transcode-dialog', async (event, presetRaw: unknown) => {
  if (!isTrustedIpcSender(event)) {
    throw new Error('Unauthorized IPC sender.');
  }
  if (!isValidFfmpegPreset(presetRaw)) {
    return { ok: false, error: 'Unsupported FFmpeg preset.' };
  }
  const status = await detectFfmpegSidecar({
    portableExeDir,
    resourcesPath: process.resourcesPath,
  });
  if (!status.available || !status.binaryPath) {
    return {
      ok: false,
      error: 'Native FFmpeg binary not found in ./bin/ or system PATH.',
    };
  }

  const presetMeta = FFMPEG_SIDECAR_PRESETS.find((p) => p.id === presetRaw);
  const ext = presetMeta?.extension ?? 'mp4';

  const openRes = await dialog.showOpenDialog({
    title: 'Select Video File to Transcode (ProRes / MKV / HEVC / MOV / MP4)',
    properties: ['openFile'],
    filters: [
      {
        name: 'Video Files',
        extensions: ['mov', 'mkv', 'mp4', 'm4v', 'webm', 'avi', 'mts', 'm2ts', 'ts'],
      },
    ],
  });
  if (openRes.canceled || openRes.filePaths.length === 0) {
    return { ok: false, cancelled: true };
  }
  const inputPath = openRes.filePaths[0];
  const baseName = path.basename(inputPath, path.extname(inputPath));
  const defaultOut = path.join(path.dirname(inputPath), `${baseName}-${presetRaw}.${ext}`);

  const saveRes = await dialog.showSaveDialog({
    title: 'Save Transcoded Video',
    defaultPath: defaultOut,
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });
  if (saveRes.canceled || !saveRes.filePath) {
    return { ok: false, cancelled: true };
  }

  try {
    const result = await runFfmpegSidecarTranscode({
      binaryPath: status.binaryPath,
      preset: presetRaw,
      inputPath,
      outputPath: saveRes.filePath,
    });
    return {
      ok: result.ok,
      outputPath: result.outputPath,
      error: result.stderr,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'FFmpeg sidecar failed.',
    };
  }
});

ipcMain.handle('desktop:check-updates', async (event) => {
  if (!isTrustedIpcSender(event)) {
    throw new Error('Unauthorized IPC sender.');
  }
  return checkForDesktopUpdates({
    currentVersion: app.getVersion() || '2.4.0',
    platform: process.platform,
  });
});

ipcMain.handle('desktop:get-crash-summary', (event) => {
  if (!isTrustedIpcSender(event)) {
    throw new Error('Unauthorized IPC sender.');
  }
  return getPortableCrashSummary(PORTABLE_DATA_DIR);
});

process.on('uncaughtException', (err) => {
  try {
    const crashDir = path.join(PORTABLE_DATA_DIR, 'crash-reports');
    fs.mkdirSync(crashDir, { recursive: true });
    const logPath = path.join(crashDir, `crash-${Date.now()}.log`);
    fs.writeFileSync(
      logPath,
      `${new Date().toISOString()} ${err.name}: ${err.message}\n${err.stack || ''}\n`,
      'utf8'
    );
  } catch {
    // Avoid throwing inside uncaughtException handler
  }
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (attachEvent) => {
    attachEvent.preventDefault();
  });
});

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const allowedPermissions = new Set([
      'media',
      'display-capture',
      'notifications',
      'clipboard-sanitized-write',
    ]);
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      const currentUrl = webContents.getURL();
      callback(allowedPermissions.has(permission) && isAllowedInAppNavigation(currentUrl));
    });

    session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
        callback(sources.length > 0 ? { video: sources[0], audio: 'loopback' } : {});
      } catch {
        callback({});
      }
    });

    await ensureLoopbackOAuthServer();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void ensureLoopbackOAuthServer().then(() => {
          createMainWindow();
        });
      }
    });
  });
}

app.on('before-quit', () => {
  void stopLoopbackOAuthServer();
});

app.on('window-all-closed', () => {
  void stopLoopbackOAuthServer();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
