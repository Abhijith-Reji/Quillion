import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  computePemSha256,
  formatFingerprintShort,
  isSameOrigin,
  readConfigFile,
  resolveIssuerOrRootCert,
  validateServerUrl,
  writeConfigFile,
  type DesktopConfig,
} from './config';

// Enforce single running instance on Windows
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let lastLoadError: { code?: number; description?: string } = {};
let config: DesktopConfig;

const configPath = path.join(app.getPath('userData'), 'config.json');
const connectHtmlPath = path.join(__dirname, 'connect.html');
const connectHtmlFileUrl = pathToFileURL(connectHtmlPath).toString();
const appIconPath = path.resolve(__dirname, '../build/icon.ico');
const trayIconPath = path.resolve(__dirname, '../build/tray.png');

function isLocalConnectFrame(event: Electron.IpcMainInvokeEvent): boolean {
  const frameUrl = event.senderFrame?.url || '';
  if (!frameUrl) return false;
  const baseUrl = frameUrl.split('#')[0]?.split('?')[0] || '';
  return baseUrl.toLowerCase() === connectHtmlFileUrl.toLowerCase();
}

function getConfiguredOrigin(): { origin: string; hostname: string } {
  const check = validateServerUrl(config.serverUrl);
  if (check.ok) return { origin: check.origin, hostname: check.hostname };
  return { origin: 'https://localhost:8443', hostname: 'localhost' };
}

function loadConnectScreen(errorCode?: number, errorDescription?: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  lastLoadError = { code: errorCode, description: errorDescription };
  void mainWindow.loadFile(connectHtmlPath);
}

function navigateToServer(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { origin } = getConfiguredOrigin();
  lastLoadError = {};
  void mainWindow.loadURL(origin);
}

function showAndFocusWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function resolveLocalManualPath(kind: 'pdf' | 'docx'): string | null {
  const filename = kind === 'docx' ? 'Quillion-User-Manual.docx' : 'Quillion-User-Manual.pdf';
  const candidates = [
    path.join(process.resourcesPath, 'manual', filename),
    path.resolve(__dirname, '../../../Docs/manual', filename),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

async function openLocalManual(kind: 'pdf' | 'docx'): Promise<boolean> {
  const target = resolveLocalManualPath(kind);
  if (!target) return false;
  const errMsg = await shell.openPath(target);
  return errMsg === '';
}

function createTray(): void {
  const img = nativeImage.createFromPath(trayIconPath);
  tray = new Tray(img.isEmpty() ? nativeImage.createFromPath(appIconPath) : img);
  tray.setToolTip('Quillion');

  const contextMenu = Menu.buildFromTemplate([
    { label: 'Open Quillion', click: () => showAndFocusWindow() },
    {
      label: 'Reload',
      click: () => {
        showAndFocusWindow();
        navigateToServer();
      },
    },
    {
      label: 'Change Server URL…',
      click: () => {
        showAndFocusWindow();
        loadConnectScreen();
      },
    },
    { type: 'separator' },
    {
      label: 'User Manual (PDF)',
      click: () => {
        void openLocalManual('pdf').then((ok) => {
          if (!ok) {
            dialog.showErrorBox('Manual Not Found', 'Quillion-User-Manual.pdf could not be located locally.');
          }
        });
      },
    },
    {
      label: 'User Manual (DOCX)',
      click: () => {
        void openLocalManual('docx').then((ok) => {
          if (!ok) {
            dialog.showErrorBox('Manual Not Found', 'Quillion-User-Manual.docx could not be located locally.');
          }
        });
      },
    },
    { type: 'separator' },
    {
      label: 'Quit Quillion',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('click', () => showAndFocusWindow());
  tray.on('double-click', () => showAndFocusWindow());
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    title: 'Quillion',
    backgroundColor: '#141413',
    icon: appIconPath,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      // Keep active SSE chat streams running smoothly while minimized to tray
      backgroundThrottling: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  // Keyboard shortcuts without showing a menu bar strip
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta)) return;
    const key = input.key.toLowerCase();
    if (key === 'r' && !input.shift) {
      event.preventDefault();
      mainWindow?.reload();
    } else if (key === 'r' && input.shift) {
      event.preventDefault();
      mainWindow?.webContents.reloadIgnoringCache();
    } else if (key === 's' && input.shift) {
      event.preventDefault();
      loadConnectScreen();
    } else if (key === 'q') {
      event.preventDefault();
      isQuitting = true;
      app.quit();
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Lock navigation strictly to configured server origin or our bundled connect.html
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const cleanTarget = targetUrl.split('#')[0]?.split('?')[0] || '';
    if (cleanTarget.toLowerCase() === connectHtmlFileUrl.toLowerCase()) return;
    const { origin } = getConfiguredOrigin();
    if (!isSameOrigin(targetUrl, origin)) {
      event.preventDefault();
      if (/^https?:/i.test(targetUrl)) {
        void shell.openExternal(targetUrl);
      }
    }
  });

  // Open external links in OS browser; handle same-origin popups (e.g. PDF preview new tab) safely
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const { origin } = getConfiguredOrigin();
    if (isSameOrigin(url, origin)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: mainWindow ?? undefined,
          backgroundColor: '#141413',
          icon: appIconPath,
          webPreferences: {
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
          },
        },
      };
    }
    if (/^https?:/i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Unreachable server UX: load local dark-themed connect/error screen
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
    if (!isMainFrame) return;
    // Ignore ERR_ABORTED (-3), triggered during normal redirects or manual navigation
    if (errorCode === -3) return;
    loadConnectScreen(errorCode, errorDescription);
  });

  // Minimize to tray on window close unless explicitly quitting (or shutting down Windows / NSIS upgrade)
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  navigateToServer();
}

// Strict Caddy TLS handling:
// Trust OS store by default. On certificate-error for the configured hostname ONLY,
// pin the Root/Issuer CA certificate (never the short-lived ~12h leaf cert).
const pendingTrustCallbacks = new Map<string, Array<(allow: boolean) => void>>();

app.on('certificate-error', (event, _webContents, url, _error, certificate, callback) => {
  const { hostname: configuredHost } = getConfiguredOrigin();
  let reqHost = '';
  try {
    reqHost = new URL(url).hostname.toLowerCase();
  } catch {
    callback(false);
    return;
  }

  // Fail closed for any host other than the explicitly configured Quillion server
  if (reqHost !== configuredHost) {
    callback(false);
    return;
  }

  const rootCa = resolveIssuerOrRootCert(certificate);
  const caSha256 = computePemSha256(rootCa.data);
  const existingPin = config.trustedCaPins[configuredHost];

  if (existingPin && existingPin === caSha256) {
    event.preventDefault();
    callback(true);
    return;
  }

  const isSelfSigned =
    Boolean(rootCa.subjectName) &&
    Boolean(rootCa.issuerName) &&
    rootCa.subjectName === rootCa.issuerName;
  const isLeafWithoutChain = rootCa === certificate && !isSelfSigned;

  if (isLeafWithoutChain) {
    event.preventDefault();
    callback(false);
    loadConnectScreen(
      -202,
      `Certificate for ${configuredHost} is not trusted and no issuer/root CA was provided. Install Caddy's root.crt into Windows Trusted Root Certification Authorities.`,
    );
    return;
  }

  event.preventDefault();

  const existingQueue = pendingTrustCallbacks.get(configuredHost);
  if (existingQueue) {
    existingQueue.push(callback);
    return;
  }
  pendingTrustCallbacks.set(configuredHost, [callback]);

  const issuerLabel = rootCa.subjectName || rootCa.issuerName || certificate.issuerName || 'Local Root CA';
  const promptParent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const messageOpts: Electron.MessageBoxOptions = {
    type: 'warning',
    buttons: ['Cancel', 'Trust This Root CA'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: 'Trust Local Root Certificate?',
    message: `The certificate for "${configuredHost}" is not trusted by Windows yet.`,
    detail:
      `For best security, install Caddy's root.crt into Windows Trusted Root Certification Authorities.\n\n` +
      `Alternatively, you can pin this issuer/root CA certificate for "${configuredHost}" only (leaf cert rotations are allowed automatically):\n\n` +
      `Issuer / Root CA: ${issuerLabel}\n` +
      `SHA-256: ${formatFingerprintShort(caSha256)}`,
  };

  const showPrompt = promptParent
    ? dialog.showMessageBox(promptParent, messageOpts)
    : dialog.showMessageBox(messageOpts);

  const settle = (allow: boolean) => {
    const callbacks = pendingTrustCallbacks.get(configuredHost) ?? [];
    pendingTrustCallbacks.delete(configuredHost);
    for (const cb of callbacks) cb(allow);
  };

  void showPrompt
    .then(({ response }) => {
      if (response === 1) {
        config.trustedCaPins[configuredHost] = caSha256;
        writeConfigFile(configPath, config);
        settle(true);
      } else {
        settle(false);
        loadConnectScreen(-200, `Certificate for ${configuredHost} was not trusted.`);
      }
    })
    .catch(() => settle(false));
});

// Guarded IPC handlers — strictly restricted to our bundled local connect.html frame
ipcMain.handle('desktop:get-state', (event) => {
  if (!isLocalConnectFrame(event)) {
    throw new Error('Unauthorized IPC sender');
  }
  const { hostname } = getConfiguredOrigin();
  return {
    serverUrl: config.serverUrl,
    errorCode: lastLoadError.code,
    errorDescription: lastLoadError.description,
    hasCaPin: Boolean(config.trustedCaPins[hostname]),
  };
});

ipcMain.handle('desktop:save-server-url', (event, rawUrl: unknown) => {
  if (!isLocalConnectFrame(event)) {
    throw new Error('Unauthorized IPC sender');
  }
  if (typeof rawUrl !== 'string') {
    return { ok: false, error: 'Invalid server URL.' };
  }
  const check = validateServerUrl(rawUrl);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }
  config.serverUrl = check.origin;
  writeConfigFile(configPath, config);
  lastLoadError = {};
  navigateToServer();
  return { ok: true, serverUrl: check.origin };
});

ipcMain.handle('desktop:retry', (event) => {
  if (!isLocalConnectFrame(event)) {
    throw new Error('Unauthorized IPC sender');
  }
  navigateToServer();
});

ipcMain.handle('desktop:clear-ca-pin', (event) => {
  if (!isLocalConnectFrame(event)) {
    throw new Error('Unauthorized IPC sender');
  }
  const { hostname } = getConfiguredOrigin();
  delete config.trustedCaPins[hostname];
  writeConfigFile(configPath, config);
  return {
    serverUrl: config.serverUrl,
    errorCode: lastLoadError.code,
    errorDescription: lastLoadError.description,
    hasCaPin: false,
  };
});

// Strictly allowlisted manual launcher (no arbitrary paths; configured server origin or connect.html only)
ipcMain.handle('desktop:open-local-manual', async (event, kind: unknown) => {
  const frameUrl = event.senderFrame?.url || '';
  const { origin } = getConfiguredOrigin();
  if (!isLocalConnectFrame(event) && !isSameOrigin(frameUrl, origin)) {
    throw new Error('Unauthorized IPC sender');
  }
  if (kind !== 'pdf' && kind !== 'docx') return false;
  return openLocalManual(kind);
});

app.on('second-instance', () => {
  showAndFocusWindow();
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (isQuitting) app.quit();
});

app.whenReady().then(() => {
  config = readConfigFile(configPath);
  Menu.setApplicationMenu(null);
  createTray();
  createWindow();
});
