import { useEffect, useState } from 'react';
import { AudienceRequestView } from './components/AudienceRequestView';
import { ObsOverlayView } from './components/ObsOverlayView';
import { RemoteControllerView } from './components/RemoteControllerView';
import { StudioConsole } from './components/StudioConsole';
import type { OverlaySkin } from './types';

function readUrlContext(): {
  mode: 'console' | 'overlay' | 'remote' | 'request';
  roomCode: string;
  skin?: OverlaySkin;
} {
  const params = new URLSearchParams(window.location.search);
  const rawMode = params.get('mode');
  const mode =
    rawMode === 'overlay' || rawMode === 'remote' || rawMode === 'request' ? rawMode : 'console';

  const rawRoom = (params.get('room') || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const roomCode = rawRoom.length >= 3 && rawRoom.length <= 32 ? rawRoom : 'STUDIO-01';

  const rawSkin = params.get('skin');
  const skin: OverlaySkin | undefined =
    rawSkin === 'glass' || rawSkin === 'minimal' || rawSkin === 'vinyl' || rawSkin === 'video'
      ? rawSkin
      : undefined;

  return { mode, roomCode, skin };
}

export default function App() {
  const [urlCtx, setUrlCtx] = useState(() => readUrlContext());
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('syncbeat-theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('syncbeat-theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors in restricted iframes
    }
  }, [darkMode]);

  useEffect(() => {
    const onPopState = () => setUrlCtx(readUrlContext());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleSwitchRoom = (rawCode: string) => {
    const cleaned = rawCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleaned.length < 3) return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', cleaned);
    window.history.pushState({}, '', url.toString());
    setUrlCtx((prev) => ({ ...prev, roomCode: cleaned }));
  };

  if (urlCtx.mode === 'overlay') {
    return <ObsOverlayView roomCode={urlCtx.roomCode} skinParam={urlCtx.skin} />;
  }

  if (urlCtx.mode === 'remote') {
    return <RemoteControllerView roomCode={urlCtx.roomCode} />;
  }

  if (urlCtx.mode === 'request') {
    return <AudienceRequestView roomCode={urlCtx.roomCode} />;
  }

  return (
    <StudioConsole
      roomCode={urlCtx.roomCode}
      onSwitchRoom={handleSwitchRoom}
      darkMode={darkMode}
      onToggleDarkMode={() => setDarkMode((d) => !d)}
    />
  );
}
