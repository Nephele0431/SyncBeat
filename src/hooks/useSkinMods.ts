import { useCallback, useEffect, useState } from 'react';
import type { OverlaySkinMod } from '../types';

const STYLE_ELEMENT_ID = 'syncbeat-skin-mod-styles';

function syncModStylesToHead(mods: OverlaySkinMod[]): void {
  if (typeof document === 'undefined') return;
  const combinedCss = mods
    .map((m) => (m.customCss ? `/* mod:${m.id} */\n${m.customCss}` : ''))
    .filter(Boolean)
    .join('\n\n');

  let styleEl = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (!combinedCss) {
    if (styleEl) styleEl.remove();
    return;
  }
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = STYLE_ELEMENT_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = combinedCss;
}

interface SkinModMutationResponse {
  ok?: boolean;
  mod?: OverlaySkinMod;
  mods?: OverlaySkinMod[];
  userModsDir?: string;
  error?: string;
}

export function useSkinMods() {
  const [mods, setMods] = useState<OverlaySkinMod[]>([]);
  const [userModsDir, setUserModsDir] = useState('');
  const [loading, setLoading] = useState(true);

  const applyList = useCallback((list: OverlaySkinMod[], dir?: string) => {
    setMods(list);
    if (typeof dir === 'string') setUserModsDir(dir);
    syncModStylesToHead(list);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/skin-mods');
      if (!res.ok) return [];
      const data = (await res.json()) as {
        mods?: OverlaySkinMod[];
        userModsDir?: string;
      };
      const list = Array.isArray(data.mods) ? data.mods : [];
      applyList(list, data.userModsDir);
      return list;
    } catch {
      return [];
    } finally {
      setLoading(false);
    }
  }, [applyList]);

  const createTemplate = useCallback(
    async (roomCode: string, hostToken?: string, preferredName?: string): Promise<OverlaySkinMod> => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SyncBeat-Client',
      };
      if (hostToken) headers.Authorization = `Bearer ${hostToken}`;
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}/skin-mods/create-template`, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({ name: preferredName || '' }),
      });
      const data = (await res.json().catch(() => ({}))) as SkinModMutationResponse;
      if (!res.ok || !data.mod) {
        throw new Error(data.error || '生成自定义皮肤模板失败');
      }
      if (Array.isArray(data.mods)) {
        applyList(data.mods, data.userModsDir);
      }
      return data.mod;
    },
    [applyList],
  );

  const importZip = useCallback(
    async (roomCode: string, file: File, hostToken?: string): Promise<OverlaySkinMod> => {
      if (file.size > 2 * 1024 * 1024) {
        throw new Error('皮肤压缩包超过 2MB 限制');
      }
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-Requested-With': 'SyncBeat-Client',
      };
      if (hostToken) headers.Authorization = `Bearer ${hostToken}`;
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}/skin-mods/import-zip`, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: file,
      });
      const data = (await res.json().catch(() => ({}))) as SkinModMutationResponse;
      if (!res.ok || !data.mod) {
        throw new Error(data.error || '导入皮肤压缩包失败');
      }
      if (Array.isArray(data.mods)) {
        applyList(data.mods, data.userModsDir);
      }
      return data.mod;
    },
    [applyList],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  return {
    mods,
    userModsDir,
    loading,
    reload,
    createTemplate,
    importZip,
  };
}
