import crypto from 'node:crypto';
import zlib from 'node:zlib';
import WebSocket from 'ws';
import type { GuardLevel, LiveBridgeStatus } from '../src/types.ts';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29,
  28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25,
  54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

let cachedSpi: { buvid3: string; buvid4: string; at: number } | null = null;
let cachedMixinKey: { key: string; at: number } | null = null;

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timeout')), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, data: null };
    }
    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBiliSpi(): Promise<{ buvid3: string; buvid4: string }> {
  if (cachedSpi && Date.now() - cachedSpi.at < 30 * 60 * 1000) {
    return { buvid3: cachedSpi.buvid3, buvid4: cachedSpi.buvid4 };
  }
  try {
    const res = await fetchJsonWithTimeout<{ data?: { b_3?: string; b_4?: string } }>(
      'https://api.bilibili.com/x/frontend/finger/spi',
      { 'User-Agent': UA, Referer: 'https://live.bilibili.com/' },
      6000,
    );
    if (res.ok && res.data?.data?.b_3) {
      cachedSpi = {
        buvid3: res.data.data.b_3,
        buvid4: res.data.data.b_4 || '',
        at: Date.now(),
      };
      return { buvid3: cachedSpi.buvid3, buvid4: cachedSpi.buvid4 };
    }
  } catch {
    // fallback below
  }
  return { buvid3: '00000000-0000-0000-0000-000000000000infoc', buvid4: '' };
}

async function fetchWbiMixinKey(cookieHeader: string): Promise<string> {
  if (cachedMixinKey && Date.now() - cachedMixinKey.at < 30 * 60 * 1000) {
    return cachedMixinKey.key;
  }
  const res = await fetchJsonWithTimeout<{
    data?: { wbi_img?: { img_url?: string; sub_url?: string } };
  }>(
    'https://api.bilibili.com/x/web-interface/nav',
    {
      'User-Agent': UA,
      Referer: 'https://www.bilibili.com/',
      Cookie: cookieHeader,
    },
    6000,
  );
  if (!res.ok || !res.data) {
    throw new Error('无法获取 B站 WBI 签名密钥');
  }
  const json = res.data;
  const imgUrl = json.data?.wbi_img?.img_url || '';
  const subUrl = json.data?.wbi_img?.sub_url || '';
  const imgKey = imgUrl.slice(imgUrl.lastIndexOf('/') + 1, imgUrl.lastIndexOf('.'));
  const subKey = subUrl.slice(subUrl.lastIndexOf('/') + 1, subUrl.lastIndexOf('.'));
  const raw = imgKey + subKey;
  if (raw.length < 32) {
    throw new Error('B站 WBI 密钥解析失败');
  }
  const mixinKey = MIXIN_KEY_ENC_TAB.map((i) => raw[i] || '')
    .join('')
    .slice(0, 32);
  cachedMixinKey = { key: mixinKey, at: Date.now() };
  return mixinKey;
}

function signWbiQuery(params: Record<string, string | number>, mixinKey: string): string {
  const wts = Math.floor(Date.now() / 1000);
  const allParams: Record<string, string> = { wts: String(wts) };
  for (const [k, v] of Object.entries(params)) {
    allParams[k] = String(v).replace(/[!'()*]/g, '');
  }
  const query = Object.keys(allParams)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(allParams[k])}`)
    .join('&');
  const wRid = crypto
    .createHash('md5')
    .update(query + mixinKey)
    .digest('hex');
  return `${query}&w_rid=${wRid}`;
}

export interface BiliDanmakuMessage {
  uid: string;
  username: string;
  content: string;
  guardLevel: GuardLevel;
}

export interface BiliGiftMessage {
  uid: string;
  username: string;
  giftName: string;
  num: number;
  totalCoinYuan: number;
}

export interface BiliLiveBridgeCallbacks {
  onStatus: (status: LiveBridgeStatus) => void;
  onDanmaku: (msg: BiliDanmakuMessage) => void;
  onGift: (gift: BiliGiftMessage) => void;
  onSystemLog: (text: string) => void;
  shouldCaptureDanmaku?: (content: string) => boolean;
}

function encodePacket(op: number, body: Buffer): Buffer {
  const headerLen = 16;
  const packetLen = headerLen + body.length;
  const header = Buffer.alloc(headerLen);
  header.writeInt32BE(packetLen, 0);
  header.writeInt16BE(headerLen, 4);
  header.writeInt16BE(1, 6);
  header.writeInt32BE(op, 8);
  header.writeInt32BE(1, 12);
  return Buffer.concat([header, body]);
}

function decodePackets(buffer: Buffer): Array<{ op: number; body: Buffer }> {
  const packets: Array<{ op: number; body: Buffer }> = [];
  let offset = 0;

  while (offset + 16 <= buffer.length) {
    const packetLen = buffer.readInt32BE(offset);
    const headerLen = buffer.readInt16BE(offset + 4);
    const ver = buffer.readInt16BE(offset + 6);
    const op = buffer.readInt32BE(offset + 8);

    if (packetLen < headerLen || offset + packetLen > buffer.length) break;

    const payload = buffer.subarray(offset + headerLen, offset + packetLen);
    offset += packetLen;

    if (ver === 2) {
      try {
        const inflated = zlib.inflateSync(payload);
        packets.push(...decodePackets(inflated));
      } catch {
        // ignore corrupted frame
      }
    } else if (ver === 3) {
      try {
        const decompressed = zlib.brotliDecompressSync(payload);
        packets.push(...decodePackets(decompressed));
      } catch {
        // ignore corrupted frame
      }
    } else {
      packets.push({ op, body: payload });
    }
  }
  return packets;
}

export class BilibiliLiveBridge {
  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private seenPollKeys = new Set<string>();
  private currentStatus: LiveBridgeStatus = {
    bilibiliRoomId: '',
    connected: false,
  };
  private callbacks: BiliLiveBridgeCallbacks;

  constructor(callbacks: BiliLiveBridgeCallbacks) {
    this.callbacks = callbacks;
  }

  getStatus(): LiveBridgeStatus {
    return { ...this.currentStatus };
  }

  disconnect(silent = false): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.seenPollKeys.clear();
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    const wasConnected = this.currentStatus.connected;
    this.currentStatus = {
      ...this.currentStatus,
      connected: false,
      statusMessage: silent ? this.currentStatus.statusMessage : '已断开直播间弹幕连接',
    };
    this.callbacks.onStatus(this.getStatus());
    if (wasConnected && !silent) {
      this.callbacks.onSystemLog('已主动断开 B站直播间弹幕监听');
    }
  }

  private tryConnectHost(
    wsUrl: string,
    realRoomId: number,
    buvid3: string,
    token: string,
    biliUid: string | undefined,
    roomTitle: string,
    anchorName: string,
    anchorUid: string,
    onlineCount: number,
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolve(ok);
        }
      };

      const socket = new WebSocket(wsUrl, {
        headers: {
          'User-Agent': UA,
          Origin: 'https://live.bilibili.com',
        },
        handshakeTimeout: 7000,
      });

      const timeout = setTimeout(() => {
        try {
          socket.removeAllListeners();
          socket.terminate();
        } catch {
          // ignore
        }
        done(false);
      }, 8000);

      socket.on('open', () => {
        const authPayload = JSON.stringify({
          uid: biliUid ? Number(biliUid) || 0 : 0,
          roomid: realRoomId,
          protover: 3,
          buvid: buvid3,
          platform: 'web',
          type: 2,
          ...(token ? { key: token } : {}),
        });
        socket.send(encodePacket(7, Buffer.from(authPayload, 'utf8')));
      });

      socket.on('message', (raw: Buffer) => {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
        const packets = decodePackets(buf);
        for (const pkt of packets) {
          if (pkt.op === 8) {
            let authOk = true;
            try {
              const reply = JSON.parse(pkt.body.toString('utf8')) as { code?: number };
              if (typeof reply.code === 'number' && reply.code !== 0) {
                authOk = false;
              }
            } catch {
              // treat empty/non-json op=8 as ok
            }
            if (!authOk) {
              socket.close();
              done(false);
              return;
            }
            this.ws = socket;
            this.heartbeatTimer = setInterval(() => {
              if (socket.readyState === WebSocket.OPEN) {
                socket.send(encodePacket(2, Buffer.from('[object Object]', 'utf8')));
              }
            }, 30000);

            this.currentStatus = {
              bilibiliRoomId: String(realRoomId),
              connected: true,
              roomTitle,
              anchorName: anchorName || undefined,
              anchorUid: anchorUid || undefined,
              onlineCount,
              statusMessage: biliUid
                ? `已连接直播间 ${realRoomId}（实时长连接 · 已登录态）`
                : `已连接直播间 ${realRoomId}（实时长连接 · 游客模式）`,
              lastConnectedAt: Date.now(),
            };
            this.callbacks.onStatus(this.getStatus());
            this.callbacks.onSystemLog(
              `已连接 B站直播间 ${realRoomId} · ${anchorName ? `${anchorName} · ` : ''}${roomTitle}`,
            );
            done(true);
          } else if (pkt.op === 3 && pkt.body.length >= 4) {
            const popularity = pkt.body.readInt32BE(0);
            if (popularity > 0) {
              this.currentStatus.onlineCount = popularity;
            }
          } else if (pkt.op === 5) {
            this.handleCommandFrame(pkt.body);
          }
        }
      });

      socket.on('error', () => {
        if (!settled) done(false);
      });

      socket.on('close', () => {
        if (!settled) {
          done(false);
          return;
        }
        if (this.ws === socket) {
          if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
          }
          this.ws = null;
          if (this.currentStatus.connected) {
            this.currentStatus.connected = false;
            this.currentStatus.statusMessage = 'B站直播间弹幕连接已断开，可点击重新连接';
            this.callbacks.onStatus(this.getStatus());
          }
        }
      });
    });
  }

  private handleCommandFrame(body: Buffer): void {
    try {
      const evt = JSON.parse(body.toString('utf8')) as {
        cmd?: string;
        info?: unknown[];
        data?: {
          uid?: number;
          uname?: string;
          giftName?: string;
          num?: number;
          total_coin?: number;
          coin_type?: string;
        };
      };
      const cmd = evt.cmd || '';
      if (cmd.startsWith('DANMU_MSG') && Array.isArray(evt.info)) {
        const content = String(evt.info[1] || '').trim();
        const userArr = Array.isArray(evt.info[2]) ? evt.info[2] : [];
        const uid = String(userArr[0] || '');
        const username = String(userArr[1] || 'B站观众');
        const guardRaw = Number(evt.info[7] || 0);
        const guardLevel: GuardLevel =
          guardRaw === 1 || guardRaw === 2 || guardRaw === 3 ? guardRaw : 0;

        if (content) {
          if (this.callbacks.shouldCaptureDanmaku && !this.callbacks.shouldCaptureDanmaku(content)) {
            return;
          }
          this.callbacks.onDanmaku({ uid, username, content, guardLevel });
        }
      } else if (cmd === 'SEND_GIFT' && evt.data) {
        const isGold = evt.data.coin_type === 'gold';
        const totalCoinYuan = isGold ? (evt.data.total_coin || 0) / 1000 : 0;
        this.callbacks.onGift({
          uid: String(evt.data.uid || ''),
          username: evt.data.uname || 'B站观众',
          giftName: evt.data.giftName || '礼物',
          num: evt.data.num || 1,
          totalCoinYuan,
        });
      }
    } catch {
      // ignore non-json frames
    }
  }

  private startHttpPollingFallback(
    realRoomId: number,
    roomTitle: string,
    anchorName: string,
    anchorUid: string,
    onlineCount: number,
    headers: Record<string, string>,
  ): LiveBridgeStatus {
    let initialized = false;

    const pollOnce = async () => {
      try {
        const res = await fetchJsonWithTimeout<{
          code?: number;
          data?: {
            room?: Array<{
              uid?: number;
              nickname?: string;
              text?: string;
              timeline?: string;
              guard_level?: number;
            }>;
          };
        }>(
          `https://api.live.bilibili.com/xlive/web-room/v1/dM/gethistory?roomid=${realRoomId}`,
          headers,
          5000,
        );
        if (!res.ok || !res.data) return;
        const json = res.data;
        const list = json.data?.room || [];
        for (const item of list) {
          const key = `${item.timeline || ''}|${item.uid || ''}|${item.text || ''}`;
          if (this.seenPollKeys.has(key)) continue;
          this.seenPollKeys.add(key);
          if (this.seenPollKeys.size > 300) {
            const first = this.seenPollKeys.values().next().value;
            if (first) this.seenPollKeys.delete(first);
          }
          if (initialized && item.text) {
            const trimmedText = item.text.trim();
            if (
              !trimmedText ||
              (this.callbacks.shouldCaptureDanmaku &&
                !this.callbacks.shouldCaptureDanmaku(trimmedText))
            ) {
              continue;
            }
            const g = Number(item.guard_level || 0);
            const guardLevel: GuardLevel = g === 1 || g === 2 || g === 3 ? g : 0;
            this.callbacks.onDanmaku({
              uid: String(item.uid || ''),
              username: item.nickname || 'B站观众',
              content: trimmedText,
              guardLevel,
            });
          }
        }
        initialized = true;
      } catch {
        // retry on next tick
      }
    };

    void pollOnce();
    this.pollTimer = setInterval(() => void pollOnce(), 2500);

    this.currentStatus = {
      bilibiliRoomId: String(realRoomId),
      connected: true,
      roomTitle,
      anchorName: anchorName || undefined,
      anchorUid: anchorUid || undefined,
      onlineCount,
      statusMessage: `已连接直播间 ${realRoomId}（HTTP 弹幕兼容轮询模式）`,
      lastConnectedAt: Date.now(),
    };
    this.callbacks.onStatus(this.getStatus());
    this.callbacks.onSystemLog(
      `已通过 HTTP 兼容模式连接 B站直播间 ${realRoomId} · ${anchorName ? `${anchorName} · ` : ''}${roomTitle}`,
    );
    return this.getStatus();
  }

  async connect(rawRoomId: string, biliCookie?: string, biliUid?: string): Promise<LiveBridgeStatus> {
    const cleanRoomId = rawRoomId.replace(/\D/g, '');
    if (!cleanRoomId) {
      throw new Error('请输入有效的 B站直播间房间号（纯数字）');
    }

    this.disconnect(true);

    // 1. Obtain real buvid3 + buvid4 fingerprint cookies (required by Bilibili WBI & Danmu WSS)
    const spi = await fetchBiliSpi();
    const cookieParts: string[] = [];
    if (biliCookie) cookieParts.push(biliCookie);
    if (!biliCookie?.includes('buvid3=')) cookieParts.push(`buvid3=${spi.buvid3}`);
    if (spi.buvid4 && !biliCookie?.includes('buvid4=')) {
      cookieParts.push(`buvid4=${encodeURIComponent(spi.buvid4)}`);
    }
    const cookieHeader = cookieParts.join('; ');

    const buvidMatch = cookieHeader.match(/buvid3=([^;]+)/);
    const activeBuvid3 = buvidMatch ? buvidMatch[1] : spi.buvid3;

    const headers: Record<string, string> = {
      'User-Agent': UA,
      Referer: `https://live.bilibili.com/${cleanRoomId}`,
      Origin: 'https://live.bilibili.com',
      Cookie: cookieHeader,
    };

    // 2. Resolve real room_id, anchor UID, anchor name & room title
    let realRoomId = Number(cleanRoomId);
    let roomTitle = `B站直播间 ${cleanRoomId}`;
    let anchorUid = '';
    let anchorName = '';
    let onlineCount = 0;

    try {
      const infoRes = await fetchJsonWithTimeout<{
        code?: number;
        data?: { room_id?: number; uid?: number; title?: string; online?: number };
      }>(
        `https://api.live.bilibili.com/room/v1/Room/get_info?room_id=${cleanRoomId}`,
        headers,
        6000,
      );
      if (infoRes.ok && infoRes.data?.code === 0 && infoRes.data.data) {
        const infoData = infoRes.data.data;
        realRoomId = infoData.room_id || realRoomId;
        roomTitle = infoData.title || roomTitle;
        if (infoData.uid) anchorUid = String(infoData.uid);
        onlineCount = infoData.online || 0;
      }
    } catch {
      // continue with provided room id
    }

    // Fetch anchor nickname (Master/info via uid, fallback to get_anchor_in_room)
    try {
      if (anchorUid) {
        const masterRes = await fetchJsonWithTimeout<{
          code?: number;
          data?: { info?: { uname?: string } };
        }>(
          `https://api.live.bilibili.com/live_user/v1/Master/info?uid=${encodeURIComponent(anchorUid)}`,
          headers,
          5000,
        );
        if (masterRes.ok && masterRes.data?.code === 0 && masterRes.data.data?.info?.uname) {
          anchorName = masterRes.data.data.info.uname;
        }
      }
      if (!anchorName || !anchorUid) {
        const anchorRes = await fetchJsonWithTimeout<{
          code?: number;
          data?: { info?: { uid?: number; uname?: string } };
        }>(
          `https://api.live.bilibili.com/live_user/v1/UserInfo/get_anchor_in_room?roomid=${realRoomId}`,
          headers,
          5000,
        );
        if (anchorRes.ok && anchorRes.data?.code === 0 && anchorRes.data.data?.info) {
          const info = anchorRes.data.data.info;
          if (!anchorUid && info.uid) {
            anchorUid = String(info.uid);
          }
          if (!anchorName && info.uname) {
            anchorName = info.uname;
          }
        }
      }
    } catch {
      // anchor name lookup is non-fatal
    }

    // 3. Call WBI-signed getDanmuInfo to retrieve real auth token + edge WSS host list
    let token = '';
    const candidateUrls: string[] = [];

    try {
      const mixinKey = await fetchWbiMixinKey(cookieHeader);
      const signedQs = signWbiQuery({ id: realRoomId, type: 0 }, mixinKey);
      const danmuRes = await fetchJsonWithTimeout<{
        code?: number;
        data?: {
          token?: string;
          host_list?: Array<{ host?: string; wss_port?: number }>;
        };
      }>(
        `https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?${signedQs}`,
        {
          ...headers,
          Referer: `https://live.bilibili.com/${realRoomId}`,
        },
        6000,
      );
      if (danmuRes.ok && danmuRes.data?.code === 0 && danmuRes.data.data) {
        const danmuData = danmuRes.data.data;
        token = danmuData.token || '';
        for (const h of danmuData.host_list || []) {
          if (h.host) {
            candidateUrls.push(`wss://${h.host}:${h.wss_port || 443}/sub`);
          }
        }
      }
    } catch {
      // will fall back to default host or HTTP polling
    }

    if (candidateUrls.length === 0) {
      candidateUrls.push('wss://broadcastlv.chat.bilibili.com:443/sub');
    }

    // 4. Try each candidate WebSocket host in order
    for (const wsUrl of candidateUrls) {
      const ok = await this.tryConnectHost(
        wsUrl,
        realRoomId,
        activeBuvid3,
        token,
        biliUid,
        roomTitle,
        anchorName,
        anchorUid,
        onlineCount,
      );
      if (ok) {
        return this.getStatus();
      }
    }

    // 5. Fallback to HTTP danmaku polling if outbound WSS is blocked
    return this.startHttpPollingFallback(
      realRoomId,
      roomTitle,
      anchorName,
      anchorUid,
      onlineCount,
      headers,
    );
  }
}
