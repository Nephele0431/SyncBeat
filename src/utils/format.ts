import type { GuardLevel, MediaSource, OverlayLayoutMode, OverlaySkin } from '../types';

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatSourceLabel(source: MediaSource): string {
  switch (source) {
    case 'netease':
      return '网易云音乐';
    case 'qqmusic':
      return 'QQ音乐';
    case 'kugou':
      return '酷狗音乐';
    case 'bilibili_video':
      return 'B站视频';
    case 'bilibili_audio':
      return 'B站音频';
    case 'folia':
      return 'Folia 舞台';
    case 'direct':
      return '自定义直链';
  }
}

export function formatGuardLabel(level?: GuardLevel): string {
  if (level === 1) return '总督';
  if (level === 2) return '提督';
  if (level === 3) return '舰长';
  return '';
}

export function formatPlayCount(count?: number): string {
  if (!count || count <= 0) return '';
  if (count >= 10000) return `${(count / 10000).toFixed(1)}万播放`;
  return `${count}播放`;
}

export function formatTimeClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function buildModeUrl(
  mode: 'console' | 'remote' | 'request' | 'overlay',
  roomCode: string,
  skin?: OverlaySkin,
  layoutMode?: OverlayLayoutMode,
  customSize?: { width: number; height: number } | null,
): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('room', roomCode);
  if (mode !== 'console') {
    url.searchParams.set('mode', mode);
  }
  if (mode === 'overlay' && skin) {
    url.searchParams.set('skin', skin);
  }
  if (mode === 'overlay' && layoutMode) {
    url.searchParams.set('layout', layoutMode);
  }
  if (mode === 'overlay' && customSize) {
    url.searchParams.set('w', String(Math.round(customSize.width)));
    url.searchParams.set('h', String(Math.round(customSize.height)));
  }
  return url.toString();
}

export function isSafeMediaHref(url?: string): boolean {
  if (!url) return false;
  return url.startsWith('/') || url.startsWith('https://') || url.startsWith('http://');
}
