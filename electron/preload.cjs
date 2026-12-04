const { contextBridge, ipcRenderer } = require('electron');

const VALID_COMMANDS = new Set(['toggle-play', 'next-track', 'toggle-mute']);

contextBridge.exposeInMainWorld('syncbeatDesktop', {
  isDesktop: true,
  platform: process.platform,
  getDesktopState: () => ipcRenderer.invoke('desktop:get-state'),
  minimize: () => ipcRenderer.invoke('desktop:window-minimize'),
  toggleMaximize: () => ipcRenderer.invoke('desktop:window-toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('desktop:window-close'),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('desktop:set-always-on-top', Boolean(enabled)),
  setCloseToTray: (enabled) => ipcRenderer.invoke('desktop:set-close-to-tray', Boolean(enabled)),
  setGlobalHotkeys: (enabled) => ipcRenderer.invoke('desktop:set-global-hotkeys', Boolean(enabled)),
  openDataFolder: () => ipcRenderer.invoke('desktop:open-data-folder'),
  openSkinModsFolder: () => ipcRenderer.invoke('desktop:open-skin-mods-folder'),
  saveUpdaterConfig: (cfg) => ipcRenderer.invoke('desktop:save-updater-config', cfg),
  checkForUpdates: () => ipcRenderer.invoke('desktop:check-for-updates'),
  downloadHotUpdate: () => ipcRenderer.invoke('desktop:download-hot-update'),
  applyHotUpdate: () => ipcRenderer.invoke('desktop:apply-hot-update'),
  openExternalUrl: (url) => ipcRenderer.invoke('desktop:open-external-url', String(url || '')),
  onPlaybackCommand: (listener) => {
    const handler = (_event, command) => {
      if (typeof command === 'string' && VALID_COMMANDS.has(command)) {
        listener(command);
      }
    };
    ipcRenderer.on('desktop:playback-command', handler);
    return () => ipcRenderer.removeListener('desktop:playback-command', handler);
  },
  onStateChange: (listener) => {
    const handler = (_event, state) => {
      if (state && typeof state === 'object') {
        listener(state);
      }
    };
    ipcRenderer.on('desktop:state-changed', handler);
    return () => ipcRenderer.removeListener('desktop:state-changed', handler);
  },
});
