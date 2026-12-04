import type { MediaTrack, SearchResultItem } from '../src/types.ts';

export const DEFAULT_FOLIA_BASE_URL = 'http://127.0.0.1:32107';

/**
 * Strictly confine Folia Stage API connections to local loopback addresses
 * (chthollyphile/folia-major local Stage Mode default http://127.0.0.1:32107)
 * to prevent external/LAN SSRF.
 */
export function validateFoliaBaseUrl(rawUrl?: string): { ok: boolean; url?: string; error?: string } {
  const input = String(rawUrl || DEFAULT_FOLIA_BASE_URL).trim();
  if (!input) return { ok: true, url: DEFAULT_FOLIA_BASE_URL };
  try {
    const parsed = new URL(input);
    if (parsed.protocol !== 'http:') {
      return { ok: false, error: 'Folia Stage 本地接口仅支持 http://127.0.0.1 或 http://localhost' };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost') {
      return { ok: false, error: '出于安全限制，Folia Stage 仅允许连接本机地址（127.0.0.1 / localhost）' };
    }
    const port = Number(parsed.port || 32107);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      return { ok: false, error: 'Folia Stage 端口号需在 1024 - 65535 之间（默认 32107）' };
    }
    return { ok: true, url: `http://${host}:${port}` };
  } catch {
    return { ok: false, error: 'Folia Stage 地址格式无效，示例：http://127.0.0.1:32107' };
  }
}

async function foliaFetchJson<T>(
  baseUrl: string,
  endpoint: string,
  options: { method?: 'GET' | 'POST'; token?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const check = validateFoliaBaseUrl(baseUrl);
  if (!check.ok || !check.url) {
    throw new Error(check.error || 'Folia 地址无效');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('连接 Folia Stage 超时')), options.timeoutMs ?? 4500);
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${check.url}${endpoint}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, data: null };
    }
    const data = (await res.json().catch(() => null)) as T | null;
    return { ok: true, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkFoliaStageConnection(
  baseUrl: string,
  token?: string,
): Promise<{
  connected: boolean;
  currentFoliaTitle?: string;
  statusMessage: string;
}> {
  const check = validateFoliaBaseUrl(baseUrl);
  if (!check.ok || !check.url) {
    return { connected: false, statusMessage: check.error || 'Folia 地址无效' };
  }
  try {
    const health = await foliaFetchJson<Record<string, unknown>>(check.url, '/stage/health', {
      token,
      timeoutMs: 3500,
    });
    if (!health.ok) {
      return {
        connected: false,
        statusMessage:
          health.status === 401
            ? 'Folia Stage Bearer Token 校验失败，请在 Folia 舞台设置中核对令牌'
            : `无法连接 Folia Stage（HTTP ${health.status}）`,
      };
    }

    let currentFoliaTitle = '';
    try {
      const status = await foliaFetchJson<Record<string, unknown>>(check.url, '/stage/player/status', {
        token,
        timeoutMs: 3000,
      });
      if (status.ok && status.data) {
        const trackObj =
          (status.data.track as Record<string, unknown> | undefined) ||
          (status.data.currentTrack as Record<string, unknown> | undefined) ||
          ((status.data.data as Record<string, unknown> | undefined)?.track as
            | Record<string, unknown>
            | undefined);
        const title = String(trackObj?.title || trackObj?.name || status.data.title || '').trim();
        const artist = String(trackObj?.artist || trackObj?.singer || '').trim();
        if (title) {
          currentFoliaTitle = artist ? `${title} - ${artist}` : title;
        }
      }
    } catch {
      // health succeeded even if player status requires playback
    }

    return {
      connected: true,
      currentFoliaTitle: currentFoliaTitle || undefined,
      statusMessage: currentFoliaTitle
        ? `已连接 Folia Stage（${check.url}）· 正在播放：${currentFoliaTitle}`
        : `已连接 Folia Stage（${check.url}）`,
    };
  } catch {
    return {
      connected: false,
      statusMessage: `未检测到本地 Folia Stage 服务（${check.url}），请先在 Folia 客户端开启 Stage Mode`,
    };
  }
}

export async function searchFoliaStage(
  keyword: string,
  baseUrl: string,
  token?: string,
  limit = 10,
): Promise<SearchResultItem[]> {
  const query = keyword.trim();
  if (!query) return [];
  try {
    const res = await foliaFetchJson<unknown>(baseUrl, '/stage/player/search', {
      method: 'POST',
      token,
      body: { query, keyword: query, limit },
      timeoutMs: 6000,
    });
    if (!res.ok || !res.data) return [];

    const raw = res.data as Record<string, unknown>;
    const dataObj = (raw.data && typeof raw.data === 'object' ? raw.data : raw) as Record<
      string,
      unknown
    >;
    const listCandidates =
      dataObj.tracks || dataObj.items || dataObj.list || dataObj.results || dataObj.songs || res.data;
    const list = Array.isArray(listCandidates) ? listCandidates : [];

    return list
      .slice(0, limit)
      .map((item): SearchResultItem | null => {
        if (!item || typeof item !== 'object') return null;
        const obj = item as Record<string, unknown>;
        const id = String(obj.id || obj.trackId || obj.songId || obj.mid || obj.hash || '').trim();
        const title = String(obj.title || obj.name || obj.songName || '').trim();
        if (!id || !title) return null;
        const artistVal = obj.artist || obj.artists || obj.singer || obj.author;
        let artist = 'Folia 曲库';
        if (typeof artistVal === 'string' && artistVal.trim()) {
          artist = artistVal.trim();
        } else if (Array.isArray(artistVal)) {
          artist =
            artistVal
              .map((a) => (typeof a === 'string' ? a : String((a as { name?: string })?.name || '')))
              .filter(Boolean)
              .join(' / ') || 'Folia 曲库';
        }
        const rawDur = Number(obj.durationSec ?? obj.duration ?? 0);
        const durationSec = rawDur > 10000 ? Math.round(rawDur / 1000) : Math.max(0, Math.round(rawDur));
        const providerTag = String(obj.source || obj.platform || obj.provider || '').trim();
        return {
          sourceId: id,
          extraId: providerTag || undefined,
          source: 'folia',
          mediaKind: 'audio',
          title,
          artist: providerTag ? `${artist} · ${providerTag}` : artist,
          album: typeof obj.album === 'string' ? obj.album : undefined,
          coverUrl: '',
          durationSec,
        };
      })
      .filter((x): x is SearchResultItem => Boolean(x));
  } catch {
    return [];
  }
}

export async function triggerFoliaStagePlay(
  track: MediaTrack,
  baseUrl: string,
  token?: string,
): Promise<{ ok: boolean; message: string }> {
  try {
    if (track.source === 'folia') {
      const res = await foliaFetchJson<Record<string, unknown>>(baseUrl, '/stage/player/play', {
        method: 'POST',
        token,
        body: {
          id: track.sourceId,
          trackId: track.sourceId,
          source: track.extraId || undefined,
          title: track.title,
          artist: track.artist,
        },
        timeoutMs: 5000,
      });
      if (res.ok) {
        return { ok: true, message: `已推送至 Folia Stage 播放：${track.title}` };
      }
      return { ok: false, message: `Folia Stage 播放请求返回 HTTP ${res.status}` };
    }

    // For non-Folia tracks when syncPlaybackToFolia is enabled: search in Folia and play best match
    const matches = await searchFoliaStage(`${track.title} ${track.artist}`, baseUrl, token, 1);
    const best = matches[0];
    if (!best) {
      return { ok: false, message: 'Folia 曲库中未匹配到同名曲目' };
    }
    const res = await foliaFetchJson<Record<string, unknown>>(baseUrl, '/stage/player/play', {
      method: 'POST',
      token,
      body: {
        id: best.sourceId,
        trackId: best.sourceId,
        source: best.extraId || undefined,
        title: best.title,
        artist: best.artist,
      },
      timeoutMs: 5000,
    });
    return res.ok
      ? { ok: true, message: `已同步推送到 Folia 舞台：${best.title}` }
      : { ok: false, message: `Folia Stage 同步失败（HTTP ${res.status}）` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Folia Stage 连接失败',
    };
  }
}

export async function sendFoliaStageControl(
  action: 'play' | 'pause' | 'next' | 'previous',
  baseUrl: string,
  token?: string,
): Promise<boolean> {
  try {
    const res = await foliaFetchJson<unknown>(baseUrl, '/stage/player/control', {
      method: 'POST',
      token,
      body: { action, command: action },
      timeoutMs: 3500,
    });
    return res.ok;
  } catch {
    return false;
  }
}
