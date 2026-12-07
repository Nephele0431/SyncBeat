import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type {
  AccountProfile,
  MediaSource,
  MediaTrack,
  SearchResultItem,
  SearchSourceFilter,
} from '../src/types.ts';
import { searchFoliaStage, triggerFoliaStagePlay } from './foliaBridge.ts';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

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
      headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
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

export async function searchNetEase(keyword: string, limit = 10, neteaseCookie?: string): Promise<SearchResultItem[]> {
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
          'User-Agent': UA,
          Referer: 'https://music.163.com/',
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: buildNetEaseCookieHeader(neteaseCookie),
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
  try {
    const res = await fetch(
      `https://music.163.com/api/song/detail/?id=${cleanId}&ids=[${cleanId}]`,
      {
        headers: {
          'User-Agent': UA,
          Referer: 'https://music.163.com/',
          Cookie: buildNetEaseCookieHeader(neteaseCookie),
        },
        signal: AbortSignal.timeout(7000),
      },
    );
    if (!res.ok) return null;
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
    if (!s) return null;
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
  songmid: string,
  qqCookie?: string,
): Promise<SearchResultItem | null> {
  const cleanMid = songmid.trim();
  if (!/^[a-zA-Z0-9]+$/.test(cleanMid)) return null;
  const uin = extractQqUinFromCookie(qqCookie);
  const authst = extractQqAuthKeyFromCookie(qqCookie);
  try {
    const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      headers: {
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
          param: { song_mid: cleanMid },
        },
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return null;
    }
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
  qqCookie?: string,
): Promise<SearchResultItem[]> {
  const query = keyword.trim();
  if (!query) return [];

  // 1. Primary: QQ Music Desktop SearchCgiServer (u.y.qq.com/cgi-bin/musicu.fcg)
  try {
    const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      headers: {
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
          inCharset: 'utf-8',
          outCharset: 'utf-8',
          notice: 0,
          platform: 'yqq.json',
          needNewCode: 1,
          uin: extractQqUinFromCookie(qqCookie),
          ...(extractQqAuthKeyFromCookie(qqCookie)
            ? { authst: extractQqAuthKeyFromCookie(qqCookie) }
            : {}),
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

  // 2. Fallback: QQ Music smartbox_new.fcg + detail enrichment
  try {
    const res = await fetch(
      `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?is_xml=0&format=json&key=${encodeURIComponent(query)}`,
      {
        headers: {
          'User-Agent': UA,
          Referer: 'https://y.qq.com/',
          ...(qqCookie ? { Cookie: qqCookie } : {}),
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
        const detail = await getQQMusicSongByMid(String(item.mid), qqCookie);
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
  kugouCookie?: string,
): Promise<SearchResultItem[]> {
  const query = keyword.trim();
  if (!query) return [];

  // 1. Primary: Kugou mobilecdn search API
  try {
    const res = await fetch(
      `http://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(query)}&page=1&pagesize=${limit}&showtype=1`,
      {
        headers: {
          'User-Agent': UA,
          Referer: 'https://www.kugou.com/',
          ...(kugouCookie ? { Cookie: kugouCookie } : {}),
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

  // 2. Fallback: Kugou Web song_search_v2
  try {
    const res = await fetch(
      `http://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(query)}&page=1&pagesize=${limit}&platform=WebFilter&format=json`,
      {
        headers: {
          'User-Agent': UA,
          Referer: 'https://www.kugou.com/',
          ...(kugouCookie ? { Cookie: kugouCookie } : {}),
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

export async function parseDirectInputOrSearch(
  rawInput: string,
  preferredSource: SearchSourceFilter,
  cookies: ProviderAuthContext,
): Promise<SearchResultItem[]> {
  const input = rawInput.trim();
  if (!input) return [];

  // 1. Direct BV / AV video link or ID
  if (/BV[0-9A-Za-z]{10}/i.test(input) || /\bav\d+\b/i.test(input)) {
    const info = await getBilibiliVideoInfo(input, cookies.bilibili);
    if (info) return [info];
  }

  // 2. Direct Bilibili Audio ID (au12345)
  if (/\bau\d+\b/i.test(input)) {
    const match = input.match(/\bau(\d+)\b/i);
    if (match) {
      const info = await getBilibiliAudioInfo(match[1], cookies.bilibili);
      if (info) return [info];
    }
  }

  // 3. NetEase song link or ID
  const neMatch = input.match(/music\.163\.com\/.*(?:song\?id=|song\/)(\d+)/i);
  if (neMatch) {
    const info = await getNetEaseSongById(neMatch[1], cookies.netease);
    if (info) return [info];
  }

  // 4. QQ Music songDetail link (y.qq.com/n/ryqq/songDetail/<mid>)
  const qqMatch = input.match(/y\.qq\.com\/.*(?:songDetail\/|songmid=)([a-zA-Z0-9]+)/i);
  if (qqMatch) {
    const info = await getQQMusicSongByMid(qqMatch[1], cookies.qqmusic);
    if (info) return [info];
  }

  // 5. Direct audio/video URL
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
    return searchNetEase(input, 10, cookies.netease);
  }
  if (preferredSource === 'qqmusic') {
    return searchQQMusic(input, 10, cookies.qqmusic);
  }
  if (preferredSource === 'kugou') {
    return searchKugouMusic(input, 10, cookies.kugou);
  }
  if (preferredSource === 'bilibili_video' || preferredSource === 'bilibili_audio') {
    return searchBilibiliVideo(input, 10, cookies.bilibili);
  }
  if (preferredSource === 'folia') {
    if (!cookies.folia?.enabled) return [];
    return searchFoliaStage(input, cookies.folia.baseUrl, cookies.folia.token, 10);
  }

  // 7. Auto multi-platform aggregate search (NetEase + QQ + Kugou + Bilibili + optional Folia)
  const [neResults, qqResults, kgResults, biliResults, foliaResults] = await Promise.all([
    searchNetEase(input, 4, cookies.netease),
    searchQQMusic(input, 4, cookies.qqmusic),
    searchKugouMusic(input, 4, cookies.kugou),
    searchBilibiliVideo(input, 4, cookies.bilibili),
    cookies.folia?.enabled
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(rawUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': UA,
        Range: 'bytes=0-1024',
        ...(referer ? { Referer: referer } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      signal: controller.signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const finalUrl = res.url || rawUrl;
    void res.body?.cancel().catch(() => {});
    const isMediaContent =
      contentType.includes('audio') ||
      contentType.includes('video') ||
      contentType.includes('octet-stream') ||
      contentType.includes('mpegurl') ||
      contentType === '';
    const ok = res.ok && isMediaContent && !finalUrl.includes('/404');
    return { ok, finalUrl };
  } catch {
    return { ok: false, finalUrl: rawUrl };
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
          'http://isure.stream.qqmusic.qq.com/';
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
    headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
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
      headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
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
        headers: { 'User-Agent': UA, Referer: 'https://y.qq.com/', Cookie: cleaned },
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
