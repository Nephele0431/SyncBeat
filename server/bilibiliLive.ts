import zlib from 'node:zlib';
import WebSocket from 'ws';
import type { GuardLevel, LiveBridgeStatus } from '../src/types.ts';
import { getBiliBuvidCookie } from './mediaProviders.ts';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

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

  async connect(rawRoomId: string, biliCookie?: string, biliUid?: string): Promise<LiveBridgeStatus> {
    const cleanRoomId = rawRoomId.replace(/\D/g, '');
    if (!cleanRoomId) {
      throw new Error('请输入有效的 B站直播间房间号（纯数字）');
    }

    this.disconnect(true);

    const cookieHeader = biliCookie || (await getBiliBuvidCookie());
    const headers: Record<string, string> = {
      'User-Agent': UA,
      Referer: `https://live.bilibili.com/${cleanRoomId}`,
      Cookie: cookieHeader,
    };

    // 1. Resolve real room_id & room metadata
    let realRoomId = Number(cleanRoomId);
    let roomTitle = `B站直播间 ${cleanRoomId}`;
    let anchorName = '';
    let onlineCount = 0;

    try {
      const infoRes = await fetch(
        `https://api.live.bilibili.com/room/v1/Room/get_info?room_id=${cleanRoomId}`,
        { headers, signal: AbortSignal.timeout(6000) },
      );
      if (infoRes.ok) {
        const infoJson = (await infoRes.json()) as {
          code?: number;
          data?: {
            room_id?: number;
            title?: string;
            online?: number;
            uid?: number;
          };
        };
        if (infoJson.code === 0 && infoJson.data) {
          realRoomId = infoJson.data.room_id || realRoomId;
          roomTitle = infoJson.data.title || roomTitle;
          onlineCount = infoJson.data.online || 0;
        }
      }
    } catch {
      // continue with provided room id
    }

    // 2. Fetch danmu host + auth token
    let wsUrl = 'wss://broadcastlv.chat.bilibili.com:443/sub';
    let token = '';

    try {
      const danmuRes = await fetch(
        `https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?id=${realRoomId}&type=0`,
        { headers, signal: AbortSignal.timeout(6000) },
      );
      if (danmuRes.ok) {
        const danmuJson = (await danmuRes.json()) as {
          code?: number;
          data?: {
            token?: string;
            host_list?: Array<{ host?: string; wss_port?: number }>;
          };
        };
        if (danmuJson.code === 0 && danmuJson.data) {
          token = danmuJson.data.token || '';
          const firstHost = danmuJson.data.host_list?.[0];
          if (firstHost?.host) {
            wsUrl = `wss://${firstHost.host}:${firstHost.wss_port || 443}/sub`;
          }
        }
      }
    } catch {
      // fallback to default broadcastlv host
    }

    const buvidMatch = cookieHeader.match(/buvid3=([^;]+)/);
    const buvid = buvidMatch ? buvidMatch[1] : '';

    return new Promise<LiveBridgeStatus>((resolve) => {
      let settled = false;
      const finish = (status: LiveBridgeStatus) => {
        if (!settled) {
          settled = true;
          resolve(status);
        }
      };

      const socket = new WebSocket(wsUrl, {
        headers: {
          'User-Agent': UA,
          Origin: 'https://live.bilibili.com',
        },
        handshakeTimeout: 8000,
      });

      this.ws = socket;

      const timeout = setTimeout(() => {
        if (!settled) {
          this.currentStatus = {
            bilibiliRoomId: String(realRoomId),
            connected: false,
            roomTitle,
            anchorName,
            onlineCount,
            statusMessage: '连接B站弹幕服务器超时，请稍后重试或使用弹幕测试台',
          };
          this.callbacks.onStatus(this.getStatus());
          finish(this.getStatus());
        }
      }, 9000);

      socket.on('open', () => {
        const authPayload = JSON.stringify({
          uid: biliUid ? Number(biliUid) || 0 : 0,
          roomid: realRoomId,
          protover: 3,
          buvid,
          platform: 'web',
          type: 2,
          ...(token ? { key: token } : {}),
        });
        socket.send(encodePacket(7, Buffer.from(authPayload, 'utf8')));

        this.heartbeatTimer = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(encodePacket(2, Buffer.from('[object Object]', 'utf8')));
          }
        }, 30000);
      });

      socket.on('message', (raw: Buffer) => {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
        const packets = decodePackets(buf);
        for (const pkt of packets) {
          if (pkt.op === 8) {
            // Auth reply
            clearTimeout(timeout);
            this.currentStatus = {
              bilibiliRoomId: String(realRoomId),
              connected: true,
              roomTitle,
              anchorName,
              onlineCount,
              statusMessage: biliUid
                ? `已连接直播间 ${realRoomId}（已登录态，完整用户名可见）`
                : `已连接直播间 ${realRoomId}（游客直连模式）`,
              lastConnectedAt: Date.now(),
            };
            this.callbacks.onStatus(this.getStatus());
            this.callbacks.onSystemLog(`已连接 B站直播间 ${realRoomId} · ${roomTitle}`);
            finish(this.getStatus());
          } else if (pkt.op === 3 && pkt.body.length >= 4) {
            const popularity = pkt.body.readInt32BE(0);
            if (popularity > 0) {
              this.currentStatus.onlineCount = popularity;
            }
          } else if (pkt.op === 5) {
            try {
              const evt = JSON.parse(pkt.body.toString('utf8')) as {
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
        }
      });

      socket.on('error', (err) => {
        clearTimeout(timeout);
        this.currentStatus = {
          bilibiliRoomId: String(realRoomId),
          connected: false,
          roomTitle,
          statusMessage: `弹幕通道连接异常: ${err.message}`,
        };
        this.callbacks.onStatus(this.getStatus());
        finish(this.getStatus());
      });

      socket.on('close', () => {
        if (this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        if (this.currentStatus.connected) {
          this.currentStatus.connected = false;
          this.currentStatus.statusMessage = 'B站直播间弹幕连接已关闭';
          this.callbacks.onStatus(this.getStatus());
        }
      });
    });
  }
}
