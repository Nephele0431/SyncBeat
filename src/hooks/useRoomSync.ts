import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AccountProfile,
  ClientRole,
  ConnectedDevice,
  DanmakuEventItem,
  GuardLevel,
  MediaTrack,
  OverlayConfig,
  PlaybackState,
  PortableRoomConfig,
  RequestRuleConfig,
  RoomState,
  SearchResultItem,
  WsServerMessage,
} from '../types';

export interface RoomApiError {
  message: string;
  needsPasscode?: boolean;
}

export function useRoomSync(roomCode: string, role: ClientRole, deviceLabel?: string) {
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [hostToken, setHostToken] = useState<string>('');
  const [authRequired, setAuthRequired] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hostTokenRef = useRef<string>('');

  useEffect(() => {
    hostTokenRef.current = hostToken;
  }, [hostToken]);

  const apiFetch = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const headers = new Headers(init?.headers || {});
      if (init?.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      if (hostTokenRef.current) {
        headers.set('Authorization', `Bearer ${hostTokenRef.current}`);
      }
      const res = await fetch(url, { ...init, headers });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setAuthRequired(true);
        throw new Error(data.error || '需要验证房间主控口令');
      }
      if (!res.ok) {
        throw new Error(data.error || data.message || `请求失败 (${res.status})`);
      }
      return data as T;
    },
    [],
  );

  // Initial REST hydration + WebSocket real-time connection
  useEffect(() => {
    let disposed = false;
    setLoading(true);
    setAuthRequired(false);

    // Fetch initial snapshot over HTTP immediately
    fetch(`/api/rooms/${encodeURIComponent(roomCode)}`)
      .then((r) => r.json())
      .then((data: RoomState) => {
        if (!disposed) {
          setRoomState(data);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!disposed) setLoading(false);
      });

    let retryMs = 1000;

    const connectWs = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({ room: roomCode, role });
      if (deviceLabel) params.set('label', deviceLabel);
      const wsUrl = `${protocol}//${window.location.host}/ws?${params.toString()}`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        retryMs = 1000;
        setWsConnected(true);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(event.data) as WsServerMessage;
          if (msg.type === 'room:state') {
            setRoomState(msg.payload as RoomState);
            setLoading(false);
          } else if (msg.type === 'playback:update') {
            const playback = msg.payload as PlaybackState;
            setRoomState((prev) => (prev ? { ...prev, playback } : prev));
          } else if (msg.type === 'queue:update') {
            const queue = msg.payload as MediaTrack[];
            setRoomState((prev) => (prev ? { ...prev, queue } : prev));
          } else if (msg.type === 'devices:update') {
            const devices = msg.payload as ConnectedDevice[];
            setRoomState((prev) => (prev ? { ...prev, devices } : prev));
          } else if (msg.type === 'danmaku:event') {
            const item = msg.payload as DanmakuEventItem;
            setRoomState((prev) => {
              if (!prev) return prev;
              if (prev.danmakuLog.some((existing) => existing.id === item.id)) {
                return prev;
              }
              return {
                ...prev,
                danmakuLog: [item, ...prev.danmakuLog].slice(0, 80),
              };
            });
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsConnected(false);
        reconnectTimerRef.current = setTimeout(() => {
          retryMs = Math.min(retryMs * 1.6, 8000);
          connectWs();
        }, retryMs);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [roomCode, role, deviceLabel]);

  const sendPlaybackProgress = useCallback((positionSec: number) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'playback:progress',
          payload: { positionSec },
          token: hostTokenRef.current || undefined,
        }),
      );
    }
  }, []);

  const verifyPasscode = useCallback(
    async (passcode: string) => {
      const res = await apiFetch<{ ok: boolean; token: string }>(
        `/api/rooms/${encodeURIComponent(roomCode)}/auth/verify`,
        {
          method: 'POST',
          body: JSON.stringify({ passcode }),
        },
      );
      setHostToken(res.token);
      setAuthRequired(false);
      return res.token;
    },
    [apiFetch, roomCode],
  );

  const setPasscode = useCallback(
    async (passcode: string) => {
      const res = await apiFetch<{ ok: boolean; token: string; hasHostPasscode: boolean }>(
        `/api/rooms/${encodeURIComponent(roomCode)}/auth/passcode`,
        {
          method: 'POST',
          body: JSON.stringify({ passcode }),
        },
      );
      setHostToken(res.token);
      setAuthRequired(false);
      return res;
    },
    [apiFetch, roomCode],
  );

  const searchTracks = useCallback(
    async (q: string, source: 'auto' | 'netease' | 'bilibili_video' | 'bilibili_audio' = 'auto') => {
      const res = await apiFetch<{ results: SearchResultItem[] }>(
        `/api/rooms/${encodeURIComponent(roomCode)}/search?q=${encodeURIComponent(q)}&source=${encodeURIComponent(source)}`,
      );
      return res.results;
    },
    [apiFetch, roomCode],
  );

  const enqueueTrack = useCallback(
    async (
      track: SearchResultItem,
      opts: { requesterName: string; bypassRules?: boolean; pin?: boolean; guardLevel?: GuardLevel },
    ) => {
      return apiFetch<{ ok: boolean; message: string; track?: MediaTrack }>(
        `/api/rooms/${encodeURIComponent(roomCode)}/queue`,
        {
          method: 'POST',
          body: JSON.stringify({ track, ...opts }),
        },
      );
    },
    [apiFetch, roomCode],
  );

  const queueAction = useCallback(
    async (
      action: 'next' | 'playNow' | 'pin' | 'remove' | 'moveUp' | 'moveDown' | 'clear',
      trackId?: string,
    ) => {
      const state = await apiFetch<RoomState>(
        `/api/rooms/${encodeURIComponent(roomCode)}/queue/${action}`,
        {
          method: 'POST',
          body: JSON.stringify({ trackId }),
        },
      );
      setRoomState(state);
      return state;
    },
    [apiFetch, roomCode],
  );

  const updatePlayback = useCallback(
    async (
      patch: Partial<{
        isPlaying: boolean;
        positionSec: number;
        volume: number;
        muted: boolean;
        preferVideoMode: boolean;
      }>,
    ) => {
      const state = await apiFetch<RoomState>(
        `/api/rooms/${encodeURIComponent(roomCode)}/playback`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      );
      setRoomState(state);
      return state;
    },
    [apiFetch, roomCode],
  );

  const updateRules = useCallback(
    async (patch: Partial<RequestRuleConfig>) => {
      const state = await apiFetch<RoomState>(
        `/api/rooms/${encodeURIComponent(roomCode)}/rules`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      );
      setRoomState(state);
      return state;
    },
    [apiFetch, roomCode],
  );

  const updateOverlay = useCallback(
    async (patch: Partial<OverlayConfig>) => {
      const state = await apiFetch<RoomState>(
        `/api/rooms/${encodeURIComponent(roomCode)}/overlay`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      );
      setRoomState(state);
      return state;
    },
    [apiFetch, roomCode],
  );

  const updateRoomName = useCallback(
    async (roomName: string) => {
      const state = await apiFetch<RoomState>(
        `/api/rooms/${encodeURIComponent(roomCode)}/meta`,
        {
          method: 'PATCH',
          body: JSON.stringify({ roomName }),
        },
      );
      setRoomState(state);
      return state;
    },
    [apiFetch, roomCode],
  );

  const addIdleTrack = useCallback(
    async (track: SearchResultItem) => {
      const state = await apiFetch<RoomState>(
        `/api/rooms/${encodeURIComponent(roomCode)}/idle`,
        {
          method: 'POST',
          body: JSON.stringify({ track }),
        },
      );
      setRoomState(state);
      return state;
    },
    [apiFetch, roomCode],
  );

  const removeIdleTrack = useCallback(
    async (trackId: string) => {
      const state = await apiFetch<RoomState>(
        `/api/rooms/${encodeURIComponent(roomCode)}/idle/${encodeURIComponent(trackId)}`,
        { method: 'DELETE' },
      );
      setRoomState(state);
      return state;
    },
    [apiFetch, roomCode],
  );

  const connectBilibiliLive = useCallback(
    async (bilibiliRoomId: string) => {
      const state = await apiFetch<RoomState>(
        `/api/rooms/${encodeURIComponent(roomCode)}/live/connect`,
        {
          method: 'POST',
          body: JSON.stringify({ bilibiliRoomId }),
        },
      );
      setRoomState(state);
      return state;
    },
    [apiFetch, roomCode],
  );

  const disconnectBilibiliLive = useCallback(async () => {
    const state = await apiFetch<RoomState>(
      `/api/rooms/${encodeURIComponent(roomCode)}/live/disconnect`,
      { method: 'POST' },
    );
    setRoomState(state);
    return state;
  }, [apiFetch, roomCode]);

  const sendTestDanmaku = useCallback(
    async (payload: {
      kind: 'danmaku' | 'gift';
      username: string;
      content?: string;
      guardLevel?: GuardLevel;
      giftName?: string;
      num?: number;
      totalCoinYuan?: number;
    }) => {
      return apiFetch<{ ok: boolean; resultNote?: string }>(
        `/api/rooms/${encodeURIComponent(roomCode)}/danmaku/test`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
    },
    [apiFetch, roomCode],
  );

  const generateBiliQr = useCallback(async () => {
    return apiFetch<{ qrcodeKey: string; url: string; qrDataUrl: string }>(
      `/api/rooms/${encodeURIComponent(roomCode)}/accounts/bilibili/qr/generate`,
      { method: 'POST' },
    );
  }, [apiFetch, roomCode]);

  const pollBiliQr = useCallback(
    async (qrcodeKey: string) => {
      return apiFetch<{
        status: 'waiting' | 'scanned' | 'expired' | 'confirmed';
        message: string;
        profile?: AccountProfile;
      }>(`/api/rooms/${encodeURIComponent(roomCode)}/accounts/bilibili/qr/poll`, {
        method: 'POST',
        body: JSON.stringify({ qrcodeKey }),
      });
    },
    [apiFetch, roomCode],
  );

  const loginBiliCookie = useCallback(
    async (cookie: string) => {
      return apiFetch<{ ok: boolean; profile: AccountProfile; state: RoomState }>(
        `/api/rooms/${encodeURIComponent(roomCode)}/accounts/bilibili/cookie`,
        {
          method: 'POST',
          body: JSON.stringify({ cookie }),
        },
      );
    },
    [apiFetch, roomCode],
  );

  const logoutBili = useCallback(async () => {
    const state = await apiFetch<RoomState>(
      `/api/rooms/${encodeURIComponent(roomCode)}/accounts/bilibili`,
      { method: 'DELETE' },
    );
    setRoomState(state);
    return state;
  }, [apiFetch, roomCode]);

  const loginNetEaseCookie = useCallback(
    async (cookie: string) => {
      return apiFetch<{ ok: boolean; profile: AccountProfile; state: RoomState }>(
        `/api/rooms/${encodeURIComponent(roomCode)}/accounts/netease/cookie`,
        {
          method: 'POST',
          body: JSON.stringify({ cookie }),
        },
      );
    },
    [apiFetch, roomCode],
  );

  const logoutNetEase = useCallback(async () => {
    const state = await apiFetch<RoomState>(
      `/api/rooms/${encodeURIComponent(roomCode)}/accounts/netease`,
      { method: 'DELETE' },
    );
    setRoomState(state);
    return state;
  }, [apiFetch, roomCode]);

  const exportConfig = useCallback(async () => {
    return apiFetch<PortableRoomConfig>(`/api/rooms/${encodeURIComponent(roomCode)}/export`);
  }, [apiFetch, roomCode]);

  const importConfig = useCallback(
    async (cfg: Partial<PortableRoomConfig>) => {
      const state = await apiFetch<RoomState>(
        `/api/rooms/${encodeURIComponent(roomCode)}/import`,
        {
          method: 'POST',
          body: JSON.stringify(cfg),
        },
      );
      setRoomState(state);
      return state;
    },
    [apiFetch, roomCode],
  );

  return {
    roomState,
    wsConnected,
    loading,
    authRequired,
    setAuthRequired,
    hasHostToken: Boolean(hostToken),
    verifyPasscode,
    setPasscode,
    sendPlaybackProgress,
    searchTracks,
    enqueueTrack,
    queueAction,
    updatePlayback,
    updateRules,
    updateOverlay,
    updateRoomName,
    addIdleTrack,
    removeIdleTrack,
    connectBilibiliLive,
    disconnectBilibiliLive,
    sendTestDanmaku,
    generateBiliQr,
    pollBiliQr,
    loginBiliCookie,
    logoutBili,
    loginNetEaseCookie,
    logoutNetEase,
    exportConfig,
    importConfig,
  };
}
