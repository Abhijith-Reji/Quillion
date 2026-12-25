import { contextBridge, ipcRenderer } from 'electron';

export interface ConnectState {
  serverUrl: string;
  errorCode?: number;
  errorDescription?: string;
  hasCaPin: boolean;
}

export interface SaveUrlResult {
  ok: boolean;
  error?: string;
  serverUrl?: string;
}

contextBridge.exposeInMainWorld('quillionDesktop', {
  getState: (): Promise<ConnectState> => ipcRenderer.invoke('desktop:get-state'),
  saveServerUrl: (url: string): Promise<SaveUrlResult> => ipcRenderer.invoke('desktop:save-server-url', url),
  retryConnect: (): Promise<void> => ipcRenderer.invoke('desktop:retry'),
  clearCaPin: (): Promise<ConnectState> => ipcRenderer.invoke('desktop:clear-ca-pin'),
  openLocalManual: (kind: 'pdf' | 'docx'): Promise<boolean> =>
    ipcRenderer.invoke('desktop:open-local-manual', kind),
});
