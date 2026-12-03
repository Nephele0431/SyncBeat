import { useCallback, useEffect, useState } from 'react';

export type DesktopPlaybackCommand = 'toggle-play' | 'next-track' | 'toggle-mute';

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
};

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
        if (active && st) setDesktopState(st);
      })
      .catch(() => {});

    const unsubState = api.onStateChange((st) => {
      if (active) setDesktopState(st);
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
      setDesktopState(next);
    },
    [api],
  );

  const setCloseToTray = useCallback(
    async (enabled: boolean) => {
      if (!api) return;
      const next = await api.setCloseToTray(enabled);
      setDesktopState(next);
    },
    [api],
  );

  const setGlobalHotkeys = useCallback(
    async (enabled: boolean) => {
      if (!api) return;
      const next = await api.setGlobalHotkeys(enabled);
      setDesktopState(next);
    },
    [api],
  );

  const openDataFolder = useCallback(() => api?.openDataFolder(), [api]);
  const openSkinModsFolder = useCallback(() => api?.openSkinModsFolder?.(), [api]);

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
  };
}
