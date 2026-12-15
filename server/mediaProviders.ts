import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type {
  AccountProfile,
  ConfigurableMediaSource,
  MediaSource,
  MediaTrack,
  SearchResultItem,
  SearchSourceFilter,
} from '../src/types.ts';
import { searchFoliaStage, triggerFoliaStagePlay } from './foliaBridge.ts';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MAINLAND_CHINA_IPS = [
  '218.75.111.114',
  '111.206.176.1',
  '112.12.12.12',
  '119.29.29.29',
  '223.5.5.5',
  '211.161.244.70',
] as const;

export function getChinaMainlandHeaders(): Record<string, string> {
  const ip = MAINLAND_CHINA_IPS[Math.floor(Math.random() * MAINLAND_CHINA_IPS.length)];
  return {
    'X-Real-IP': ip,
    'X-Forwarded-For': ip,
  };
}

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  '.bilivideo.com',
  '.bilivideo.cn',
  '.hdslb.com',
  '.bilibili.com',
  '.biliapi.net',
  '.akamaized.net',
  '.music.126.net',
  '.vod.126.net',
  '.music.163.com',
  'music.163.com',
  '.qq.com',
  '.gtimg.cn',
  '.qqmusic.qq.com',
  '.kugou.com',
  '.kgimg.com',
  '.kugou.net',
];

export interface ProviderAuthContext {
  bilibili?: string;
  netease?: string;
  qqmusic?: string;
  kugou?: string;
  folia?: {
    enabled: boolean;
    baseUrl: string;
    token?: string;
  };
}

let cachedBuvid3 = '';
let cachedBuvidAt = 0;

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

export function isAllowedProxyUrl(rawUrl: string): { ok: boolean; url?: URL; reason?: string } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, reason: 'Unsupported URL protocol' };
    }
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return { ok: false, reason: 'Private network hosts are blocked' };
    }
    const host = parsed.hostname.toLowerCase();
    const allowed = ALLOWED_MEDIA_HOST_SUFFIXES.some((suffix) =>
      suffix.startsWith('.') ? host.endsWith(suffix) || host === suffix.slice(1) : host === suffix,
    );
    if (!allowed) {
      return { ok: false, reason: `Host not in allowlist: ${host}` };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, reason: 'Invalid URL' };
  }
}

export function normalizeCoverUrl(rawUrl?: string): string {
  if (!rawUrl) return '';
  const cleaned = rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl.replace(/^http:\/\//i, 'https://');
  if (cleaned.startsWith('/src/assets/')) return cleaned;
  const check = isAllowedProxyUrl(cleaned);
  if (check.ok) {
    return `/api/proxy/image?url=${encodeURIComponent(cleaned)}`;
  }
  return '';
}

function stripHtmlTags(input: string): string {
  return input
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function parseDurationText(dur: string | number): number {
  if (typeof dur === 'number') return Math.max(0, Math.round(dur));
  const parts = String(dur)
    .split(':')
    .map((p) => Number(p) || 0);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export async function getBiliBuvidCookie(): Promise<string> {
  if (cachedBuvid3 && Date.now() - cachedBuvidAt < 30 * 60 * 1000) {
    return `buvid3=${cachedBuvid3}`;
  }
  try {
    const res = await fetch('https://api.bilibili.com/x/frontend/finger/spi', {
      headers: {
        ...getChinaMainlandHeaders(),
        'User-Agent': UA,
        Referer: 'https://www.bilibili.com/',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: { b_3?: string } };
      if (json.data?.b_3) {
        cachedBuvid3 = json.data.b_3;
        cachedBuvidAt = Date.now();
        return `buvid3=${cachedBuvid3}`;
      }
    }
  } catch {
    // fallback synthetic buvid3 format
  }
  return 'buvid3=00000000-0000-0000-0000-000000000000infoc';
}

function buildBiliHeaders(biliCookie?: string): Record<string, string> {
  return {
    ...getChinaMainlandHeaders(),
    'User-Agent': UA,
    Referer: 'https://www.bilibili.com/',
    Origin: 'https://www.bilibili.com',
    Accept: 'application/json, text/plain, */*',
    ...(biliCookie ? { Cookie: biliCookie } : {}),
  };
}

function buildNetEaseCookieHeader(neteaseCookie?: string): string {
  const cookieMap = new Map<string, string>([
    ['os', 'pc'],
    ['appver', '8.10.90'],
  ]);
  if (neteaseCookie) {
    const trimmed = neteaseCookie.trim();
    const normalized = trimmed.includes('=') ? trimmed : `MUSIC_U=${trimmed}`;
    for (const part of normalized.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (key && val) {
        cookieMap.set(key, val);
      }
    }
  }
  return Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function encryptNetEaseEapi(apiPath: string, payload: Record<string, unknown>): string {
  const text = JSON.stringify(payload);
  const message = `nobody${apiPath}use${text}md5forencrypt`;
  const digest = crypto.createHash('md5').update(message).digest('hex');
  const data = `${apiPath}-36cd479b6b5-${text}-36cd479b6b5-${digest}`;
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from('e82ckenh8dichen8'), null);
  const encrypted = Buffer.concat([cipher.update(data, 'utf8'), cipher.final()])
    .toString('hex')
    .toUpperCase();
  return `params=${encrypted}`;
}

async function resolveNetEaseAuthenticatedUrl(
  songId: string,
  neteaseCookie?: string,
): Promise<{
  fullUrl?: string;
  trialUrl?: string;
  code?: number;
  fee?: number;
}> {
  const numericId = Number(songId);
  if (!Number.isFinite(numericId) || numericId <= 0) return {};

  const cookieHeader = buildNetEaseCookieHeader(neteaseCookie);
  const apiPath = '/api/song/enhance/player/url/v1';
  const eapiHosts = ['https://interface3.music.163.com', 'https://interface.music.163.com'];
  const levels = ['exhigh', 'standard'] as const;

  let trialUrl: string | undefined;
  let lastCode: number | undefined;
  let lastFee: number | undefined;

  for (const level of levels) {
    const body = encryptNetEaseEapi(apiPath, {
      ids: JSON.stringify([numericId]),
      level,
      encodeType: 'mp3',
      header: JSON.stringify({
        os: 'pc',
        appver: '8.10.90',
        channel: 'netease',
      }),
    });

    for (const host of eapiHosts) {
      try {
        const res = await fetch(`${host}/eapi/song/enhance/player/url/v1`, {
          method: 'POST',
          headers: {
            ...getChinaMainlandHeaders(),
            'User-Agent': UA,
            Referer: 'https://music.163.com/',
            'Content-Type': 'application/x-www-form-urlencoded',
            Cookie: cookieHeader,
          },
          body,
          signal: AbortSignal.timeout(7000),
        });
        if (!res.ok) {
          void res.body?.cancel().catch(() => {});
          continue;
        }
        const json = (await res.json()) as {
          code?: number;
          data?: Array<{
            id?: number;
            url?: string | null;
            code?: number;
            fee?: number;
            freeTrialInfo?: { start?: number; end?: number } | null;
          }>;
        };
        const item = json.data?.[0];
        if (!item) continue;
        lastCode = item.code;
        lastFee = item.fee;

        if (item.url && isAllowedProxyUrl(item.url).ok) {
          const isTrial = Boolean(
            item.freeTrialInfo &&
              typeof item.freeTrialInfo.end === 'number' &&
              item.freeTrialInfo.end > 0,
          );
          if (!isTrial) {
            return { fullUrl: item.url, code: item.code, fee: item.fee };
          }
          if (!trialUrl) trialUrl = item.url;
        }
      } catch {
        // try next host / level
      }
    }
  }

  // Secondary authenticated endpoint: /api/song/enhance/player/url
  try {
    const res = await fetch('https://music.163.com/api/song/enhance/player/url', {
      method: 'POST',
      headers: {
        ...getChinaMainlandHeaders(),
        'User-Agent': UA,
        Referer: 'https://music.163.com/',
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookieHeader,
      },
      body: `ids=${encodeURIComponent(JSON.stringify([numericId]))}&br=320000`,
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: Array<{
          url?: string | null;
          code?: number;
          fee?: number;
          freeTrialInfo?: { start?: number; end?: number } | null;
        }>;
      };
      const item = json.data?.[0];
      if (item?.url && isAllowedProxyUrl(item.url).ok) {
        const isTrial = Boolean(
          item.freeTrialInfo &&
            typeof item.freeTrialInfo.end === 'number' &&
            item.freeTrialInfo.end > 0,
        );
        if (!isTrial) {
          return { fullUrl: item.url, code: item.code, fee: item.fee };
        }
        if (!trialUrl) trialUrl = item.url;
      }
    } else {
      void res.body?.cancel().catch(() => {});
    }
  } catch {
    // fall through
  }

  return { trialUrl, code: lastCode, fee: lastFee };
}

export async function searchNetEase(keyword: string, limit = 10, _neteaseCookie?: string): Promise<SearchResultItem[]> {
  const query = keyword.trim();
  if (!query) return [];

  const endpoints = [
    `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(query)}&type=1&limit=${limit}&offset=0`,
    `https://music.163.com/api/search/get/web?s=${encodeURIComponent(query)}&type=1&limit=${limit}&offset=0`,
  ];

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
          Referer: 'https://music.163.com/',
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: buildNetEaseCookieHeader(),
        },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        result?: {
          songs?: Array<{
            id: number;
            name: string;
            dt?: number;
            duration?: number;
            fee?: number;
            ar?: Array<{ name: string }>;
            artists?: Array<{ name: string }>;
            al?: { name?: string; picUrl?: string };
            album?: { name?: string; picUrl?: string };
          }>;
        };
      };
      const songs = data.result?.songs;
      if (!Array.isArray(songs) || songs.length === 0) continue;

      return songs.slice(0, limit).map((s) => {
        const artists = (s.ar || s.artists || []).map((a) => a.name).join(' / ') || '未知歌手';
        const albumObj = s.al || s.album;
        const durationSec = Math.round((s.dt || s.duration || 0) / 1000);
        const isVip = s.fee === 1 || s.fee === 4;
        return {
          sourceId: String(s.id),
          source: 'netease' as MediaSource,
          mediaKind: 'audio' as const,
          title: s.name || '未知歌曲',
          artist: artists,
          album: albumObj?.name,
          coverUrl: normalizeCoverUrl(albumObj?.picUrl),
          durationSec,
          isVip,
        };
      });
    } catch {
      // try next endpoint
    }
  }
  return [];
}

export async function getNetEaseSongById(songId: string, neteaseCookie?: string): Promise<SearchResultItem | null> {
  const cleanId = songId.replace(/\D/g, '');
  if (!cleanId) return null;
  const cookieHeader = buildNetEaseCookieHeader(neteaseCookie);
  try {
    const res = await fetch(
      `https://music.163.com/api/song/detail/?id=${cleanId}&ids=[${cleanId}]`,
      {
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
          Referer: 'https://music.163.com/',
          Cookie: cookieHeader,
        },
        signal: AbortSignal.timeout(7000),
      },
    );
    if (res.ok) {
      const data = (await res.json()) as {
        songs?: Array<{
          id: number;
          name: string;
          duration?: number;
          fee?: number;
          artists?: Array<{ name: string }>;
          album?: { name?: string; picUrl?: string };
        }>;
      };
      const s = data.songs?.[0];
      if (s?.name) {
        return {
          sourceId: String(s.id),
          source: 'netease',
          mediaKind: 'audio',
          title: s.name,
          artist: (s.artists || []).map((a) => a.name).join(' / ') || '未知歌手',
          album: s.album?.name,
          coverUrl: normalizeCoverUrl(s.album?.picUrl),
          durationSec: Math.round((s.duration || 0) / 1000),
          isVip: s.fee === 1 || s.fee === 4,
        };
      }
    } else {
      void res.body?.cancel().catch(() => {});
    }
  } catch {
    // try v3 detail fallback
  }

  try {
    const res = await fetch('https://music.163.com/api/v3/song/detail', {
      method: 'POST',
      headers: {
        ...getChinaMainlandHeaders(),
        'User-Agent': UA,
        Referer: 'https://music.163.com/',
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookieHeader,
      },
      body: `c=${encodeURIComponent(JSON.stringify([{ id: Number(cleanId) }]))}`,
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return null;
    }
    const data = (await res.json()) as {
      songs?: Array<{
        id: number;
        name: string;
        dt?: number;
        fee?: number;
        ar?: Array<{ name: string }>;
        al?: { name?: string; picUrl?: string };
      }>;
    };
    const s = data.songs?.[0];
    if (!s?.name) return null;
    return {
      sourceId: String(s.id),
      source: 'netease',
      mediaKind: 'audio',
      title: s.name,
      artist: (s.ar || []).map((a) => a.name).join(' / ') || '未知歌手',
      album: s.al?.name,
      coverUrl: normalizeCoverUrl(s.al?.picUrl),
      durationSec: Math.round((s.dt || 0) / 1000),
      isVip: s.fee === 1 || s.fee === 4,
    };
  } catch {
    return null;
  }
}

export async function searchBilibiliVideo(
  keyword: string,
  limit = 10,
  biliCookie?: string,
): Promise<SearchResultItem[]> {
  const query = keyword.trim();
  if (!query) return [];
  const baseCookie = await buildBiliSessionCookie(biliCookie);

  try {
    const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(query)}&page=1&page_size=${limit}`;
    const res = await fetch(url, {
      headers: buildBiliHeaders(baseCookie),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      code?: number;
      data?: {
        result?: Array<{
          bvid?: string;
          aid?: number;
          title?: string;
          author?: string;
          pic?: string;
          duration?: string;
          play?: number;
        }>;
      };
    };
    if (data.code !== 0 || !Array.isArray(data.data?.result)) return [];
    return data.data.result
      .filter((item) => Boolean(item.bvid))
      .slice(0, limit)
      .map((item) => ({
        sourceId: item.bvid!,
        bvid: item.bvid!,
        source: 'bilibili_video' as MediaSource,
        mediaKind: 'video' as const,
        title: stripHtmlTags(item.title || item.bvid || 'B站视频'),
        artist: item.author || 'B站UP主',
        coverUrl: normalizeCoverUrl(item.pic),
        durationSec: parseDurationText(item.duration || '0:00'),
        playCount: item.play,
        embedUrl: `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(item.bvid!)}&autoplay=1&high_quality=1&danmaku=0`,
      }));
  } catch {
    return [];
  }
}

export async function getBilibiliVideoInfo(
  idOrBvid: string,
  biliCookie?: string,
): Promise<SearchResultItem | null> {
  const bvMatch = idOrBvid.match(/(BV[0-9A-Za-z]{10})/i);
  const avMatch = idOrBvid.match(/av(\d+)/i);
  if (!bvMatch && !avMatch) return null;

  const queryParam = bvMatch ? `bvid=${bvMatch[1]}` : `aid=${avMatch![1]}`;
  const baseCookie = await buildBiliSessionCookie(biliCookie);

  try {
    const res = await fetch(`https://api.bilibili.com/x/web-interface/view?${queryParam}`, {
      headers: buildBiliHeaders(baseCookie),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      code?: number;
      data?: {
        bvid?: string;
        cid?: number;
        title?: string;
        pic?: string;
        duration?: number;
        owner?: { name?: string };
        stat?: { view?: number };
      };
    };
    if (json.code !== 0 || !json.data?.bvid) return null;
    const bvid = json.data.bvid;
    const d = json.data;
    return {
      sourceId: bvid,
      bvid,
      cid: d.cid,
      source: 'bilibili_video',
      mediaKind: 'video',
      title: d.title || bvid,
      artist: d.owner?.name || 'B站UP主',
      coverUrl: normalizeCoverUrl(d.pic),
      durationSec: d.duration || 0,
      playCount: d.stat?.view,
      embedUrl: `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bvid)}&cid=${d.cid || ''}&autoplay=1&high_quality=1&danmaku=0`,
    };
  } catch {
    return null;
  }
}

export async function getBilibiliAudioInfo(
  auIdRaw: string,
  biliCookie?: string,
): Promise<SearchResultItem | null> {
  const sid = auIdRaw.replace(/^au/i, '').replace(/\D/g, '');
  if (!sid) return null;
  const baseCookie = await buildBiliSessionCookie(biliCookie);
  try {
    const res = await fetch(
      `https://www.bilibili.com/audio/music-service-c/web/song/info?sid=${sid}`,
      {
        headers: buildBiliHeaders(baseCookie),
        signal: AbortSignal.timeout(7000),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      code?: number;
      data?: {
        id?: number;
        title?: string;
        author?: string;
        uname?: string;
        cover?: string;
        duration?: number;
      };
    };
    if (json.code !== 0 || !json.data) return null;
    const d = json.data;
    return {
      sourceId: `au${sid}`,
      source: 'bilibili_audio',
      mediaKind: 'audio',
      title: d.title || `au${sid}`,
      artist: d.author || d.uname || 'B站音乐人',
      coverUrl: normalizeCoverUrl(d.cover),
      durationSec: d.duration || 0,
    };
  } catch {
    return null;
  }
}

function extractQqUinFromCookie(cookie?: string): string {
  if (!cookie) return '0';
  const m = cookie.match(/(?:^|;\s*)(?:uin|p_uin|o_cookie|ptui_loginuin|wxuin)=o?(\d+)/i);
  return m?.[1] || '0';
}

function extractQqAuthKeyFromCookie(cookie?: string): string {
  if (!cookie) return '';
  const m = cookie.match(/(?:^|;\s*)(?:qqmusic_key|qm_keyst|psrf_qqaccess_token)=([^;\s]+)/i);
  return m?.[1]?.trim() || '';
}

function parseKugouCookieFields(cookie?: string): {
  mid: string;
  dfid: string;
  userid: string;
  token: string;
  cookieHeader: string;
} {
  const defaultMid = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d';
  const map = new Map<string, string>();
  if (cookie) {
    for (const part of cookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && v) map.set(k, v);
    }
  }
  const mid = map.get('kg_mid') || map.get('mid') || defaultMid;
  const dfid = map.get('kg_dfid') || map.get('dfid') || '-';
  const userid = map.get('KugooID') || map.get('userid') || '0';
  const token = map.get('token') || map.get('t') || '';

  if (!map.has('kg_mid')) map.set('kg_mid', mid);
  if (!map.has('kg_dfid') && dfid !== '-') map.set('kg_dfid', dfid);

  const cookieHeader = Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  return { mid, dfid, userid, token, cookieHeader };
}

async function buildBiliSessionCookie(biliCookie?: string): Promise<string> {
  if (!biliCookie || !biliCookie.trim()) {
    return getBiliBuvidCookie();
  }
  const trimmed = biliCookie.trim();
  const normalized = trimmed.includes('SESSDATA=') ? trimmed : `SESSDATA=${trimmed}`;
  if (/buvid3=/i.test(normalized)) {
    return normalized;
  }
  const buvid = await getBiliBuvidCookie();
  return `${normalized}; ${buvid}`;
}

function buildQqAlbumCover(albumMid?: string): string {
  const clean = (albumMid || '').trim();
  if (!clean) return '';
  return normalizeCoverUrl(`https://y.gtimg.cn/music/photo_new/T002R300x300M000${clean}.jpg`);
}

export async function getQQMusicSongByMid(
  songmidOrId: string,
  qqCookie?: string,
): Promise<SearchResultItem | null> {
  const cleanRef = songmidOrId.trim();
  if (!/^[a-zA-Z0-9]+$/.test(cleanRef)) return null;
  const isNumericId = /^\d+$/.test(cleanRef);
  const uin = extractQqUinFromCookie(qqCookie);
  const authst = extractQqAuthKeyFromCookie(qqCookie);
  try {
    const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      headers: {
        ...getChinaMainlandHeaders(),
        'User-Agent': UA,
        Referer: 'https://y.qq.com/',
        Origin: 'https://y.qq.com',
        'Content-Type': 'application/json',
        ...(qqCookie ? { Cookie: qqCookie } : {}),
      },
      body: JSON.stringify({
        comm: {
          ct: 24,
          cv: 4747474,
          format: 'json',
          uin,
          ...(authst ? { authst } : {}),
        },
        songinfo: {
          method: 'get_song_detail_yqq',
          module: 'music.pf_song_detail_svr',
          param: isNumericId ? { song_id: Number(cleanRef) } : { song_mid: cleanRef },
        },
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        songinfo?: {
          data?: {
            track_info?: {
              mid?: string;
              name?: string;
              interval?: number;
              pay?: { pay_play?: number };
              singer?: Array<{ name?: string }>;
              album?: { mid?: string; name?: string };
            };
          };
        };
      };
      const info = json.songinfo?.data?.track_info;
      if (info?.mid && info.name) {
        return {
          sourceId: info.mid,
          extraId: info.album?.mid || undefined,
          source: 'qqmusic',
          mediaKind: 'audio',
          title: info.name,
          artist: (info.singer || []).map((s) => s.name).filter(Boolean).join(' / ') || 'QQ音乐歌手',
          album: info.album?.name || '',
          coverUrl: buildQqAlbumCover(info.album?.mid),
          durationSec: Math.max(0, Math.round(info.interval || 0)),
          isVip: info.pay?.pay_play === 1,
        };
      }
    } else {
      void res.body?.cancel().catch(() => {});
    }
  } catch {
    // fall through to fcg_play_single_song.fcg
  }

  // Fallback for numeric songid or legacy songmid pages
  try {
    const param = isNumericId
      ? `songid=${encodeURIComponent(cleanRef)}`
      : `songmid=${encodeURIComponent(cleanRef)}`;
    const res = await fetch(
      `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?${param}&tpl=yqq_song_detail&format=json`,
      {
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
          Referer: 'https://y.qq.com/',
          ...(qqCookie ? { Cookie: qqCookie } : {}),
        },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return null;
    }
    const json = (await res.json()) as {
      data?: Array<{
        mid?: string;
        name?: string;
        interval?: number;
        pay?: { pay_play?: number };
        singer?: Array<{ name?: string }>;
        album?: { mid?: string; name?: string };
      }>;
    };
    const info = json.data?.[0];
    if (!info?.mid || !info.name) return null;
    return {
      sourceId: info.mid,
      extraId: info.album?.mid || undefined,
      source: 'qqmusic',
      mediaKind: 'audio',
      title: info.name,
      artist: (info.singer || []).map((s) => s.name).filter(Boolean).join(' / ') || 'QQ音乐歌手',
      album: info.album?.name || '',
      coverUrl: buildQqAlbumCover(info.album?.mid),
      durationSec: Math.max(0, Math.round(info.interval || 0)),
      isVip: info.pay?.pay_play === 1,
    };
  } catch {
    return null;
  }
}

export async function searchQQMusic(
  keyword: string,
  limit = 10,
  _qqCookie?: string,
): Promise<SearchResultItem[]> {
  const query = keyword.trim();
  if (!query) return [];

  // 1. Primary: QQ Music Desktop SearchCgiServer (anonymous public search — never sends user cookies)
  try {
    const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      headers: {
        ...getChinaMainlandHeaders(),
        'User-Agent': UA,
        Referer: 'https://y.qq.com/',
        Origin: 'https://y.qq.com',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        comm: {
          ct: 24,
          cv: 4747474,
          format: 'json',
          inCharset: 'utf-8',
          outCharset: 'utf-8',
          notice: 0,
          platform: 'yqq.json',
          needNewCode: 1,
          uin: '0',
        },
        req: {
          method: 'DoSearchForQQMusicDesktop',
          module: 'music.search.SearchCgiServer',
          param: {
            remoteplace: 'txt.yqq.song',
            query,
            search_type: 0,
            num_per_page: limit,
            page_num: 1,
            grp: 1,
          },
        },
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        req?: {
          data?: {
            body?: {
              song?: {
                list?: Array<{
                  mid?: string;
                  name?: string;
                  interval?: number;
                  pay?: { pay_play?: number };
                  singer?: Array<{ name?: string }>;
                  album?: { mid?: string; name?: string };
                }>;
              };
            };
          };
        };
      };
      const list = json.req?.data?.body?.song?.list || [];
      if (list.length > 0) {
        return list
          .filter((s) => Boolean(s.mid && s.name))
          .slice(0, limit)
          .map((s) => ({
            sourceId: String(s.mid),
            extraId: s.album?.mid || undefined,
            source: 'qqmusic' as const,
            mediaKind: 'audio' as const,
            title: String(s.name),
            artist: (s.singer || []).map((a) => a.name).filter(Boolean).join(' / ') || 'QQ音乐歌手',
            album: s.album?.name || '',
            coverUrl: buildQqAlbumCover(s.album?.mid),
            durationSec: Math.max(0, Math.round(s.interval || 0)),
            isVip: s.pay?.pay_play === 1,
          }));
      }
    } else {
      void res.body?.cancel().catch(() => {});
    }
  } catch {
    // fall through to smartbox_new.fcg
  }

  // 2. Fallback: QQ Music smartbox_new.fcg + detail enrichment (anonymous public search)
  try {
    const res = await fetch(
      `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?is_xml=0&format=json&key=${encodeURIComponent(query)}`,
      {
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
          Referer: 'https://y.qq.com/',
        },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return [];
    }
    const json = (await res.json()) as {
      data?: {
        song?: {
          itemlist?: Array<{ mid?: string; name?: string; singer?: string }>;
        };
      };
    };
    const items = (json.data?.song?.itemlist || []).filter((i) => Boolean(i.mid && i.name)).slice(0, Math.min(limit, 6));
    if (items.length === 0) return [];

    const enriched = await Promise.all(
      items.map(async (item) => {
        const detail = await getQQMusicSongByMid(String(item.mid));
        if (detail) return detail;
        return {
          sourceId: String(item.mid),
          source: 'qqmusic' as const,
          mediaKind: 'audio' as const,
          title: String(item.name),
          artist: item.singer || 'QQ音乐歌手',
          coverUrl: '',
          durationSec: 0,
        };
      }),
    );
    return enriched;
  } catch {
    return [];
  }
}

export async function searchKugouMusic(
  keyword: string,
  limit = 10,
  _kugouCookie?: string,
): Promise<SearchResultItem[]> {
  const query = keyword.trim();
  if (!query) return [];

  // 1. Primary: Kugou public search API (strictly cookie-less — never transmit credentials over HTTP)
  try {
    const res = await fetch(
      `http://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(query)}&page=1&pagesize=${limit}&showtype=1`,
      {
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
          Referer: 'https://www.kugou.com/',
        },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        data?: {
          info?: Array<{
            hash?: string;
            songname?: string;
            singername?: string;
            album_name?: string;
            album_id?: string;
            duration?: number;
            privilege?: number;
          }>;
        };
      };
      const info = json.data?.info || [];
      if (info.length > 0) {
        return info
          .filter((s) => Boolean(s.hash && s.songname))
          .slice(0, limit)
          .map((s) => ({
            sourceId: String(s.hash),
            extraId: s.album_id ? String(s.album_id) : undefined,
            source: 'kugou' as const,
            mediaKind: 'audio' as const,
            title: stripHtmlTags(String(s.songname)),
            artist: stripHtmlTags(String(s.singername || '酷狗歌手')),
            album: s.album_name || '',
            coverUrl: '',
            durationSec: Math.max(0, Math.round(s.duration || 0)),
            isVip: Number(s.privilege || 0) >= 8,
          }));
      }
    } else {
      void res.body?.cancel().catch(() => {});
    }
  } catch {
    // fall through to songsearch.kugou.com
  }

  // 2. Fallback: Kugou Web song_search_v2 over HTTPS (cookie-less)
  try {
    const res = await fetch(
      `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(query)}&page=1&pagesize=${limit}&platform=WebFilter&format=json`,
      {
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
          Referer: 'https://www.kugou.com/',
        },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return [];
    }
    const json = (await res.json()) as {
      data?: {
        lists?: Array<{
          FileHash?: string;
          SongName?: string;
          SingerName?: string;
          AlbumName?: string;
          AlbumID?: string;
          Duration?: number;
          Privilege?: number;
        }>;
      };
    };
    const lists = json.data?.lists || [];
    return lists
      .filter((s) => Boolean(s.FileHash && s.SongName))
      .slice(0, limit)
      .map((s) => ({
        sourceId: String(s.FileHash),
        extraId: s.AlbumID ? String(s.AlbumID) : undefined,
        source: 'kugou' as const,
        mediaKind: 'audio' as const,
        title: stripHtmlTags(String(s.SongName)),
        artist: stripHtmlTags(String(s.SingerName || '酷狗歌手')),
        album: s.AlbumName || '',
        coverUrl: '',
        durationSec: Math.max(0, Math.round(s.Duration || 0)),
        isVip: Number(s.Privilege || 0) >= 8,
      }));
  } catch {
    return [];
  }
}

async function getKugouSongByHash(
  rawHash: string,
  kugouCookie?: string,
): Promise<SearchResultItem | null> {
  const hash = rawHash.trim();
  if (!/^[a-fA-F0-9]{32}$/.test(hash)) return null;
  const kg = parseKugouCookieFields(kugouCookie);
  try {
    const res = await fetch(
      `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(hash)}`,
      {
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
          Referer: 'https://www.kugou.com/',
          Cookie: kg.cookieHeader,
        },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return null;
    }
    const json = (await res.json()) as {
      hash?: string;
      songName?: string;
      singerName?: string;
      album_img?: string;
      imgUrl?: string;
      albumid?: string | number;
      timeLength?: number;
      privilege?: number;
    };
    if (!json.songName) return null;
    const rawCover = (json.album_img || json.imgUrl || '').replace('{size}', '400');
    return {
      sourceId: String(json.hash || hash),
      extraId: json.albumid ? String(json.albumid) : undefined,
      source: 'kugou',
      mediaKind: 'audio',
      title: stripHtmlTags(String(json.songName)),
      artist: stripHtmlTags(String(json.singerName || '酷狗歌手')),
      coverUrl: normalizeCoverUrl(rawCover),
      durationSec: Math.max(0, Math.round(json.timeLength || 0)),
      isVip: Number(json.privilege || 0) >= 8,
    };
  } catch {
    return null;
  }
}

async function getKugouSongByShareChain(
  rawChain: string,
  kugouCookie?: string,
): Promise<SearchResultItem | null> {
  const chain = rawChain.trim();
  if (!/^[a-zA-Z0-9_-]{4,40}$/.test(chain)) return null;

  let currentUrl = `https://m.kugou.com/share/song.html?chain=${encodeURIComponent(chain)}`;
  for (let hop = 0; hop < 3; hop++) {
    const check = isAllowedPlaylistUrl(currentUrl);
    if (!check.ok || !check.url || !check.url.hostname.toLowerCase().endsWith('kugou.com')) {
      return null;
    }
    try {
      const res = await fetch(check.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
          Referer: 'https://www.kugou.com/',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        void res.body?.cancel().catch(() => {});
        if (!loc) return null;
        const nextUrl = new URL(loc, check.url).toString();
        const hashInLoc = nextUrl.match(/[?&]hash=([a-fA-F0-9]{32})/i);
        if (hashInLoc) {
          return getKugouSongByHash(hashInLoc[1], kugouCookie);
        }
        currentUrl = nextUrl;
        continue;
      }
      if (!res.ok) {
        void res.body?.cancel().catch(() => {});
        return null;
      }
      const html = (await res.text()).slice(0, 131072);
      const hashMatch =
        html.match(/"hash"\s*:\s*"([a-fA-F0-9]{32})"/i) ||
        html.match(/[?&]hash=([a-fA-F0-9]{32})/i);
      if (hashMatch) {
        return getKugouSongByHash(hashMatch[1], kugouCookie);
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

const DEFAULT_ENABLED_SOURCES: ConfigurableMediaSource[] = [
  'netease',
  'qqmusic',
  'kugou',
  'bilibili_video',
  'bilibili_audio',
  'folia',
];

export async function parseDirectInputOrSearch(
  rawInput: string,
  preferredSource: SearchSourceFilter,
  cookies: ProviderAuthContext,
  enabledSources?: ConfigurableMediaSource[],
): Promise<SearchResultItem[]> {
  const input = rawInput.trim();
  if (!input) return [];

  const activeSet = new Set<ConfigurableMediaSource>(
    enabledSources && enabledSources.length > 0 ? enabledSources : DEFAULT_ENABLED_SOURCES,
  );

  // 0. Expand allowlisted mainland short links & mobile share codes (SSRF-safe, no cookies sent)
  let effectiveInput = input;
  const qqShortCodeMatch = input.match(/^(?:base\/fcgi-bin\/)?u\?__=([a-zA-Z0-9_-]{6,24})$/i);
  if (qqShortCodeMatch) {
    effectiveInput = `https://c6.y.qq.com/base/fcgi-bin/u?__=${encodeURIComponent(qqShortCodeMatch[1])}`;
  }

  if (/https?:\/\//i.test(effectiveInput)) {
    const candidateUrl = extractCandidatePlaylistUrl(effectiveInput);
    const check = isAllowedPlaylistUrl(candidateUrl);
    if (check.ok && check.url && SHORTLINK_RESOLVE_HOSTS.has(check.url.hostname.toLowerCase())) {
      const expanded = await resolveShortPlaylistUrl(candidateUrl);
      if (expanded && isAllowedPlaylistUrl(expanded).ok) {
        effectiveInput = expanded;
      }
    }
  }

  // 1. Direct BV / AV video link or ID
  if (
    activeSet.has('bilibili_video') &&
    (/BV[0-9A-Za-z]{10}/i.test(effectiveInput) || /\bav\d+\b/i.test(effectiveInput))
  ) {
    const info = await getBilibiliVideoInfo(effectiveInput, cookies.bilibili);
    if (info) return [info];
  }

  // 2. Direct Bilibili Audio ID (au12345)
  if (activeSet.has('bilibili_audio') && /\bau\d+\b/i.test(effectiveInput)) {
    const match = effectiveInput.match(/\bau(\d+)\b/i);
    if (match) {
      const info = await getBilibiliAudioInfo(match[1], cookies.bilibili);
      if (info) return [info];
    }
  }

  // 3. NetEase song link or explicit ID shorthand (music.163.com/...song?id=, id=12345, ncm:12345)
  const neMatch =
    effectiveInput.match(/music\.163\.com\/.*(?:song\?[^#\s]*\bid=|song\/)(\d+)/i) ||
    input.match(/^(?:id=|ncm:)(\d{4,15})$/i);
  if (neMatch && activeSet.has('netease')) {
    const info = await getNetEaseSongById(neMatch[1], cookies.netease);
    if (info) return [info];
  }

  // 4. QQ Music songDetail / songmid / numeric songid link
  const qqMatch =
    effectiveInput.match(/y\.qq\.com\/.*(?:songDetail\/|songmid=|mid=)([a-zA-Z0-9]+)/i) ||
    effectiveInput.match(/y\.qq\.com\/.*[?&]songid=(\d+)/i);
  if (qqMatch && activeSet.has('qqmusic')) {
    const info = await getQQMusicSongByMid(qqMatch[1], cookies.qqmusic);
    if (info) return [info];
  }

  // 5. Kugou song share chain or direct hash link
  if (activeSet.has('kugou')) {
    const kgHashMatch = effectiveInput.match(/kugou\.com\/[^\s]*[?&#]hash=([a-fA-F0-9]{32})/i);
    if (kgHashMatch) {
      const info = await getKugouSongByHash(kgHashMatch[1], cookies.kugou);
      if (info) return [info];
    }
    const kgChainMatch =
      effectiveInput.match(/kugou\.com\/[^\s]*[?&]chain=([a-zA-Z0-9_-]{4,40})/i) ||
      input.match(/^chain=([a-zA-Z0-9_-]{4,40})$/i);
    if (kgChainMatch) {
      const info = await getKugouSongByShareChain(kgChainMatch[1], cookies.kugou);
      if (info) return [info];
    }
  }

  // 6. Direct audio/video URL
  if (/^https?:\/\/.+\.(mp3|m4a|ogg|wav|mp4|webm)(\?.*)?$/i.test(input)) {
    const isVideo = /\.(mp4|webm)(\?.*)?$/i.test(input);
    const filename = decodeURIComponent(input.split('/').pop()?.split('?')[0] || '外部直链音源');
    return [
      {
        sourceId: input,
        source: 'direct',
        mediaKind: isVideo ? 'video' : 'audio',
        title: filename.replace(/\.\w+$/, ''),
        artist: '自定义外部直链',
        coverUrl: '',
        durationSec: 0,
        directUrl: input,
      },
    ];
  }

  // 6. Targeted single-platform search
  if (preferredSource === 'netease') {
    return activeSet.has('netease') ? searchNetEase(input, 10, cookies.netease) : [];
  }
  if (preferredSource === 'qqmusic') {
    return activeSet.has('qqmusic') ? searchQQMusic(input, 10, cookies.qqmusic) : [];
  }
  if (preferredSource === 'kugou') {
    return activeSet.has('kugou') ? searchKugouMusic(input, 10, cookies.kugou) : [];
  }
  if (preferredSource === 'bilibili_video' || preferredSource === 'bilibili_audio') {
    return activeSet.has(preferredSource)
      ? searchBilibiliVideo(input, 10, cookies.bilibili)
      : [];
  }
  if (preferredSource === 'folia') {
    if (!activeSet.has('folia') || !cookies.folia?.enabled) return [];
    return searchFoliaStage(input, cookies.folia.baseUrl, cookies.folia.token, 10);
  }

  // 7. Auto multi-platform aggregate search (only queries enabled sources)
  const [neResults, qqResults, kgResults, biliResults, foliaResults] = await Promise.all([
    activeSet.has('netease') ? searchNetEase(input, 4, cookies.netease) : Promise.resolve([]),
    activeSet.has('qqmusic') ? searchQQMusic(input, 4, cookies.qqmusic) : Promise.resolve([]),
    activeSet.has('kugou') ? searchKugouMusic(input, 4, cookies.kugou) : Promise.resolve([]),
    activeSet.has('bilibili_video') || activeSet.has('bilibili_audio')
      ? searchBilibiliVideo(input, 4, cookies.bilibili)
      : Promise.resolve([]),
    activeSet.has('folia') && cookies.folia?.enabled
      ? searchFoliaStage(input, cookies.folia.baseUrl, cookies.folia.token, 3)
      : Promise.resolve([]),
  ]);

  const buckets = [neResults, qqResults, kgResults, biliResults, foliaResults];
  const interleaved: SearchResultItem[] = [];
  const maxLen = Math.max(...buckets.map((b) => b.length), 0);
  for (let i = 0; i < maxLen; i++) {
    for (const bucket of buckets) {
      if (bucket[i]) interleaved.push(bucket[i]);
    }
  }
  return interleaved;
}

// ==========================================
// Playlist URL Import (Idle Playlist)
// ==========================================

export interface ImportedPlaylistResult {
  platform: 'netease' | 'qqmusic' | 'kugou' | 'bilibili_video' | 'bilibili_audio';
  platformLabel: string;
  playlistId: string;
  playlistName: string;
  totalCount: number;
  tracks: SearchResultItem[];
}

const ALLOWED_PLAYLIST_HOST_SUFFIXES = [
  '.163.com',
  '163.com',
  '.163cn.tv',
  '163cn.tv',
  '.qq.com',
  'qq.com',
  '.bilibili.com',
  'bilibili.com',
  '.b23.tv',
  'b23.tv',
  '.bili2233.cn',
  'bili2233.cn',
  '.kugou.com',
  'kugou.com',
];

const SHORTLINK_RESOLVE_HOSTS = new Set([
  '163cn.tv',
  'b23.tv',
  'bili2233.cn',
  'c.y.qq.com',
  'c6.y.qq.com',
  't1.kugou.com',
  't2.kugou.com',
  't3.kugou.com',
  't4.kugou.com',
]);

function isAllowedPlaylistUrl(rawUrl: string): { ok: boolean; url?: URL } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false };
    }
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return { ok: false };
    }
    const host = parsed.hostname.toLowerCase();
    const allowed = ALLOWED_PLAYLIST_HOST_SUFFIXES.some((suffix) =>
      suffix.startsWith('.') ? host.endsWith(suffix) || host === suffix.slice(1) : host === suffix,
    );
    return allowed ? { ok: true, url: parsed } : { ok: false };
  } catch {
    return { ok: false };
  }
}

function extractCandidatePlaylistUrl(rawInput: string): string {
  const trimmed = rawInput.trim();
  const match = trimmed.match(/https?:\/\/[^\s<>'"\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/i);
  if (match) {
    return match[0].replace(/[),.;!?]+$/, '');
  }
  return trimmed;
}

async function resolveShortPlaylistUrl(rawUrl: string): Promise<string> {
  const initialCheck = isAllowedPlaylistUrl(rawUrl);
  if (!initialCheck.ok || !initialCheck.url) {
    return rawUrl;
  }
  const initialHost = initialCheck.url.hostname.toLowerCase();
  if (!SHORTLINK_RESOLVE_HOSTS.has(initialHost)) {
    return initialCheck.url.toString();
  }

  let current = initialCheck.url.toString();
  for (let hop = 0; hop < 3; hop++) {
    const check = isAllowedPlaylistUrl(current);
    if (!check.ok || !check.url) break;
    try {
      const res = await fetch(check.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
        },
        signal: AbortSignal.timeout(6000),
      });
      void res.body?.cancel().catch(() => {});
      const loc = res.headers.get('location');
      if (loc && res.status >= 300 && res.status < 400) {
        const nextUrl = new URL(loc, check.url).toString();
        const nextCheck = isAllowedPlaylistUrl(nextUrl);
        if (!nextCheck.ok || !nextCheck.url) {
          break;
        }
        current = nextCheck.url.toString();
        continue;
      }
      break;
    } catch {
      break;
    }
  }
  return current;
}

async function fetchNetEasePlaylist(
  playlistId: string,
  limit: number,
  neteaseCookie?: string,
): Promise<ImportedPlaylistResult> {
  const cookieHeader = buildNetEaseCookieHeader(neteaseCookie);
  const res = await fetch(
    `https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(playlistId)}&n=${Math.min(limit, 100)}`,
    {
      headers: {
        ...getChinaMainlandHeaders(),
        'User-Agent': UA,
        Referer: 'https://music.163.com/',
        Cookie: cookieHeader,
      },
      signal: AbortSignal.timeout(9000),
    },
  );
  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    throw new Error(`网易云歌单接口返回异常 (${res.status})`);
  }
  const json = (await res.json()) as {
    code?: number;
    message?: string;
    playlist?: {
      name?: string;
      trackCount?: number;
      trackIds?: Array<{ id?: number }>;
      tracks?: Array<{
        id?: number;
        name?: string;
        dt?: number;
        fee?: number;
        ar?: Array<{ name?: string }>;
        al?: { name?: string; picUrl?: string };
      }>;
    };
  };

  if (json.code && json.code !== 200) {
    throw new Error(json.message || '网易云歌单无法访问，若为私密歌单请先登录网易云账号');
  }

  const pl = json.playlist;
  if (!pl) {
    throw new Error('未找到对应的网易云歌单，请检查链接是否正确');
  }

  const mapSong = (s: {
    id?: number;
    name?: string;
    dt?: number;
    fee?: number;
    ar?: Array<{ name?: string }>;
    al?: { name?: string; picUrl?: string };
  }): SearchResultItem | null => {
    if (!s.id || !s.name) return null;
    return {
      sourceId: String(s.id),
      source: 'netease',
      mediaKind: 'audio',
      title: s.name,
      artist: (s.ar || []).map((a) => a.name).filter(Boolean).join(' / ') || '未知歌手',
      album: s.al?.name || '',
      coverUrl: normalizeCoverUrl(s.al?.picUrl),
      durationSec: Math.round((s.dt || 0) / 1000),
      isVip: s.fee === 1,
    };
  };

  const trackIds = (pl.trackIds || [])
    .map((t) => Number(t.id))
    .filter((id) => Number.isFinite(id) && id > 0);
  const directTracks = (pl.tracks || []).map(mapSong).filter((x): x is SearchResultItem => Boolean(x));

  let tracks: SearchResultItem[] = directTracks.slice(0, limit);
  const targetCount = Math.min(limit, trackIds.length || directTracks.length);

  // If unauthenticated detail truncated tracks, batch-fetch missing IDs via /api/v3/song/detail
  if (tracks.length < targetCount && trackIds.length > tracks.length) {
    const existingMap = new Map(tracks.map((t) => [t.sourceId, t]));
    const wantedIds = trackIds.slice(0, targetCount);
    const missingIds = wantedIds.filter((id) => !existingMap.has(String(id)));

    for (let i = 0; i < missingIds.length; i += 50) {
      const chunk = missingIds.slice(i, i + 50);
      try {
        const detailRes = await fetch('https://music.163.com/api/v3/song/detail', {
          method: 'POST',
          headers: {
            ...getChinaMainlandHeaders(),
            'User-Agent': UA,
            Referer: 'https://music.163.com/',
            'Content-Type': 'application/x-www-form-urlencoded',
            Cookie: cookieHeader,
          },
          body: `c=${encodeURIComponent(JSON.stringify(chunk.map((id) => ({ id }))))}`,
          signal: AbortSignal.timeout(9000),
        });
        if (!detailRes.ok) {
          void detailRes.body?.cancel().catch(() => {});
          continue;
        }
        const detailJson = (await detailRes.json()) as {
          songs?: Array<{
            id?: number;
            name?: string;
            dt?: number;
            fee?: number;
            ar?: Array<{ name?: string }>;
            al?: { name?: string; picUrl?: string };
          }>;
        };
        for (const song of detailJson.songs || []) {
          const mapped = mapSong(song);
          if (mapped) existingMap.set(mapped.sourceId, mapped);
        }
      } catch {
        // Keep partial results if one batch times out
      }
    }

    tracks = wantedIds
      .map((id) => existingMap.get(String(id)))
      .filter((x): x is SearchResultItem => Boolean(x));
  }

  return {
    platform: 'netease',
    platformLabel: '网易云歌单',
    playlistId,
    playlistName: pl.name || `网易云歌单 #${playlistId}`,
    totalCount: pl.trackCount || trackIds.length || tracks.length,
    tracks,
  };
}

async function fetchQQMusicPlaylist(
  disstid: string,
  limit: number,
  qqCookie?: string,
): Promise<ImportedPlaylistResult> {
  // 1. Primary: QQ Music fcg_ucc_getcdinfo_byids_cp
  try {
    const res = await fetch(
      `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=${encodeURIComponent(disstid)}&format=json&inCharset=utf8&outCharset=utf-8`,
      {
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
          Referer: 'https://y.qq.com/',
          Origin: 'https://y.qq.com',
          ...(qqCookie ? { Cookie: qqCookie } : {}),
        },
        signal: AbortSignal.timeout(9000),
      },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        code?: number;
        cdlist?: Array<{
          dissname?: string;
          total_song_num?: number;
          songlist?: Array<{
            songmid?: string;
            songname?: string;
            albummid?: string;
            albumname?: string;
            interval?: number;
            pay?: { payplay?: number };
            singer?: Array<{ name?: string }>;
          }>;
        }>;
      };
      const cd = json.cdlist?.[0];
      const list = cd?.songlist || [];
      if (list.length > 0) {
        const tracks: SearchResultItem[] = list
          .filter((s) => Boolean(s.songmid && s.songname))
          .slice(0, limit)
          .map((s) => ({
            sourceId: String(s.songmid),
            extraId: s.albummid || undefined,
            source: 'qqmusic',
            mediaKind: 'audio',
            title: stripHtmlTags(String(s.songname)),
            artist: (s.singer || []).map((a) => a.name).filter(Boolean).join(' / ') || 'QQ音乐歌手',
            album: s.albumname || '',
            coverUrl: buildQqAlbumCover(s.albummid),
            durationSec: Math.max(0, Math.round(s.interval || 0)),
            isVip: s.pay?.payplay === 1,
          }));
        return {
          platform: 'qqmusic',
          platformLabel: 'QQ音乐歌单',
          playlistId: disstid,
          playlistName: stripHtmlTags(cd?.dissname || `QQ音乐歌单 #${disstid}`),
          totalCount: cd?.total_song_num || list.length,
          tracks,
        };
      }
    } else {
      void res.body?.cancel().catch(() => {});
    }
  } catch {
    // fall through to musicu.fcg
  }

  // 2. Fallback: u.y.qq.com musicu uniform_get_Dissinfo
  const uin = extractQqUinFromCookie(qqCookie);
  const authst = extractQqAuthKeyFromCookie(qqCookie);
  const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      ...getChinaMainlandHeaders(),
      'User-Agent': UA,
      Referer: 'https://y.qq.com/',
      Origin: 'https://y.qq.com',
      'Content-Type': 'application/json',
      ...(qqCookie ? { Cookie: qqCookie } : {}),
    },
    body: JSON.stringify({
      comm: {
        ct: 24,
        cv: 4747474,
        format: 'json',
        uin,
        ...(authst ? { authst } : {}),
      },
      req: {
        module: 'music.srfDissInfo.aiDissInfo',
        method: 'uniform_get_Dissinfo',
        param: {
          disstid: Number(disstid),
          song_begin: 0,
          song_num: Math.min(limit, 100),
          onlysonglist: 0,
        },
      },
    }),
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    throw new Error(`QQ音乐歌单接口返回异常 (${res.status})`);
  }
  const json = (await res.json()) as {
    req?: {
      code?: number;
      data?: {
        dirinfo?: { title?: string; songnum?: number };
        songlist?: Array<{
          mid?: string;
          name?: string;
          interval?: number;
          pay?: { pay_play?: number };
          singer?: Array<{ name?: string }>;
          album?: { mid?: string; name?: string };
        }>;
      };
    };
  };
  const data = json.req?.data;
  const list = data?.songlist || [];
  if (list.length === 0) {
    throw new Error('未能读取到 QQ音乐歌单曲目，请确认歌单为公开状态或先登录 QQ音乐账号');
  }

  const tracks: SearchResultItem[] = list
    .filter((s) => Boolean(s.mid && s.name))
    .slice(0, limit)
    .map((s) => ({
      sourceId: String(s.mid),
      extraId: s.album?.mid || undefined,
      source: 'qqmusic',
      mediaKind: 'audio',
      title: stripHtmlTags(String(s.name)),
      artist: (s.singer || []).map((a) => a.name).filter(Boolean).join(' / ') || 'QQ音乐歌手',
      album: s.album?.name || '',
      coverUrl: buildQqAlbumCover(s.album?.mid),
      durationSec: Math.max(0, Math.round(s.interval || 0)),
      isVip: s.pay?.pay_play === 1,
    }));

  return {
    platform: 'qqmusic',
    platformLabel: 'QQ音乐歌单',
    playlistId: disstid,
    playlistName: stripHtmlTags(data?.dirinfo?.title || `QQ音乐歌单 #${disstid}`),
    totalCount: data?.dirinfo?.songnum || tracks.length,
    tracks,
  };
}

async function fetchBilibiliFavPlaylist(
  mediaId: string,
  limit: number,
  biliCookie?: string,
): Promise<ImportedPlaylistResult> {
  const cookie = await buildBiliSessionCookie(biliCookie);
  const tracks: SearchResultItem[] = [];
  let playlistName = `B站收藏夹 #${mediaId}`;
  let totalCount = 0;

  const maxPages = Math.min(5, Math.ceil(limit / 20));
  for (let pn = 1; pn <= maxPages && tracks.length < limit; pn++) {
    const res = await fetch(
      `https://api.bilibili.com/x/v3/fav/resource/list?media_id=${encodeURIComponent(mediaId)}&pn=${pn}&ps=20&platform=web`,
      {
        headers: buildBiliHeaders(cookie),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      if (pn === 1) throw new Error(`B站收藏夹接口返回异常 (${res.status})`);
      break;
    }
    const json = (await res.json()) as {
      code?: number;
      message?: string;
      data?: {
        info?: { title?: string; media_count?: number };
        has_more?: boolean;
        medias?: Array<{
          bvid?: string;
          title?: string;
          cover?: string;
          duration?: number;
          attr?: number;
          upper?: { name?: string };
          ugc?: { first_cid?: number };
          cnt_info?: { play?: number };
        }>;
      };
    };
    if (json.code !== 0) {
      if (pn === 1) {
        throw new Error(json.message || 'B站收藏夹无法读取，若为私密收藏夹请先登录B站账号');
      }
      break;
    }
    if (pn === 1) {
      if (json.data?.info?.title) playlistName = json.data.info.title;
      totalCount = json.data?.info?.media_count || 0;
    }
    const medias = json.data?.medias || [];
    for (const m of medias) {
      if (!m.bvid || !m.title || m.attr === 9 || m.title === '已失效视频') continue;
      tracks.push({
        sourceId: m.bvid,
        bvid: m.bvid,
        cid: m.ugc?.first_cid,
        source: 'bilibili_video',
        mediaKind: 'video',
        title: stripHtmlTags(m.title),
        artist: m.upper?.name || 'B站 UP 主',
        coverUrl: normalizeCoverUrl(m.cover),
        durationSec: Math.max(0, Math.round(m.duration || 0)),
        playCount: m.cnt_info?.play,
      });
      if (tracks.length >= limit) break;
    }
    if (!json.data?.has_more || medias.length === 0) break;
  }

  if (tracks.length === 0) {
    throw new Error('该 B站收藏夹暂无可导入的有效视频');
  }

  return {
    platform: 'bilibili_video',
    platformLabel: 'B站收藏夹',
    playlistId: mediaId,
    playlistName,
    totalCount: totalCount || tracks.length,
    tracks,
  };
}

async function fetchBilibiliSeasonPlaylist(
  mid: string,
  seasonId: string,
  limit: number,
  biliCookie?: string,
): Promise<ImportedPlaylistResult> {
  const cookie = await buildBiliSessionCookie(biliCookie);
  const tracks: SearchResultItem[] = [];
  let playlistName = `B站合集 #${seasonId}`;
  let totalCount = 0;

  const maxPages = Math.min(4, Math.ceil(limit / 30));
  for (let pn = 1; pn <= maxPages && tracks.length < limit; pn++) {
    const res = await fetch(
      `https://api.bilibili.com/x/polymer/web-space/seasons_archives_list?mid=${encodeURIComponent(mid)}&season_id=${encodeURIComponent(seasonId)}&sort_reverse=false&page_num=${pn}&page_size=30`,
      {
        headers: buildBiliHeaders(cookie),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      if (pn === 1) throw new Error(`B站合集接口返回异常 (${res.status})`);
      break;
    }
    const json = (await res.json()) as {
      code?: number;
      message?: string;
      data?: {
        meta?: { name?: string; total?: number };
        archives?: Array<{
          bvid?: string;
          title?: string;
          pic?: string;
          duration?: number;
          stat?: { view?: number };
        }>;
      };
    };
    if (json.code !== 0) {
      if (pn === 1) throw new Error(json.message || 'B站视频合集读取失败');
      break;
    }
    if (pn === 1) {
      if (json.data?.meta?.name) playlistName = json.data.meta.name;
      totalCount = json.data?.meta?.total || 0;
    }
    const archives = json.data?.archives || [];
    for (const a of archives) {
      if (!a.bvid || !a.title) continue;
      tracks.push({
        sourceId: a.bvid,
        bvid: a.bvid,
        source: 'bilibili_video',
        mediaKind: 'video',
        title: stripHtmlTags(a.title),
        artist: playlistName,
        coverUrl: normalizeCoverUrl(a.pic),
        durationSec: Math.max(0, Math.round(a.duration || 0)),
        playCount: a.stat?.view,
      });
      if (tracks.length >= limit) break;
    }
    if (archives.length < 30) break;
  }

  if (tracks.length === 0) {
    throw new Error('该 B站合集暂无可导入的视频');
  }

  return {
    platform: 'bilibili_video',
    platformLabel: 'B站视频合集',
    playlistId: seasonId,
    playlistName,
    totalCount: totalCount || tracks.length,
    tracks,
  };
}

async function fetchBilibiliAudioMenu(
  amId: string,
  limit: number,
  biliCookie?: string,
): Promise<ImportedPlaylistResult> {
  const cookie = await buildBiliSessionCookie(biliCookie);
  const res = await fetch(
    `https://www.bilibili.com/audio/music-service-c/web/song/of-menu?sid=${encodeURIComponent(amId)}&pn=1&ps=${Math.min(limit, 100)}`,
    {
      headers: buildBiliHeaders(cookie),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    throw new Error(`B站音频歌单接口返回异常 (${res.status})`);
  }
  const json = (await res.json()) as {
    code?: number;
    msg?: string;
    data?: {
      totalSize?: number;
      data?: Array<{
        id?: number;
        title?: string;
        author?: string;
        uname?: string;
        cover?: string;
        duration?: number;
      }>;
    };
  };
  if (json.code !== 0 || !json.data?.data?.length) {
    throw new Error(json.msg || '未能读取到 B站音频歌单曲目');
  }
  const tracks: SearchResultItem[] = json.data.data
    .filter((item) => Boolean(item.id && item.title))
    .slice(0, limit)
    .map((item) => ({
      sourceId: String(item.id),
      source: 'bilibili_audio',
      mediaKind: 'audio',
      title: stripHtmlTags(String(item.title)),
      artist: item.author || item.uname || 'B站音乐人',
      coverUrl: normalizeCoverUrl(item.cover),
      durationSec: Math.max(0, Math.round(item.duration || 0)),
    }));

  return {
    platform: 'bilibili_audio',
    platformLabel: 'B站音频歌单',
    playlistId: amId,
    playlistName: `B站音频歌单 am${amId}`,
    totalCount: json.data.totalSize || tracks.length,
    tracks,
  };
}

async function fetchKugouPlaylist(
  specialId: string,
  limit: number,
  _kugouCookie?: string,
): Promise<ImportedPlaylistResult> {
  // Public special playlist endpoint uses HTTP — never attach user cookies over plaintext HTTP
  const headers: Record<string, string> = {
    ...getChinaMainlandHeaders(),
    'User-Agent': UA,
    Referer: 'https://www.kugou.com/',
  };

  const [songRes, infoRes] = await Promise.all([
    fetch(
      `http://mobilecdn.kugou.com/api/v3/special/song?specialid=${encodeURIComponent(specialId)}&page=1&pagesize=${Math.min(limit, 100)}&plat=0&version=9108`,
      { headers, signal: AbortSignal.timeout(9000) },
    ),
    fetch(
      `http://mobilecdn.kugou.com/api/v3/special/info?specialid=${encodeURIComponent(specialId)}&plat=0&version=9108`,
      { headers, signal: AbortSignal.timeout(5000) },
    ).catch(() => null),
  ]);

  if (!songRes.ok) {
    void songRes.body?.cancel().catch(() => {});
    throw new Error(`酷狗歌单接口返回异常 (${songRes.status})`);
  }

  let playlistName = `酷狗歌单 #${specialId}`;
  if (infoRes?.ok) {
    try {
      const infoJson = (await infoRes.json()) as { data?: { specialname?: string } };
      if (infoJson.data?.specialname) {
        playlistName = stripHtmlTags(infoJson.data.specialname);
      }
    } catch {
      // ignore optional title fetch error
    }
  } else if (infoRes) {
    void infoRes.body?.cancel().catch(() => {});
  }

  const json = (await songRes.json()) as {
    status?: number;
    data?: {
      total?: number;
      info?: Array<{
        hash?: string;
        filename?: string;
        album_id?: string | number;
        duration?: number;
        privilege?: number;
      }>;
    };
  };

  const list = json.data?.info || [];
  if (list.length === 0) {
    throw new Error('未能读取到酷狗歌单曲目，请检查歌单链接是否有效');
  }

  const tracks: SearchResultItem[] = list
    .filter((s) => Boolean(s.hash && s.filename))
    .slice(0, limit)
    .map((s) => {
      const rawName = stripHtmlTags(String(s.filename));
      const dashIdx = rawName.indexOf(' - ');
      const artist = dashIdx > 0 ? rawName.slice(0, dashIdx).trim() : '酷狗歌手';
      const title = dashIdx > 0 ? rawName.slice(dashIdx + 3).trim() : rawName;
      return {
        sourceId: String(s.hash),
        extraId: s.album_id ? String(s.album_id) : undefined,
        source: 'kugou',
        mediaKind: 'audio',
        title: title || rawName,
        artist: artist || '酷狗歌手',
        coverUrl: '',
        durationSec: Math.max(0, Math.round(s.duration || 0)),
        isVip: Number(s.privilege || 0) >= 8,
      };
    });

  return {
    platform: 'kugou',
    platformLabel: '酷狗歌单',
    playlistId: specialId,
    playlistName,
    totalCount: json.data?.total || tracks.length,
    tracks,
  };
}

export async function importPlaylistFromUrl(
  rawInput: string,
  cookies: ProviderAuthContext,
  rawLimit = 50,
): Promise<ImportedPlaylistResult> {
  const limit = Math.max(1, Math.min(100, Math.round(Number(rawLimit) || 50)));
  const candidate = extractCandidatePlaylistUrl(rawInput);
  if (!candidate) {
    throw new Error('请输入有效的歌单链接');
  }

  // Allow shorthand Bilibili audio menu ID like "am12345" or "ml12345"
  const directAm = candidate.match(/^am(\d+)$/i);
  if (directAm) {
    return fetchBilibiliAudioMenu(directAm[1], limit, cookies.bilibili);
  }
  const directMl = candidate.match(/^ml(\d+)$/i);
  if (directMl) {
    return fetchBilibiliFavPlaylist(directMl[1], limit, cookies.bilibili);
  }

  if (!/^https?:\/\//i.test(candidate)) {
    throw new Error('请粘贴完整的歌单链接（支持网易云、QQ音乐、酷狗歌单与 B站收藏夹/合集）');
  }

  const urlCheck = isAllowedPlaylistUrl(candidate);
  if (!urlCheck.ok) {
    throw new Error(
      '暂不支持该域名链接。目前支持：网易云音乐歌单、QQ音乐歌单、酷狗歌单、B站收藏夹 / 视频合集 / 音频歌单。',
    );
  }

  const resolvedUrl = await resolveShortPlaylistUrl(candidate);
  const parsedCheck = isAllowedPlaylistUrl(resolvedUrl);
  if (!parsedCheck.ok || !parsedCheck.url) {
    throw new Error('短链解析后的目标域名不受支持，请直接复制歌单网页链接重试');
  }

  const full = parsedCheck.url.toString();
  const host = parsedCheck.url.hostname.toLowerCase();

  // 1. NetEase Cloud Music playlist / toplist
  if (host.endsWith('163.com')) {
    const neMatch =
      full.match(/(?:playlist|toplist)[^0-9]*[?&]id=(\d+)/i) ||
      full.match(/\/playlist\/(\d+)/i);
    if (neMatch) {
      return fetchNetEasePlaylist(neMatch[1], limit, cookies.netease);
    }
  }

  // 2. QQ Music playlist
  if (host.endsWith('qq.com')) {
    const qqMatch =
      full.match(/\/playlist\/(\d+)/i) ||
      full.match(/[?&](?:id|disstid|tid)=(\d+)/i);
    if (qqMatch) {
      return fetchQQMusicPlaylist(qqMatch[1], limit, cookies.qqmusic);
    }
  }

  // 3. Bilibili Favorites / Video Season / Audio Menu
  if (host.endsWith('bilibili.com')) {
    const amMatch = full.match(/\/audio\/am(\d+)/i);
    if (amMatch) {
      return fetchBilibiliAudioMenu(amMatch[1], limit, cookies.bilibili);
    }

    const favMatch =
      full.match(/\/(?:medialist\/detail|list)\/ml(\d+)/i) ||
      full.match(/[?&](?:fid|media_id)=(\d+)/i);
    if (favMatch) {
      return fetchBilibiliFavPlaylist(favMatch[1], limit, cookies.bilibili);
    }

    const seasonMatch =
      full.match(/space\.bilibili\.com\/(\d+)\/channel\/collectiondetail[^#]*[?&]sid=(\d+)/i) ||
      full.match(/space\.bilibili\.com\/(\d+)\/lists\/(\d+)/i);
    if (seasonMatch) {
      return fetchBilibiliSeasonPlaylist(seasonMatch[1], seasonMatch[2], limit, cookies.bilibili);
    }
  }

  // 4. Kugou Music special playlist
  if (host.endsWith('kugou.com')) {
    const kgMatch =
      full.match(/\/special\/single\/(\d+)/i) ||
      full.match(/\/plist\/list\/(\d+)/i) ||
      full.match(/[?&]specialid=(\d+)/i);
    if (kgMatch) {
      return fetchKugouPlaylist(kgMatch[1], limit, cookies.kugou);
    }
  }

  throw new Error(
    '未能从该链接识别出歌单 ID。请确认链接是网易云歌单、QQ音乐歌单、酷狗歌单或 B站收藏夹/合集页面链接。',
  );
}

export interface ResolvedPlayback {
  streamUrl?: string;
  mediaKind: 'audio' | 'video';
  embedUrl?: string;
  warning?: string;
  fallbackBvid?: string;
  fallbackTitle?: string;
}

async function probePlayableStream(
  rawUrl: string,
  referer?: string,
  cookie?: string,
): Promise<{ ok: boolean; finalUrl: string }> {
  let initialUrl: URL;
  try {
    initialUrl = new URL(rawUrl);
  } catch {
    return { ok: false, finalUrl: rawUrl };
  }
  if (
    (initialUrl.protocol !== 'https:' && initialUrl.protocol !== 'http:') ||
    isPrivateOrLoopbackHost(initialUrl.hostname)
  ) {
    return { ok: false, finalUrl: rawUrl };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  let currentUrl = initialUrl;

  try {
    for (let hop = 0; hop < 4; hop++) {
      const useChinaHeaders = isAllowedProxyUrl(currentUrl.toString()).ok;
      // Security: NEVER transmit user cookies over plaintext HTTP or across origins on redirect
      const allowCookie =
        Boolean(cookie) &&
        currentUrl.protocol === 'https:' &&
        currentUrl.origin === initialUrl.origin;

      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          ...(useChinaHeaders ? getChinaMainlandHeaders() : {}),
          'User-Agent': UA,
          Range: 'bytes=0-1024',
          ...(referer ? { Referer: referer } : {}),
          ...(allowCookie ? { Cookie: cookie } : {}),
        },
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        void res.body?.cancel().catch(() => {});
        if (!loc) return { ok: false, finalUrl: currentUrl.toString() };
        let nextUrl: URL;
        try {
          nextUrl = new URL(loc, currentUrl);
        } catch {
          return { ok: false, finalUrl: currentUrl.toString() };
        }
        if (
          (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') ||
          isPrivateOrLoopbackHost(nextUrl.hostname)
        ) {
          return { ok: false, finalUrl: currentUrl.toString() };
        }
        currentUrl = nextUrl;
        continue;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const finalUrl = currentUrl.toString();
      void res.body?.cancel().catch(() => {});
      const isMediaContent =
        contentType.includes('audio') ||
        contentType.includes('video') ||
        contentType.includes('octet-stream') ||
        contentType.includes('mpegurl') ||
        contentType === '';
      const ok = res.ok && isMediaContent && !finalUrl.includes('/404');
      return { ok, finalUrl };
    }
    return { ok: false, finalUrl: currentUrl.toString() };
  } catch {
    return { ok: false, finalUrl: currentUrl.toString() };
  } finally {
    clearTimeout(timer);
  }
}

function buildBilibiliFallbackQueries(titleRaw: string, artistRaw: string): string[] {
  const title = titleRaw.trim();
  const artist = artistRaw.trim();
  const ignoredArtists = new Set([
    '',
    '未知歌手',
    '群星',
    'various artists',
    '自定义外部直链',
    'b站up主',
    'folia 曲库',
  ]);
  const hasRealArtist = !ignoredArtists.has(artist.toLowerCase());
  const primaryArtist = hasRealArtist
    ? artist.split(/\s*[/／、,&，]\s*/)[0]?.trim() || ''
    : '';
  const strippedTitle = title
    .replace(/\s*[（(【\[][^）)\]】]*(?:ver\.?|version|live|remix|cover|伴奏|纯音乐|原唱|翻唱|dj)[^）)\]】]*[）)\]】]/gi, '')
    .replace(/\s*[-—–]\s*.*(?:ver\.?|version|piano|live|remix|cover|伴奏).*$/i, '')
    .trim();

  const candidates = [
    hasRealArtist ? `${title} ${artist}` : title,
    primaryArtist && primaryArtist !== artist ? `${title} ${primaryArtist}` : '',
    title,
    strippedTitle && strippedTitle !== title && primaryArtist ? `${strippedTitle} ${primaryArtist}` : '',
    strippedTitle && strippedTitle !== title ? strippedTitle : '',
  ].filter(Boolean);

  return [...new Set(candidates)];
}

export async function resolveBilibiliFallbackForTrack(
  track: Pick<MediaTrack, 'title' | 'artist' | 'bvid' | 'isVipFallback'>,
  preferVideoMode: boolean,
  biliCookie: string | undefined,
  reasonPrefix: string,
): Promise<ResolvedPlayback | null> {
  // If this track already matched a Bilibili BV earlier (e.g. toggling audio/video mode), reuse it directly
  if (track.isVipFallback && track.bvid) {
    const biliResolved = await resolveBilibiliVideoStream(
      track.bvid,
      undefined,
      preferVideoMode,
      biliCookie,
    );
    return {
      ...biliResolved,
      fallbackBvid: track.bvid,
      warning: biliResolved.warning
        ? `${reasonPrefix}，已自动匹配B站版本（${track.bvid}）；${biliResolved.warning}`
        : `${reasonPrefix}，已自动切换至B站匹配音源（${track.bvid}）`,
    };
  }

  const queries = buildBilibiliFallbackQueries(track.title, track.artist);
  let biliMatches: SearchResultItem[] = [];

  for (const q of queries) {
    const found = await searchBilibiliVideo(q, 4, biliCookie);
    if (found.length > 0) {
      biliMatches = found;
      break;
    }
  }

  if (biliMatches.length === 0) return null;

  let embedOnlyCandidate: { best: SearchResultItem; resolved: ResolvedPlayback } | null = null;

  for (const candidate of biliMatches.slice(0, 3)) {
    if (!candidate.bvid) continue;
    const biliResolved = await resolveBilibiliVideoStream(
      candidate.bvid,
      candidate.cid,
      preferVideoMode,
      biliCookie,
    );
    if (biliResolved.streamUrl) {
      return {
        ...biliResolved,
        fallbackBvid: candidate.bvid,
        fallbackTitle: candidate.title,
        warning: biliResolved.warning
          ? `${reasonPrefix}，已自动匹配B站版本（${candidate.bvid}）；${biliResolved.warning}`
          : `${reasonPrefix}，已自动切换至B站匹配音源（${candidate.bvid}）`,
      };
    }
    if (!embedOnlyCandidate) {
      embedOnlyCandidate = { best: candidate, resolved: biliResolved };
    }
  }

  if (embedOnlyCandidate) {
    const { best, resolved: biliResolved } = embedOnlyCandidate;
    return {
      ...biliResolved,
      fallbackBvid: best.bvid,
      fallbackTitle: best.title,
      warning: biliResolved.warning
        ? `${reasonPrefix}，已自动匹配B站版本（${best.bvid}）；${biliResolved.warning}`
        : `${reasonPrefix}，已自动切换至B站匹配音源（${best.bvid}）`,
    };
  }

  return null;
}

export async function resolveTrackPlayback(
  track: MediaTrack,
  preferVideoMode: boolean,
  autoVipFallback: boolean,
  cookies: ProviderAuthContext,
): Promise<ResolvedPlayback> {
  // Helper for automatic Bilibili fallback on VIP/copyright/unavailable tracks
  const tryBilibiliFallback = async (reasonPrefix: string): Promise<ResolvedPlayback | null> => {
    if (!autoVipFallback) return null;
    return resolveBilibiliFallbackForTrack(track, preferVideoMode, cookies.bilibili, reasonPrefix);
  };

  // Direct track
  if (track.source === 'direct' && track.directUrl) {
    const probe = await probePlayableStream(track.directUrl);
    if (probe.ok) {
      return {
        streamUrl: track.directUrl,
        mediaKind: track.mediaKind,
      };
    }
    const fallback = await tryBilibiliFallback('外部直链暂不可用');
    if (fallback) return fallback;
    return {
      streamUrl: track.directUrl,
      mediaKind: track.mediaKind,
      warning: '外部直链检测不可达，若无法播放可开启自动 B站替补匹配或切歌。',
    };
  }

  // Folia Stage track (chthollyphile/folia-major local Stage API)
  if (track.source === 'folia') {
    if (cookies.folia?.enabled) {
      const pushed = await triggerFoliaStagePlay(track, cookies.folia.baseUrl, cookies.folia.token);
      if (pushed.ok) {
        return {
          mediaKind: 'audio',
          warning: `${pushed.message}（音频由本地 Folia 舞台端直接输出）`,
        };
      }
    }
    const fallback = await tryBilibiliFallback('Folia 舞台端暂未响应');
    if (fallback) return fallback;
    return {
      mediaKind: 'audio',
      warning: '未连接到本地 Folia Stage（127.0.0.1:32107），请确认 Folia 舞台模式已开启。',
    };
  }

  // QQ Music (u.y.qq.com vkey.GetVkeyServer with comm.authst + VIP quality filename negotiation)
  if (track.source === 'qqmusic') {
    const songmid = track.sourceId.trim();
    const uin = extractQqUinFromCookie(cookies.qqmusic);
    const authst = extractQqAuthKeyFromCookie(cookies.qqmusic);
    const hasQqAuth = Boolean(cookies.qqmusic && (authst || uin !== '0'));
    const guid = '2796982635';

    // When authenticated with QQ Music VIP cookie, request 320k MP3 (M800) -> 128k MP3 (M500) -> M4A (C400) -> auto
    const filenameCandidates: Array<string[] | undefined> = hasQqAuth
      ? [[`M800${songmid}.mp3`], [`M500${songmid}.mp3`], [`C400${songmid}.m4a`], undefined]
      : [[`C400${songmid}.m4a`], undefined];

    for (const filename of filenameCandidates) {
      try {
        const vkeyRes = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
          method: 'POST',
          headers: {
            ...getChinaMainlandHeaders(),
            'User-Agent': UA,
            Referer: 'https://y.qq.com/',
            Origin: 'https://y.qq.com',
            'Content-Type': 'application/json',
            ...(cookies.qqmusic ? { Cookie: cookies.qqmusic } : {}),
          },
          body: JSON.stringify({
            comm: {
              uin,
              format: 'json',
              ct: 24,
              cv: 4747474,
              platform: 'yqq.json',
              ...(authst ? { authst } : {}),
            },
            req_0: {
              module: 'vkey.GetVkeyServer',
              method: 'CgiGetVkey',
              param: {
                guid,
                songmid: [songmid],
                songtype: [0],
                uin,
                loginflag: 1,
                platform: '20',
                ...(filename ? { filename } : {}),
              },
            },
          }),
          signal: AbortSignal.timeout(7000),
        });
        if (!vkeyRes.ok) {
          void vkeyRes.body?.cancel().catch(() => {});
          continue;
        }
        const vj = (await vkeyRes.json()) as {
          req_0?: {
            data?: {
              sip?: string[];
              midurlinfo?: Array<{ purl?: string; filename?: string }>;
            };
          };
        };
        const info = vj.req_0?.data?.midurlinfo?.[0];
        const purl = info?.purl || '';
        const sip =
          vj.req_0?.data?.sip?.find((s) => s.startsWith('https://')) ||
          vj.req_0?.data?.sip?.[0] ||
          'https://isure.stream.qqmusic.qq.com/';
        // Skip 30s VIP preview filenames (RS02 / O600 preview) when searching for full track
        const isPreview = /^RS02/i.test(info?.filename || '') || /\/RS02/i.test(purl);
        if (purl && !isPreview) {
          const fullUrl = `${sip.replace(/\/$/, '')}/${purl.replace(/^\//, '')}`;
          if (isAllowedProxyUrl(fullUrl).ok) {
            const probe = await probePlayableStream(fullUrl, 'https://y.qq.com/', cookies.qqmusic);
            if (probe.ok && isAllowedProxyUrl(probe.finalUrl).ok) {
              return {
                streamUrl: `/api/proxy/media?url=${encodeURIComponent(probe.finalUrl)}`,
                mediaKind: 'audio',
              };
            }
          }
        }
      } catch {
        // try next quality candidate
      }
    }

    const fallback = await tryBilibiliFallback(
      hasQqAuth ? 'QQ音乐账号未能获取到完整直链（可能需绿钻/数字专辑或地区受限）' : 'QQ音乐音源需绿钻VIP或版权受限',
    );
    if (fallback) return fallback;

    return {
      mediaKind: 'audio',
      warning: hasQqAuth
        ? '已使用你的 QQ 音乐凭证请求音源，但该曲目仍受数字专辑单独付费、绿钻状态过期或当前网络地区限制，建议开启自动 B站替补匹配。'
        : '该 QQ 音乐曲目需要 VIP 凭证或受版权限制，可绑定 QQ 音乐 Cookie 或开启自动 B站替补匹配。',
    };
  }

  // Kugou Music (passes user's real kg_mid / kg_dfid / userid / token and filters out 60s VIP previews)
  if (track.source === 'kugou') {
    const hash = track.sourceId.trim();
    const albumId = track.extraId || '';
    const kg = parseKugouCookieFields(cookies.kugou);
    const hasKugouAuth = Boolean(cookies.kugou && (kg.token || kg.userid !== '0'));

    const candidateUrls = [
      `https://wwwapi.kugou.com/yy/index.php?r=play/getdata&hash=${encodeURIComponent(hash)}${albumId ? `&album_id=${encodeURIComponent(albumId)}` : ''}&dfid=${encodeURIComponent(kg.dfid)}&mid=${encodeURIComponent(kg.mid)}&platid=4`,
      `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(hash)}`,
    ];

    for (const endpoint of candidateUrls) {
      try {
        const res = await fetch(endpoint, {
          headers: {
            ...getChinaMainlandHeaders(),
            'User-Agent': UA,
            Referer: 'https://www.kugou.com/',
            Cookie: kg.cookieHeader,
          },
          signal: AbortSignal.timeout(7000),
        });
        if (!res.ok) {
          void res.body?.cancel().catch(() => {});
          continue;
        }
        const json = (await res.json()) as {
          url?: string;
          backup_url?: string[];
          privilege?: number;
          data?: {
            play_url?: string;
            play_backup_url?: string;
            is_free_part?: number;
          };
        };
        // Reject 60s VIP trial preview clips so VIP fallback or next endpoint can run
        if (json.data?.is_free_part === 1) {
          continue;
        }
        const rawPlayUrl =
          json.data?.play_url || json.data?.play_backup_url || json.url || json.backup_url?.[0] || '';
        if (rawPlayUrl && isAllowedProxyUrl(rawPlayUrl).ok) {
          const probe = await probePlayableStream(rawPlayUrl, 'https://www.kugou.com/', kg.cookieHeader);
          if (probe.ok && isAllowedProxyUrl(probe.finalUrl).ok) {
            return {
              streamUrl: `/api/proxy/media?url=${encodeURIComponent(probe.finalUrl)}`,
              mediaKind: 'audio',
            };
          }
        }
      } catch {
        // try next endpoint
      }
    }

    const fallback = await tryBilibiliFallback(
      hasKugouAuth ? '酷狗账号未能获取到完整直链（可能为试听片段或地区受限）' : '酷狗音乐音源需VIP或地区受限',
    );
    if (fallback) return fallback;

    return {
      mediaKind: 'audio',
      warning: hasKugouAuth
        ? '已使用你的酷狗凭证请求音源，但该曲目仍仅返回试听片段或受版权/地区限制，建议更新酷狗 Cookie 或开启自动 B站替补匹配。'
        : '该酷狗音乐曲目需 VIP 凭证或受地区限制，可绑定酷狗 Cookie 或开启自动 B站替补匹配。',
    };
  }

  // Bilibili Audio (au..., unlocks quality=3 lossless/320k when logged in with Bilibili VIP)
  if (track.source === 'bilibili_audio') {
    const sid = track.sourceId.replace(/^au/i, '').replace(/\D/g, '');
    const baseCookie = await buildBiliSessionCookie(cookies.bilibili);
    const qualities = cookies.bilibili ? [3, 2] : [2];
    for (const quality of qualities) {
      try {
        const res = await fetch(
          `https://www.bilibili.com/audio/music-service-c/web/url?sid=${sid}&privilege=2&quality=${quality}`,
          {
            headers: buildBiliHeaders(baseCookie),
            signal: AbortSignal.timeout(7000),
          },
        );
        if (res.ok) {
          const json = (await res.json()) as {
            code?: number;
            data?: { cdns?: string[] };
          };
          const cdnUrl = json.data?.cdns?.[0];
          if (cdnUrl && isAllowedProxyUrl(cdnUrl).ok) {
            const probe = await probePlayableStream(cdnUrl, 'https://www.bilibili.com/', baseCookie);
            if (probe.ok && isAllowedProxyUrl(probe.finalUrl).ok) {
              return {
                streamUrl: `/api/proxy/media?url=${encodeURIComponent(probe.finalUrl)}`,
                mediaKind: 'audio',
              };
            }
          }
        } else {
          void res.body?.cancel().catch(() => {});
        }
      } catch {
        // try next quality
      }
    }

    const fallback = await tryBilibiliFallback('B站音频直链暂不可用');
    if (fallback) return fallback;

    return {
      mediaKind: 'audio',
      warning: cookies.bilibili
        ? '已使用你的B站账号请求音频直链，但该曲目暂不可用或受地区限制。'
        : 'B站音频直链解析受限，请尝试扫码登录B站账号或开启自动 B站替补匹配。',
    };
  }

  // Bilibili Video (BV...)
  if (track.source === 'bilibili_video') {
    return resolveBilibiliVideoStream(track.bvid || track.sourceId, track.cid, preferVideoMode, cookies.bilibili);
  }

  // NetEase Cloud Music (authenticated EAPI/API first so VIP MUSIC_U cookies unlock VIP tracks)
  if (track.source === 'netease') {
    const cleanId = track.sourceId.replace(/\D/g, '');
    const hasNetEaseAuth = Boolean(cookies.netease && cookies.netease.trim());
    const neCookieHeader = buildNetEaseCookieHeader(cookies.netease);

    // 1. Authenticated NetEase EAPI / API player URL resolution (supports VIP MUSIC_U)
    const eapiResult = await resolveNetEaseAuthenticatedUrl(cleanId, cookies.netease);
    if (eapiResult.fullUrl && isAllowedProxyUrl(eapiResult.fullUrl).ok) {
      const probe = await probePlayableStream(eapiResult.fullUrl, 'https://music.163.com/', neCookieHeader);
      if (probe.ok && isAllowedProxyUrl(probe.finalUrl).ok) {
        return {
          streamUrl: `/api/proxy/media?url=${encodeURIComponent(probe.finalUrl)}`,
          mediaKind: 'audio',
        };
      }
    }

    // 2. Fallback to public outer/url probe (works for non-VIP tracks if EAPI had a transient failure)
    const outerUrl = `https://music.163.com/song/media/outer/url?id=${cleanId}.mp3`;
    const outerProbe = await probePlayableStream(outerUrl, 'https://music.163.com/', neCookieHeader);
    if (outerProbe.ok && isAllowedProxyUrl(outerProbe.finalUrl).ok) {
      return {
        streamUrl: `/api/proxy/media?url=${encodeURIComponent(outerProbe.finalUrl)}`,
        mediaKind: 'audio',
      };
    }

    // 3. Auto Bilibili fallback when enabled
    const fallbackReason = hasNetEaseAuth
      ? '网易云接口未返回完整版权直链（可能受版权下架、单独付费专辑或当前网络地区限制）'
      : '网易云音源为VIP受限曲目';
    const fallback = await tryBilibiliFallback(fallbackReason);
    if (fallback) return fallback;

    return {
      mediaKind: 'audio',
      warning: hasNetEaseAuth
        ? '已使用你的网易云账号请求音源，但该曲目仍受版权下架、单独付费数字专辑或当前网络地区限制（海外服务器 IP 可能被网易云地区拦截），建议开启自动 B站替补匹配。'
        : '该网易云歌曲需要VIP权限或存在地区限制，可开启自动B站替补匹配或绑定网易云账号。',
    };
  }

  return {
    mediaKind: 'audio',
    warning: '未能解析该曲目的有效音频流。',
  };
}

async function resolveBilibiliVideoStream(
  bvid: string,
  knownCid: number | undefined,
  preferVideoMode: boolean,
  biliCookie?: string,
): Promise<ResolvedPlayback> {
  const baseCookie = await buildBiliSessionCookie(biliCookie);
  const isLoggedIn = Boolean(biliCookie && biliCookie.trim());
  let cid = knownCid;

  if (!cid) {
    const info = await getBilibiliVideoInfo(bvid, baseCookie);
    cid = info?.cid;
  }

  const embedUrl = `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bvid)}${cid ? `&cid=${cid}` : ''}&autoplay=1&high_quality=1&danmaku=0`;

  if (!cid) {
    return {
      mediaKind: 'video',
      embedUrl,
      warning: '未获取到分P信息，已启用B站官方嵌入式播放器。',
    };
  }

  // Do NOT pass platform=html5 for DASH/authenticated requests, because platform=html5 ignores SESSDATA VIP
  // and forces low-bitrate public MP4 fallback.
  const queryUrls = preferVideoMode
    ? isLoggedIn
      ? [
          `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=80&fnval=1&fourk=1&high_quality=1`,
          `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=64&fnval=1&platform=html5&high_quality=1`,
        ]
      : [
          `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=64&fnval=1&platform=html5&high_quality=1`,
        ]
    : [
        `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=${isLoggedIn ? 112 : 64}&fnval=4048&fourk=1`,
        `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=64&fnval=1&platform=html5&high_quality=1`,
      ];

  for (const playUrl of queryUrls) {
    try {
      const playRes = await fetch(playUrl, {
        headers: buildBiliHeaders(baseCookie),
        signal: AbortSignal.timeout(7000),
      });

      if (!playRes.ok) {
        void playRes.body?.cancel().catch(() => {});
        continue;
      }
      const json = (await playRes.json()) as {
        code?: number;
        data?: {
          durl?: Array<{ url?: string; backup_url?: string[] }>;
          dash?: {
            flac?: {
              audio?: { baseUrl?: string; base_url?: string; bandwidth?: number } | null;
            } | null;
            audio?: Array<{ baseUrl?: string; base_url?: string; bandwidth?: number }>;
          };
        };
      };

      if (json.code === 0 && json.data) {
        if (!preferVideoMode) {
          // Prefer Hi-Res FLAC audio when logged-in VIP unlocks it, then highest-bandwidth DASH audio
          const flacUrl = json.data.dash?.flac?.audio?.baseUrl || json.data.dash?.flac?.audio?.base_url;
          if (flacUrl && isAllowedProxyUrl(flacUrl).ok) {
            return {
              streamUrl: `/api/proxy/media?url=${encodeURIComponent(flacUrl)}`,
              mediaKind: 'audio',
              embedUrl,
            };
          }
          if (json.data.dash?.audio?.length) {
            const sortedAudio = [...json.data.dash.audio].sort(
              (a, b) => (b.bandwidth || 0) - (a.bandwidth || 0),
            );
            const audioUrl = sortedAudio[0]?.baseUrl || sortedAudio[0]?.base_url;
            if (audioUrl && isAllowedProxyUrl(audioUrl).ok) {
              return {
                streamUrl: `/api/proxy/media?url=${encodeURIComponent(audioUrl)}`,
                mediaKind: 'audio',
                embedUrl,
              };
            }
          }
        }

        const mp4Url = json.data.durl?.[0]?.url || json.data.durl?.[0]?.backup_url?.[0];
        if (mp4Url && isAllowedProxyUrl(mp4Url).ok) {
          return {
            streamUrl: `/api/proxy/media?url=${encodeURIComponent(mp4Url)}`,
            mediaKind: preferVideoMode ? 'video' : 'audio',
            embedUrl,
          };
        }
      }
    } catch {
      // try next playurl variant
    }
  }

  return {
    mediaKind: 'video',
    embedUrl,
    warning: '已切换为B站原生内嵌播放器（支持完整音视频播放）。',
  };
}

// ==========================================
// Bilibili Real QR Code Login Flow
// ==========================================

export async function generateBiliQrLogin(): Promise<{
  qrcodeKey: string;
  url: string;
  qrDataUrl: string;
}> {
  const res = await fetch('https://passport.bilibili.com/x/passport-login/web/qrcode/generate', {
    headers: {
      ...getChinaMainlandHeaders(),
      'User-Agent': UA,
      Referer: 'https://www.bilibili.com/',
    },
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) {
    throw new Error('无法连接B站扫码登录接口，请稍后重试');
  }
  const json = (await res.json()) as {
    code?: number;
    data?: { url?: string; qrcode_key?: string };
  };
  if (json.code !== 0 || !json.data?.url || !json.data?.qrcode_key) {
    throw new Error('B站二维码生成失败');
  }
  const qrDataUrl = await QRCode.toDataURL(json.data.url, {
    width: 240,
    margin: 2,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  return {
    qrcodeKey: json.data.qrcode_key,
    url: json.data.url,
    qrDataUrl,
  };
}

export async function pollBiliQrLogin(qrcodeKey: string): Promise<{
  status: 'waiting' | 'scanned' | 'expired' | 'confirmed';
  message: string;
  cookieString?: string;
  profile?: AccountProfile;
}> {
  const res = await fetch(
    `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(qrcodeKey)}`,
    {
      headers: {
        ...getChinaMainlandHeaders(),
        'User-Agent': UA,
        Referer: 'https://www.bilibili.com/',
      },
      signal: AbortSignal.timeout(7000),
    },
  );
  if (!res.ok) {
    throw new Error('B站登录状态轮询失败');
  }
  const json = (await res.json()) as {
    code?: number;
    data?: { code?: number; message?: string; url?: string };
  };
  const pollCode = json.data?.code;
  if (pollCode === 86101) {
    return { status: 'waiting', message: '等待使用哔哩哔哩 App 扫码' };
  }
  if (pollCode === 86090) {
    return { status: 'scanned', message: '已扫码，请在手机上点击确认登录' };
  }
  if (pollCode === 86038) {
    return { status: 'expired', message: '二维码已失效，请重新生成' };
  }
  if (pollCode === 0) {
    const cookieMap = new Map<string, string>();
    // Extract from Set-Cookie headers (latest non-empty value wins)
    const rawSetCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : (res.headers.get('set-cookie') || '').split(/,(?=\s*[A-Za-z0-9_-]+=)/);

    for (const c of rawSetCookies) {
      const pair = c.split(';')[0]?.trim();
      if (!pair) continue;
      const eqIdx = pair.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = pair.slice(0, eqIdx).trim();
      const val = pair.slice(eqIdx + 1).trim();
      if (key && val) {
        cookieMap.set(key, val);
      }
    }

    // Also parse query parameters from data.url if present
    if (json.data?.url) {
      try {
        const u = new URL(json.data.url);
        for (const key of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5']) {
          const val = u.searchParams.get(key)?.trim();
          if (val && !cookieMap.has(key)) {
            cookieMap.set(key, val);
          }
        }
      } catch {
        // ignore url parse errors
      }
    }

    const cookieString = Array.from(cookieMap.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    const profile = await verifyBilibiliCookie(cookieString);
    return {
      status: 'confirmed',
      message: 'B站账号登录成功',
      cookieString,
      profile,
    };
  }

  return { status: 'waiting', message: json.data?.message || '等待确认中...' };
}

export async function verifyBilibiliCookie(rawCookie: string): Promise<AccountProfile> {
  const cleaned = rawCookie.trim();
  const cookieHeader = cleaned.includes('SESSDATA=') ? cleaned : `SESSDATA=${cleaned}`;
  const res = await fetch('https://api.bilibili.com/x/web-interface/nav', {
    headers: buildBiliHeaders(cookieHeader),
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) {
    throw new Error('验证B站凭证失败');
  }
  const json = (await res.json()) as {
    code?: number;
    data?: {
      isLogin?: boolean;
      mid?: number;
      uname?: string;
      face?: string;
      vipLabel?: { text?: string };
      vipStatus?: number;
    };
  };
  if (json.code !== 0 || !json.data?.isLogin) {
    throw new Error('B站 Cookie 无效或已过期，请检查 SESSDATA');
  }
  return {
    loggedIn: true,
    uid: String(json.data.mid || ''),
    nickname: json.data.uname || 'B站用户',
    avatarUrl: normalizeCoverUrl(json.data.face),
    vipLabel: json.data.vipLabel?.text || (json.data.vipStatus ? '大会员' : '正式会员'),
    updatedAt: Date.now(),
  };
}

export async function generateNetEaseQrLogin(): Promise<{
  unikey: string;
  url: string;
  qrDataUrl: string;
}> {
  const res = await fetch('https://music.163.com/api/login/qrcode/unikey?type=1', {
    method: 'POST',
    headers: {
      ...getChinaMainlandHeaders(),
      'User-Agent': UA,
      Referer: 'https://music.163.com/',
      Cookie: 'os=pc; appver=2.9.7',
    },
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) {
    throw new Error('无法连接网易云音乐扫码登录接口，请稍后重试');
  }
  const json = (await res.json()) as {
    code?: number;
    unikey?: string;
  };
  if (json.code !== 200 || !json.unikey) {
    throw new Error('网易云音乐二维码生成失败');
  }
  const url = `https://music.163.com/login?codekey=${encodeURIComponent(json.unikey)}`;
  const qrDataUrl = await QRCode.toDataURL(url, {
    width: 240,
    margin: 2,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  return {
    unikey: json.unikey,
    url,
    qrDataUrl,
  };
}

export async function pollNetEaseQrLogin(unikey: string): Promise<{
  status: 'waiting' | 'scanned' | 'expired' | 'confirmed';
  message: string;
  cookieString?: string;
  profile?: AccountProfile;
}> {
  const res = await fetch(
    `https://music.163.com/api/login/qrcode/client/login?type=1&key=${encodeURIComponent(unikey)}`,
    {
      method: 'POST',
      headers: {
        ...getChinaMainlandHeaders(),
        'User-Agent': UA,
        Referer: 'https://music.163.com/',
        Cookie: 'os=pc; appver=2.9.7',
      },
      signal: AbortSignal.timeout(7000),
    },
  );
  if (!res.ok) {
    throw new Error('网易云音乐登录状态轮询失败');
  }
  const json = (await res.json()) as {
    code?: number;
    message?: string;
    nickname?: string;
    avatarUrl?: string;
  };

  if (json.code === 801) {
    return { status: 'waiting', message: '等待使用网易云音乐 App 扫码' };
  }
  if (json.code === 802) {
    const who = json.nickname ? `（${json.nickname}）` : '';
    return { status: 'scanned', message: `已扫码${who}，请在手机上点击确认登录` };
  }
  if (json.code === 800) {
    return { status: 'expired', message: '二维码已失效，请重新生成' };
  }
  if (json.code === 803) {
    const cookieMap = new Map<string, string>();
    const rawSetCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : (res.headers.get('set-cookie') || '').split(/,(?=\s*[A-Za-z0-9_-]+=)/);

    for (const c of rawSetCookies) {
      const pair = c.split(';')[0]?.trim();
      if (!pair) continue;
      const eqIdx = pair.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = pair.slice(0, eqIdx).trim();
      const val = pair.slice(eqIdx + 1).trim();
      if (key && val) {
        cookieMap.set(key, val);
      }
    }

    const cookieString = Array.from(cookieMap.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    if (!cookieMap.has('MUSIC_U')) {
      throw new Error('扫码成功但未获取到网易云登录凭证，请重试');
    }

    let profile: AccountProfile;
    try {
      profile = await verifyNetEaseCookie(cookieString);
    } catch {
      profile = {
        loggedIn: true,
        nickname: json.nickname || '网易云用户',
        avatarUrl: normalizeCoverUrl(json.avatarUrl),
        vipLabel: '已登录',
        updatedAt: Date.now(),
      };
    }

    return {
      status: 'confirmed',
      message: '网易云音乐账号登录成功',
      cookieString,
      profile,
    };
  }

  return { status: 'waiting', message: json.message || '等待扫码确认...' };
}

export async function verifyNetEaseCookie(rawCookie: string): Promise<AccountProfile> {
  const cleaned = rawCookie.trim();
  const cookieHeader = cleaned.includes('MUSIC_U=') ? cleaned : `MUSIC_U=${cleaned}`;
  const res = await fetch('https://music.163.com/api/nuser/account/get', {
    method: 'POST',
    headers: {
      ...getChinaMainlandHeaders(),
      'User-Agent': UA,
      Referer: 'https://music.163.com/',
      Cookie: cookieHeader,
    },
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) {
    throw new Error('验证网易云音乐凭证失败');
  }
  const json = (await res.json()) as {
    code?: number;
    account?: { id?: number; vipType?: number };
    profile?: { userId?: number; nickname?: string; avatarUrl?: string; vipType?: number };
  };
  if (!json.profile?.nickname && !json.account?.id) {
    throw new Error('网易云 MUSIC_U 无效或已过期，请重新获取');
  }
  const vipType = json.profile?.vipType || json.account?.vipType || 0;
  return {
    loggedIn: true,
    uid: String(json.profile?.userId || json.account?.id || ''),
    nickname: json.profile?.nickname || '网易云用户',
    avatarUrl: normalizeCoverUrl(json.profile?.avatarUrl),
    vipLabel: vipType > 0 ? '黑胶 VIP' : '普通用户',
    updatedAt: Date.now(),
  };
}

export async function verifyQQMusicCookie(rawCookie: string): Promise<AccountProfile> {
  const cleaned = rawCookie.trim();
  if (!cleaned) {
    throw new Error('请粘贴有效的 QQ 音乐网页 Cookie（需包含 qqmusic_key / qm_keyst 或 uin）');
  }
  const hasKey = /(?:qqmusic_key|qm_keyst|p_skey|psrf_qqaccess_token)=/i.test(cleaned);
  const uin = extractQqUinFromCookie(cleaned);
  if (!hasKey && uin === '0') {
    throw new Error('未在 Cookie 中检测到 qqmusic_key / qm_keyst 或 uin 字段，请从 y.qq.com 复制完整 Cookie');
  }

  let nickname = uin !== '0' ? `QQ用户 ${uin}` : 'QQ音乐账号';
  let vipLabel = '已绑定 Cookie';
  try {
    const res = await fetch(
      `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?cid=205360838&ct=20&userid=${encodeURIComponent(uin)}&reqfrom=1&reqtype=0&format=json`,
      {
        headers: {
          ...getChinaMainlandHeaders(),
          'User-Agent': UA,
          Referer: 'https://y.qq.com/',
          Cookie: cleaned,
        },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        data?: { creator?: { nick?: string; headpic?: string } };
      };
      if (json.data?.creator?.nick) {
        nickname = json.data.creator.nick;
        vipLabel = '已验证凭证';
      }
    } else {
      void res.body?.cancel().catch(() => {});
    }
  } catch {
    // non-fatal, cookie syntax already validated
  }

  return {
    loggedIn: true,
    uid: uin !== '0' ? uin : undefined,
    nickname,
    vipLabel,
    updatedAt: Date.now(),
  };
}

export async function verifyKugouCookie(rawCookie: string): Promise<AccountProfile> {
  const cleaned = rawCookie.trim();
  if (!cleaned) {
    throw new Error('请粘贴有效的酷狗音乐 Cookie（需包含 token / KugooID / kg_mid）');
  }
  const hasKugouField = /(?:token|KugooID|userid|kg_mid|kg_dfid)=/i.test(cleaned);
  if (!hasKugouField) {
    throw new Error('未在 Cookie 中检测到酷狗登录字段（如 token / KugooID / kg_mid）');
  }
  const uidMatch = cleaned.match(/(?:^|;\s*)(?:KugooID|userid)=([^;]+)/i);
  const uid = uidMatch?.[1]?.trim();
  return {
    loggedIn: true,
    uid: uid || undefined,
    nickname: uid ? `酷狗用户 ${uid}` : '酷狗音乐账号',
    vipLabel: cleaned.includes('token=') ? '已绑定凭证' : '设备凭证已绑定',
    updatedAt: Date.now(),
  };
}
