import { useCallback, useEffect, useState } from 'react';

export type DesktopPlaybackCommand = 'toggle-play' | 'next-track' | 'toggle-mute';

export interface DesktopUpdaterConfig {
  githubRepo: string;
  mirrorPrefix: string;
  autoCheckUpdates: boolean;
}

export type DesktopUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready-to-restart'
  | 'shell-update-required'
  | 'error';

export interface DesktopUpdateState {
  status: DesktopUpdateStatus;
  currentAppVersion: string;
  shellVersion: string;
  runtimeMode: 'bundled' | 'hot-updated';
  latestVersion: string;
  minShellVersion: string;
  bundleSize: number;
  downloadPercent: number;
  releaseNotes: string;
  releasePageUrl: string;
  message: string;
  checkedAt: number;
}

export interface DesktopClientState {
  isDesktop: boolean;
  platform: string;
  alwaysOnTop: boolean;
  closeToTray: boolean;
  globalHotkeysEnabled: boolean;
  isMaximized: boolean;
  serverPort: number;
  dataDir: string;
  hotkeys: {
    nextTrack: string;
    togglePlay: string;
    toggleMute: string;
  };
  updaterConfig: DesktopUpdaterConfig;
  updateState: DesktopUpdateState;
}

interface SyncBeatDesktopApi {
  isDesktop: boolean;
  platform: string;
  getDesktopState: () => Promise<DesktopClientState>;
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<boolean>;
  closeWindow: () => Promise<void>;
  setAlwaysOnTop: (enabled: boolean) => Promise<DesktopClientState>;
  setCloseToTray: (enabled: boolean) => Promise<DesktopClientState>;
  setGlobalHotkeys: (enabled: boolean) => Promise<DesktopClientState>;
  openDataFolder: () => Promise<boolean>;
  openSkinModsFolder?: () => Promise<boolean>;
  saveUpdaterConfig?: (cfg: Partial<DesktopUpdaterConfig>) => Promise<DesktopClientState>;
  checkForUpdates?: () => Promise<DesktopClientState>;
  downloadHotUpdate?: () => Promise<DesktopClientState>;
  applyHotUpdate?: () => Promise<boolean>;
  openExternalUrl?: (url: string) => Promise<boolean>;
  onPlaybackCommand: (listener: (cmd: DesktopPlaybackCommand) => void) => () => void;
  onStateChange: (listener: (state: DesktopClientState) => void) => () => void;
}

declare global {
  interface Window {
    syncbeatDesktop?: SyncBeatDesktopApi;
  }
}

const DEFAULT_WEB_STATE: DesktopClientState = {
  isDesktop: false,
  platform: 'web',
  alwaysOnTop: false,
  closeToTray: true,
  globalHotkeysEnabled: true,
  isMaximized: false,
  serverPort: 13880,
  dataDir: '',
  hotkeys: {
    nextTrack: 'Ctrl+Alt+Right',
    togglePlay: 'Ctrl+Alt+P',
    toggleMute: 'Ctrl+Alt+M',
  },
  updaterConfig: {
    githubRepo: '',
    mirrorPrefix: '',
    autoCheckUpdates: true,
  },
  updateState: {
    status: 'idle',
    currentAppVersion: '1.0.0',
    shellVersion: '1.0.0',
    runtimeMode: 'bundled',
    latestVersion: '',
    minShellVersion: '',
    bundleSize: 0,
    downloadPercent: 0,
    releaseNotes: '',
    releasePageUrl: '',
    message: '',
    checkedAt: 0,
  },
};

function mergeDesktopState(incoming: Partial<DesktopClientState>): DesktopClientState {
  return {
    ...DEFAULT_WEB_STATE,
    ...incoming,
    hotkeys: {
      ...DEFAULT_WEB_STATE.hotkeys,
      ...(incoming.hotkeys || {}),
    },
    updaterConfig: {
      ...DEFAULT_WEB_STATE.updaterConfig,
      ...(incoming.updaterConfig || {}),
    },
    updateState: {
      ...DEFAULT_WEB_STATE.updateState,
      ...(incoming.updateState || {}),
    },
  };
}

export function useDesktopBridge(onCommand?: (cmd: DesktopPlaybackCommand) => void) {
  const api = typeof window !== 'undefined' ? window.syncbeatDesktop : undefined;
  const isDesktop = Boolean(api?.isDesktop);
  const [desktopState, setDesktopState] = useState<DesktopClientState>(() => ({
    ...DEFAULT_WEB_STATE,
    isDesktop,
    platform: api?.platform || 'web',
  }));

  useEffect(() => {
    if (!api) return;
    let active = true;
    api
      .getDesktopState()
      .then((st) => {
        if (active && st) setDesktopState(mergeDesktopState(st));
      })
      .catch(() => {});

    const unsubState = api.onStateChange((st) => {
      if (active) setDesktopState(mergeDesktopState(st));
    });

    return () => {
      active = false;
      unsubState();
    };
  }, [api]);

  useEffect(() => {
    if (!api || !onCommand) return;
    return api.onPlaybackCommand(onCommand);
  }, [api, onCommand]);

  const minimize = useCallback(() => api?.minimize(), [api]);
  const toggleMaximize = useCallback(() => api?.toggleMaximize(), [api]);
  const closeWindow = useCallback(() => api?.closeWindow(), [api]);

  const setAlwaysOnTop = useCallback(
    async (enabled: boolean) => {
      if (!api) return;
      const next = await api.setAlwaysOnTop(enabled);
      setDesktopState(mergeDesktopState(next));
    },
    [api],
  );

  const setCloseToTray = useCallback(
    async (enabled: boolean) => {
      if (!api) return;
      const next = await api.setCloseToTray(enabled);
      setDesktopState(mergeDesktopState(next));
    },
    [api],
  );

  const setGlobalHotkeys = useCallback(
    async (enabled: boolean) => {
      if (!api) return;
      const next = await api.setGlobalHotkeys(enabled);
      setDesktopState(mergeDesktopState(next));
    },
    [api],
  );

  const openDataFolder = useCallback(() => api?.openDataFolder(), [api]);
  const openSkinModsFolder = useCallback(() => api?.openSkinModsFolder?.(), [api]);

  const saveUpdaterConfig = useCallback(
    async (cfg: Partial<DesktopUpdaterConfig>) => {
      if (!api?.saveUpdaterConfig) return;
      const next = await api.saveUpdaterConfig(cfg);
      setDesktopState(mergeDesktopState(next));
    },
    [api],
  );

  const checkForUpdates = useCallback(async () => {
    if (!api?.checkForUpdates) return;
    const next = await api.checkForUpdates();
    setDesktopState(mergeDesktopState(next));
  }, [api]);

  const downloadHotUpdate = useCallback(async () => {
    if (!api?.downloadHotUpdate) return;
    const next = await api.downloadHotUpdate();
    setDesktopState(mergeDesktopState(next));
  }, [api]);

  const applyHotUpdate = useCallback(() => api?.applyHotUpdate?.(), [api]);
  const openExternalUrl = useCallback((url: string) => api?.openExternalUrl?.(url), [api]);

  return {
    isDesktop,
    desktopState,
    minimize,
    toggleMaximize,
    closeWindow,
    setAlwaysOnTop,
    setCloseToTray,
    setGlobalHotkeys,
    openDataFolder,
    openSkinModsFolder,
    saveUpdaterConfig,
    checkForUpdates,
    downloadHotUpdate,
    applyHotUpdate,
    openExternalUrl,
  };
}
