const fs = require('node:fs');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  ipcMain,
  nativeImage,
  powerSaveBlocker,
  shell,
} = require('electron');

// Prevent transient upstream stream/network aborts from showing Electron's main-process crash dialog
process.on('uncaughtException', (err) => {
  console.error('[SyncBeat Main] Caught exception:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[SyncBeat Main] Unhandled rejection:', reason);
});

// Allow unattended audio/video autoplay for live-streaming song requests
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

// Single-instance lock so double-clicking the app focuses existing window
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
}

let mainWindow = null;
let tray = null;
let httpServer = null;
let activeRoomManager = null;
let serverPort = 13880;
let powerBlockerId = null;
let isQuitting = false;

const desktopPrefs = {
  alwaysOnTop: false,
  closeToTray: true,
  globalHotkeysEnabled: true,
};

function ensureWritableDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const probe = path.join(dir, '.write-probe');
  fs.writeFileSync(probe, 'ok', 'utf8');
  fs.unlinkSync(probe);
  return dir;
}

function resolvePortableDataDir() {
  // Portable Windows exe exposes PORTABLE_EXECUTABLE_DIR; fall back gracefully if folder is read-only
  const portableBase = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableBase) {
    try {
      return ensureWritableDir(path.join(portableBase, 'syncbeat-data'));
    } catch {
      // fall through to userData when portable exe is in a read-only location
    }
  }
  const userDir = path.join(app.getPath('userData'), 'syncbeat-data');
  fs.mkdirSync(userDir, { recursive: true });
  return userDir;
}

const dataDir = resolvePortableDataDir();
const skinModsDir = path.join(dataDir, 'skin-mods');
fs.mkdirSync(skinModsDir, { recursive: true });
const prefsPath = path.join(dataDir, 'desktop-prefs.json');

function loadDesktopPrefs() {
  try {
    if (fs.existsSync(prefsPath)) {
      const parsed = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
      if (typeof parsed.alwaysOnTop === 'boolean') desktopPrefs.alwaysOnTop = parsed.alwaysOnTop;
      if (typeof parsed.closeToTray === 'boolean') desktopPrefs.closeToTray = parsed.closeToTray;
      if (typeof parsed.globalHotkeysEnabled === 'boolean') {
        desktopPrefs.globalHotkeysEnabled = parsed.globalHotkeysEnabled;
      }
    }
  } catch {
    // use defaults
  }
}

function saveDesktopPrefs() {
  try {
    fs.writeFileSync(prefsPath, JSON.stringify(desktopPrefs, null, 2), 'utf8');
  } catch {
    // ignore write error
  }
}

function getPublicDesktopState() {
  return {
    isDesktop: true,
    platform: process.platform,
    alwaysOnTop: desktopPrefs.alwaysOnTop,
    closeToTray: desktopPrefs.closeToTray,
    globalHotkeysEnabled: desktopPrefs.globalHotkeysEnabled,
    isMaximized: mainWindow ? mainWindow.isMaximized() : false,
    serverPort,
    dataDir,
    hotkeys: {
      nextTrack: 'Ctrl+Alt+Right',
      togglePlay: 'Ctrl+Alt+P',
      toggleMute: 'Ctrl+Alt+M',
    },
  };
}

function broadcastDesktopState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop:state-changed', getPublicDesktopState());
  }
}

function dispatchPlaybackCommand(command) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop:playback-command', command);
  }
}

function registerHotkeys() {
  globalShortcut.unregisterAll();
  if (!desktopPrefs.globalHotkeysEnabled) return;
  try {
    globalShortcut.register('CommandOrControl+Alt+Right', () => dispatchPlaybackCommand('next-track'));
    globalShortcut.register('CommandOrControl+Alt+P', () => dispatchPlaybackCommand('toggle-play'));
    globalShortcut.register('CommandOrControl+Alt+M', () => dispatchPlaybackCommand('toggle-mute'));
  } catch {
    // hotkey conflict on OS is non-fatal
  }
}

function createTrayIconImage() {
  // Crisp rose-accented 16x16 PNG data URI (no external file dependency)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="#e11d48"/>
    <circle cx="16" cy="16" r="8" fill="none" stroke="#ffffff" stroke-width="2.5"/>
    <circle cx="16" cy="16" r="2.5" fill="#ffffff"/>
  </svg>`;
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  return nativeImage.createFromDataURL(dataUrl).resize({ width: 16, height: 16 });
}

function updateTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    {
      label: '显示音律直播台',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: '播放 / 暂停 (Ctrl+Alt+P)',
      click: () => dispatchPlaybackCommand('toggle-play'),
    },
    {
      label: '切下一首 (Ctrl+Alt+→)',
      click: () => dispatchPlaybackCommand('next-track'),
    },
    {
      label: '静音切换 (Ctrl+Alt+M)',
      click: () => dispatchPlaybackCommand('toggle-mute'),
    },
    { type: 'separator' },
    {
      label: '窗口置顶',
      type: 'checkbox',
      checked: desktopPrefs.alwaysOnTop,
      click: (item) => {
        desktopPrefs.alwaysOnTop = item.checked;
        if (mainWindow) mainWindow.setAlwaysOnTop(item.checked);
        saveDesktopPrefs();
        broadcastDesktopState();
      },
    },
    {
      label: '打开便携数据目录',
      click: () => void shell.openPath(dataDir),
    },
    {
      label: '打开皮肤 Mod 文件夹',
      click: () => void shell.openPath(skinModsDir),
    },
    { type: 'separator' },
    {
      label: '退出音律直播台',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function setupTray() {
  tray = new Tray(createTrayIconImage());
  tray.setToolTip('音律直播台 · SyncBeat Live');
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  updateTrayMenu();
}

function setupIpcHandlers() {
  ipcMain.handle('desktop:get-state', () => getPublicDesktopState());

  ipcMain.handle('desktop:window-minimize', () => {
    if (mainWindow) mainWindow.minimize();
  });

  ipcMain.handle('desktop:window-toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    broadcastDesktopState();
    return mainWindow.isMaximized();
  });

  ipcMain.handle('desktop:window-close', () => {
    if (!mainWindow) return;
    if (desktopPrefs.closeToTray) {
      mainWindow.hide();
    } else {
      isQuitting = true;
      app.quit();
    }
  });

  ipcMain.handle('desktop:set-always-on-top', (_event, enabled) => {
    desktopPrefs.alwaysOnTop = Boolean(enabled);
    if (mainWindow) mainWindow.setAlwaysOnTop(desktopPrefs.alwaysOnTop);
    saveDesktopPrefs();
    updateTrayMenu();
    broadcastDesktopState();
    return getPublicDesktopState();
  });

  ipcMain.handle('desktop:set-close-to-tray', (_event, enabled) => {
    desktopPrefs.closeToTray = Boolean(enabled);
    saveDesktopPrefs();
    broadcastDesktopState();
    return getPublicDesktopState();
  });

  ipcMain.handle('desktop:set-global-hotkeys', (_event, enabled) => {
    desktopPrefs.globalHotkeysEnabled = Boolean(enabled);
    registerHotkeys();
    saveDesktopPrefs();
    broadcastDesktopState();
    return getPublicDesktopState();
  });

  ipcMain.handle('desktop:open-data-folder', async () => {
    await shell.openPath(dataDir);
    return true;
  });

  ipcMain.handle('desktop:open-skin-mods-folder', async () => {
    fs.mkdirSync(skinModsDir, { recursive: true });
    await shell.openPath(skinModsDir);
    return true;
  });
}

async function bootDesktopApp() {
  loadDesktopPrefs();
  process.env.SYNCBEAT_DATA_DIR = dataDir;

  // Prevent OS from suspending background music/danmaku while gaming
  powerBlockerId = powerSaveBlocker.start('prevent-app-suspension');

  const { startStandaloneServer } = require(path.join(__dirname, '..', 'dist-server', 'server.cjs'));
  const preferredPort = Number(process.env.PORT || 13880);
  const { server, port, roomManager } = await startStandaloneServer(preferredPort);
  httpServer = server;
  activeRoomManager = roomManager;
  serverPort = port;

  setupIpcHandlers();
  setupTray();
  registerHotkeys();

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    frame: false,
    title: '音律直播台 · SyncBeat Live',
    backgroundColor: '#0f172a',
    alwaysOnTop: desktopPrefs.alwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('maximize', broadcastDesktopState);
  mainWindow.on('unmaximize', broadcastDesktopState);

  mainWindow.on('close', (event) => {
    if (!isQuitting && desktopPrefs.closeToTray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}`);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (!mainWindow.isVisible()) mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(bootDesktopApp).catch((err) => {
  console.error('SyncBeat desktop startup failed:', err);
  app.quit();
});

app.on('before-quit', () => {
  isQuitting = true;
  globalShortcut.unregisterAll();
  if (activeRoomManager && typeof activeRoomManager.flushPersist === 'function') {
    activeRoomManager.flushPersist();
  }
  if (powerBlockerId !== null && powerSaveBlocker.isStarted(powerBlockerId)) {
    powerSaveBlocker.stop(powerBlockerId);
  }
  if (httpServer) {
    httpServer.close();
    httpServer = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !desktopPrefs.closeToTray) {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow) {
    mainWindow.show();
    mainWindow.focus();
  } else {
    void bootDesktopApp();
  }
});
