import { contextBridge, ipcRenderer } from 'electron';

export interface PortableDesktopInfo {
  portableDataDir: string;
  oauthRedirectUri: string | null;
}

contextBridge.exposeInMainWorld('drivecutDesktop', {
  getPortableInfo: (): Promise<PortableDesktopInfo> =>
    ipcRenderer.invoke('desktop:get-portable-info'),
  openExternal: (url: string): Promise<void> =>
    ipcRenderer.invoke('desktop:open-external', url),
  getFfmpegStatus: () => ipcRenderer.invoke('desktop:ffmpeg-status'),
  runFfmpegDialogTranscode: (preset: string) =>
    ipcRenderer.invoke('desktop:ffmpeg-transcode-dialog', preset),
  checkForUpdates: () => ipcRenderer.invoke('desktop:check-updates'),
  getCrashSummary: () => ipcRenderer.invoke('desktop:get-crash-summary'),
  onLoopbackOAuthCallback: (
    handler: (params: Record<string, string>) => void
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      params: Record<string, string>
    ) => handler(params);
    ipcRenderer.on('oauth:loopback-callback', listener);
    return () => {
      ipcRenderer.removeListener('oauth:loopback-callback', listener);
    };
  },
});
