const path = require('node:path');
const { app, BrowserWindow, shell } = require('electron');

// Allow unattended audio/video autoplay for live-streaming song requests
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let mainWindow = null;
let httpServer = null;

async function bootDesktopApp() {
  const { startStandaloneServer } = require(path.join(__dirname, '..', 'dist-server', 'server.cjs'));
  const { server, port } = await startStandaloneServer(Number(process.env.PORT || 3000));
  httpServer = server;

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: '音律直播台 · SyncBeat Live',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(bootDesktopApp).catch((err) => {
  console.error('Desktop startup failed:', err);
  app.quit();
});

app.on('window-all-closed', () => {
  if (httpServer) {
    httpServer.close();
    httpServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    bootDesktopApp();
  }
});
