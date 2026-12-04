import QRCode from 'qrcode';
import type { AccountProfile, MediaSource, MediaTrack, SearchResultItem } from '../src/types.ts';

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
  'music.163.com',
];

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
          Cookie: neteaseCookie ? `appver=2.0.2; ${neteaseCookie}` : 'appver=2.0.2;',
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
          ...(neteaseCookie ? { Cookie: neteaseCookie } : {}),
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
  const baseCookie = biliCookie || (await getBiliBuvidCookie());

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
  const baseCookie = biliCookie || (await getBiliBuvidCookie());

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
  const baseCookie = biliCookie || (await getBiliBuvidCookie());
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

export async function parseDirectInputOrSearch(
  rawInput: string,
  preferredSource: 'auto' | 'netease' | 'bilibili_video' | 'bilibili_audio',
  cookies: { bilibili?: string; netease?: string },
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

  // 4. Direct audio/video URL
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

  // 5. Keyword search across providers
  if (preferredSource === 'netease') {
    return searchNetEase(input, 10, cookies.netease);
  }
  if (preferredSource === 'bilibili_video' || preferredSource === 'bilibili_audio') {
    return searchBilibiliVideo(input, 10, cookies.bilibili);
  }

  const [neResults, biliResults] = await Promise.all([
    searchNetEase(input, 6, cookies.netease),
    searchBilibiliVideo(input, 6, cookies.bilibili),
  ]);

  const interleaved: SearchResultItem[] = [];
  const maxLen = Math.max(neResults.length, biliResults.length);
  for (let i = 0; i < maxLen; i++) {
    if (neResults[i]) interleaved.push(neResults[i]);
    if (biliResults[i]) interleaved.push(biliResults[i]);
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

export async function resolveTrackPlayback(
  track: MediaTrack,
  preferVideoMode: boolean,
  autoVipFallback: boolean,
  cookies: { bilibili?: string; netease?: string },
): Promise<ResolvedPlayback> {
  // Direct track
  if (track.source === 'direct' && track.directUrl) {
    return {
      streamUrl: track.directUrl,
      mediaKind: track.mediaKind,
    };
  }

  // Bilibili Audio (au...)
  if (track.source === 'bilibili_audio') {
    const sid = track.sourceId.replace(/^au/i, '').replace(/\D/g, '');
    const baseCookie = cookies.bilibili || (await getBiliBuvidCookie());
    try {
      const res = await fetch(
        `https://www.bilibili.com/audio/music-service-c/web/url?sid=${sid}&privilege=2&quality=2`,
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
          return {
            streamUrl: `/api/proxy/media?url=${encodeURIComponent(cdnUrl)}`,
            mediaKind: 'audio',
          };
        }
      }
    } catch {
      // fall through
    }
    return {
      mediaKind: 'audio',
      warning: 'B站音频直链解析受限，请尝试扫码登录B站账号以解锁高清音源。',
    };
  }

  // Bilibili Video (BV...)
  if (track.source === 'bilibili_video') {
    return resolveBilibiliVideoStream(track.bvid || track.sourceId, track.cid, preferVideoMode, cookies.bilibili);
  }

  // NetEase Cloud Music
  if (track.source === 'netease') {
    const cleanId = track.sourceId.replace(/\D/g, '');
    const outerUrl = `https://music.163.com/song/media/outer/url?id=${cleanId}.mp3`;
    let outerPlayable = false;
    let finalMediaUrl = outerUrl;

    try {
      const probeController = new AbortController();
      const probeTimer = setTimeout(() => probeController.abort(), 6000);
      let probe: Response;
      try {
        probe = await fetch(outerUrl, {
          method: 'GET',
          redirect: 'follow',
          headers: {
            'User-Agent': UA,
            Referer: 'https://music.163.com/',
            Range: 'bytes=0-1024',
            ...(cookies.netease ? { Cookie: cookies.netease } : {}),
          },
          signal: probeController.signal,
        });
      } finally {
        clearTimeout(probeTimer);
      }
      const contentType = probe.headers.get('content-type') || '';
      const resolvedUrl = probe.url || outerUrl;
      void probe.body?.cancel().catch(() => {});
      if (
        probe.ok &&
        (contentType.includes('audio') || contentType.includes('octet-stream')) &&
        !resolvedUrl.includes('/404')
      ) {
        outerPlayable = true;
        finalMediaUrl = resolvedUrl;
      }
    } catch {
      outerPlayable = false;
    }

    if (outerPlayable && isAllowedProxyUrl(finalMediaUrl).ok) {
      return {
        streamUrl: `/api/proxy/media?url=${encodeURIComponent(finalMediaUrl)}`,
        mediaKind: 'audio',
      };
    }

    // VIP / copyright fallback to Bilibili (BiliAudioBot signature feature!)
    if (autoVipFallback) {
      const searchStr = `${track.title} ${track.artist}`.trim();
      const biliMatches = await searchBilibiliVideo(searchStr, 3, cookies.bilibili);
      const best = biliMatches[0];
      if (best?.bvid) {
        const biliResolved = await resolveBilibiliVideoStream(
          best.bvid,
          best.cid,
          preferVideoMode,
          cookies.bilibili,
        );
        return {
          ...biliResolved,
          fallbackBvid: best.bvid,
          fallbackTitle: best.title,
          warning: biliResolved.warning
            ? `网易云音源为VIP受限曲目，已自动匹配B站版本（${best.bvid}）；${biliResolved.warning}`
            : `网易云VIP受限，已自动切换至B站匹配音源（${best.bvid}）`,
        };
      }
    }

    return {
      mediaKind: 'audio',
      warning: '该网易云歌曲需要VIP权限或存在地区限制，可开启自动B站替补匹配或绑定网易云账号。',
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
  const baseCookie = biliCookie || (await getBiliBuvidCookie());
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

  try {
    // Request MP4 (fnval=1) when video mode is preferred so single <video> plays audio+video seamlessly,
    // or DASH (fnval=16) when audio-only mode is preferred for lightweight pure audio streaming!
    const fnval = preferVideoMode ? 1 : 16;
    const qn = biliCookie ? 80 : 64;
    const playRes = await fetch(
      `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=${qn}&fnval=${fnval}&platform=html5&high_quality=1`,
      {
        headers: buildBiliHeaders(baseCookie),
        signal: AbortSignal.timeout(7000),
      },
    );

    if (playRes.ok) {
      const json = (await playRes.json()) as {
        code?: number;
        data?: {
          durl?: Array<{ url?: string; backup_url?: string[] }>;
          dash?: {
            audio?: Array<{ baseUrl?: string; base_url?: string; bandwidth?: number }>;
          };
        };
      };

      if (json.code === 0 && json.data) {
        if (!preferVideoMode && json.data.dash?.audio?.length) {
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

        const mp4Url = json.data.durl?.[0]?.url || json.data.durl?.[0]?.backup_url?.[0];
        if (mp4Url && isAllowedProxyUrl(mp4Url).ok) {
          return {
            streamUrl: `/api/proxy/media?url=${encodeURIComponent(mp4Url)}`,
            mediaKind: preferVideoMode ? 'video' : 'audio',
            embedUrl,
          };
        }
      }
    }
  } catch {
    // fallback to iframe embed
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
    const cookieParts: string[] = [];
    // Extract from Set-Cookie headers
    const rawSetCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : (res.headers.get('set-cookie') || '').split(/,(?=\s*[A-Za-z0-9_-]+=)/);

    for (const c of rawSetCookies) {
      const pair = c.split(';')[0]?.trim();
      if (pair && pair.includes('=')) {
        cookieParts.push(pair);
      }
    }

    // Also parse query parameters from data.url if present
    if (json.data?.url) {
      try {
        const u = new URL(json.data.url);
        for (const key of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5']) {
          const val = u.searchParams.get(key);
          if (val && !cookieParts.some((p) => p.startsWith(`${key}=`))) {
            cookieParts.push(`${key}=${val}`);
          }
        }
      } catch {
        // ignore url parse errors
      }
    }

    const cookieString = cookieParts.join('; ');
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
    const cookieParts: string[] = [];
    const rawSetCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : (res.headers.get('set-cookie') || '').split(/,(?=\s*[A-Za-z0-9_-]+=)/);

    for (const c of rawSetCookies) {
      const pair = c.split(';')[0]?.trim();
      if (pair && pair.includes('=')) {
        const key = pair.split('=')[0]?.trim();
        if (key && !cookieParts.some((p) => p.startsWith(`${key}=`))) {
          cookieParts.push(pair);
        }
      }
    }

    const cookieString = cookieParts.join('; ');
    if (!cookieString.includes('MUSIC_U=')) {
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
