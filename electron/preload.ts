import { contextBridge, ipcRenderer } from 'electron';
import { isAllowedIpcChannel } from './ipcChannels';

/**
 * Hardened Electron preload bridge.
 * Exposes ONLY allowlisted IPC channels — never raw ipcRenderer, Node fs,
 * child_process, or process.env secrets.
 */
contextBridge.exposeInMainWorld('tradenovaElectron', {
  isElectron: true as const,
  appVersion: process.env.npm_package_version ?? '1.0.0',
  platform: process.platform,

  dbQuery: <T = unknown>(channel: string, payload?: unknown): Promise<T> => {
    if (!isAllowedIpcChannel(channel)) {
      return Promise.reject(new Error(`Unauthorized IPC channel: ${channel}`));
    }
    return ipcRenderer.invoke(channel, payload) as Promise<T>;
  },

  getDatabaseInfo: () => ipcRenderer.invoke('app:getDatabaseInfo'),
  printCurrent: (options?: { silent?: boolean; deviceName?: string }) =>
    ipcRenderer.invoke('app:printCurrent', options),
  savePdf: (defaultFilename: string, base64Data: string) =>
    ipcRenderer.invoke('app:savePdf', { defaultFilename, base64Data }),
  saveBackupFile: (defaultFilename: string, jsonText: string) =>
    ipcRenderer.invoke('app:saveBackupFile', { defaultFilename, jsonText }),
  openBackupFile: () => ipcRenderer.invoke('app:openBackupFile'),
});
