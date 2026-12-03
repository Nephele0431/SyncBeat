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

export function useSkinMods() {
  const [mods, setMods] = useState<OverlaySkinMod[]>([]);
  const [userModsDir, setUserModsDir] = useState('');
  const [loading, setLoading] = useState(true);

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
      setMods(list);
      setUserModsDir(typeof data.userModsDir === 'string' ? data.userModsDir : '');
      syncModStylesToHead(list);
      return list;
    } catch {
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return {
    mods,
    userModsDir,
    loading,
    reload,
  };
}
