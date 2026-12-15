import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type WebSocket from 'ws';
import type {
  AccountProfile,
  ClientRole,
  ConfigurableMediaSource,
  ConnectedDevice,
  DanmakuEventItem,
  GuardLevel,
  MediaTrack,
  OverlayConfig,
  PortableRoomConfig,
  RequestRuleConfig,
  RoomState,
  SearchResultItem,
} from '../src/types.ts';
import { GLOBAL_OVERLAY_LIMITS, clampInt } from '../src/utils/overlayLayout.ts';
import { BilibiliLiveBridge } from './bilibiliLive.ts';
import {
  type PersistedRoomCredentials,
  type PersistedVaultPayload,
  hashSessionToken,
  loadEncryptedVault,
  saveEncryptedVault,
} from './credentialVault.ts';
import {
  DEFAULT_FOLIA_BASE_URL,
  checkFoliaStageConnection,
  sendFoliaStageControl,
  triggerFoliaStagePlay,
  validateFoliaBaseUrl,
} from './foliaBridge.ts';
import {
  type ProviderAuthContext,
  parseDirectInputOrSearch,
  resolveBilibiliFallbackForTrack,
  resolveTrackPlayback,
} from './mediaProviders.ts';

const DATA_DIR = process.env.SYNCBEAT_DATA_DIR
  ? path.resolve(process.env.SYNCBEAT_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'rooms.json');
const IDENTITY_SALT_PATH = path.resolve(DATA_DIR, '.identity-salt');
const HOST_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_HOST_SESSIONS_PER_ROOM = 10;

interface RoomSecrets {
  hostPasscodeHash?: string; // scrypt salt:hash
  identityCodeHash?: string; // scrypt salt:hash of Bilibili live identity code
  hostSessions: Map<string, number>; // sha256(token) -> expiresAt
  bilibiliCookie?: string;
  neteaseCookie?: string;
  qqmusicCookie?: string;
  kugouCookie?: string;
  foliaToken?: string;
}

interface ActiveRoom {
  state: RoomState;
  secrets: RoomSecrets;
  idleCustomized: boolean;
  clients: Map<string, { ws: WebSocket; device: ConnectedDevice; isPrivileged: boolean }>;
  userCooldowns: Map<string, number>;
  liveBridge: BilibiliLiveBridge;
}

interface PersistedRoomSnapshot {
  roomCode: string;
  roomName: string;
  hostPasscodeHash?: string;
  identityCodeHash?: string;
  identityBound?: boolean;
  rules: RequestRuleConfig;
  overlay: OverlayConfig;
  idlePlaylist: MediaTrack[];
  idleCustomized?: boolean;
  bilibiliRoomId: string;
  queue: MediaTrack[];
  foliaBaseUrl?: string;
  foliaEnabled?: boolean;
  foliaSyncPlayback?: boolean;
}

function defaultIdlePlaylist(): MediaTrack[] {
  const now = Date.now();
  return [
    {
      id: 'idle-1',
      sourceId: 'BV1GJ411x7h7',
      bvid: 'BV1GJ411x7h7',
      source: 'bilibili_video',
      mediaKind: 'video',
      title: 'Midnight Highway · 都市电台空闲歌单',
      artist: 'Vespertide 空闲背景源',
      coverUrl: '/src/assets/images/cover_midnight_citypop_1796296569022.jpg',
      durationSec: 212,
      requesterName: '空闲歌单',
      addedAt: now,
      isIdleTrack: true,
      embedUrl:
        'https://player.bilibili.com/player.html?bvid=BV1GJ411x7h7&autoplay=1&high_quality=1&danmaku=0',
    },
    {
      id: 'idle-2',
      sourceId: '186016',
      source: 'netease',
      mediaKind: 'audio',
      title: '晴天 · 雨夜原声精选',
      artist: '网易云空闲背景源',
      coverUrl: '/src/assets/images/cover_acoustic_rain_1796296568133.jpg',
      durationSec: 269,
      requesterName: '空闲歌单',
      addedAt: now + 1,
      isIdleTrack: true,
    },
    {
      id: 'idle-3',
      sourceId: '26305527',
      source: 'netease',
      mediaKind: 'audio',
      title: 'Analog Console · 直播间待机氛围',
      artist: 'Vespertide Studio',
      coverUrl: '/src/assets/images/cover_synth_studio_1796296569219.jpg',
      durationSec: 235,
      requesterName: '空闲歌单',
      addedAt: now + 2,
      isIdleTrack: true,
    },
  ];
}

export const ALL_CONFIGURABLE_SOURCES: ConfigurableMediaSource[] = [
  'netease',
  'qqmusic',
  'kugou',
  'bilibili_video',
  'bilibili_audio',
  'folia',
];

const VALID_SOURCE_SET = new Set<string>(ALL_CONFIGURABLE_SOURCES);

function sanitizeEnabledSources(raw: unknown): ConfigurableMediaSource[] {
  if (!Array.isArray(raw)) return [...ALL_CONFIGURABLE_SOURCES];
  const unique: ConfigurableMediaSource[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && VALID_SOURCE_SET.has(item)) {
      const s = item as ConfigurableMediaSource;
      if (!unique.includes(s)) unique.push(s);
    }
  }
  return unique.length > 0 ? unique : [...ALL_CONFIGURABLE_SOURCES];
}

export function createDefaultRules(): RequestRuleConfig {
  return {
    commandPrefix: '点歌',
    skipCommand: '切歌',
    withdrawCommand: '撤回',
    pinCommand: '置顶',
    defaultSource: 'auto',
    enabledSources: [...ALL_CONFIGURABLE_SOURCES],
    autoVipFallback: true,
    allowAudienceWebRequest: true,
    allowVideoRequests: true,
    maxQueueSize: 40,
    maxPerUser: 3,
    userCooldownSec: 15,
    maxDurationSec: 600,
    guardPriority: true,
    guardMaxPerUser: 6,
    giftPinThresholdCoin: 5,
    blacklistKeywords: ['广告', '违规测试'],
    allowRequesterSkip: true,
    idleAutoPlay: true,
    danmakuKeywordFilterOnly: true,
    danmakuCaptureKeywords: [],
  };
}

export function createDefaultOverlay(): OverlayConfig {
  return {
    skin: 'glass',
    layoutMode: 'vertical',
    showCover: true,
    showRequester: true,
    showUpcoming: true,
    upcomingCount: 3,
    accentColor: '#e11d48',
    fontScale: 1,
    showVideoInOverlay: false,
  };
}

export function sanitizeRoomCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (cleaned.length >= 3 && cleaned.length <= 32) return cleaned;
  return 'STUDIO-01';
}

function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(passcode, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPasscode(passcode: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(passcode, salt, 32);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

let cachedIdentityPepper: string | null = null;

function getServerIdentityPepper(): string {
  const fromEnv = (process.env.SYNCBEAT_IDENTITY_SALT || '').trim();
  if (fromEnv) return fromEnv;
  if (cachedIdentityPepper) return cachedIdentityPepper;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (IDENTITY_SALT_PATH.startsWith(DATA_DIR + path.sep)) {
      if (fs.existsSync(IDENTITY_SALT_PATH)) {
        const existing = fs.readFileSync(IDENTITY_SALT_PATH, 'utf8').trim();
        if (existing.length >= 32) {
          cachedIdentityPepper = existing;
          return existing;
        }
      }
      const generated = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(IDENTITY_SALT_PATH, generated, { encoding: 'utf8', mode: 0o600 });
      cachedIdentityPepper = generated;
      return generated;
    }
  } catch {
    // Fallback to ephemeral in-memory pepper when filesystem is read-only
  }
  cachedIdentityPepper = crypto.randomBytes(32).toString('hex');
  return cachedIdentityPepper;
}

export function normalizeBilibiliIdentityCode(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

export function validateBilibiliIdentityCode(raw: string): string {
  const normalized = normalizeBilibiliIdentityCode(raw);
  if (normalized.length < 6 || normalized.length > 64) {
    throw new Error('哔哩哔哩直播间身份码长度需在 6～64 位之间');
  }
  if (!/^[A-Z0-9_-]+$/.test(normalized)) {
    throw new Error('身份码仅支持字母、数字、下划线或连字符，请核对后重新粘贴');
  }
  if (/^(.)\1+$/.test(normalized) || normalized === 'STUDIO-01' || normalized === '123456') {
    throw new Error('请粘贴真实的哔哩哔哩直播间身份码，不能使用弱口令或示例编号');
  }
  return normalized;
}

export function deriveIdentityRoomCode(normalizedIdentityCode: string): string {
  const pepper = getServerIdentityPepper();
  const derived = crypto
    .scryptSync(normalizedIdentityCode, `syncbeat-bili-id-v1:${pepper}`, 16)
    .toString('hex')
    .slice(0, 12)
    .toUpperCase();
  return `BL-${derived}`;
}

export class RoomManager {
  private rooms = new Map<string, ActiveRoom>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private lastActiveRoomCode: string | null = null;

  constructor() {
    this.loadPersistedRooms();
  }

  private loadPersistedRooms(): void {
    try {
      const vault = loadEncryptedVault(DATA_DIR);
      if (vault.lastActiveRoomCode) {
        this.lastActiveRoomCode = sanitizeRoomCode(vault.lastActiveRoomCode);
      }
      if (!fs.existsSync(STORE_PATH)) return;
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, PersistedRoomSnapshot>;
      for (const snap of Object.values(parsed)) {
        if (!snap?.roomCode) continue;
        const code = sanitizeRoomCode(snap.roomCode);
        const creds = vault.rooms[code];
        const room = this.createActiveRoom(code, snap.roomName || `直播间 ${code}`, snap, creds);
        this.rooms.set(code, room);
      }
    } catch {
      // start fresh if store is empty or unreadable
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.savePersistedRooms();
    }, 300);
  }

  flushPersist(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.savePersistedRooms();
  }

  private savePersistedRooms(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (!STORE_PATH.startsWith(DATA_DIR + path.sep)) return;
      const out: Record<string, PersistedRoomSnapshot> = {};
      for (const [code, room] of this.rooms.entries()) {
        out[code] = {
          roomCode: code,
          roomName: room.state.roomName,
          hostPasscodeHash: room.secrets.hostPasscodeHash,
          identityCodeHash: room.secrets.identityCodeHash,
          identityBound: room.state.identityBound,
          rules: room.state.rules,
          overlay: room.state.overlay,
          idlePlaylist: room.state.idlePlaylist,
          idleCustomized: room.idleCustomized,
          bilibiliRoomId: room.state.liveBridge.bilibiliRoomId,
          queue: room.state.queue,
          foliaBaseUrl: room.state.foliaBridge.baseUrl,
          foliaEnabled: room.state.foliaBridge.enabled,
          foliaSyncPlayback: room.state.foliaBridge.syncPlaybackToFolia,
        };
      }
      const payload = JSON.stringify(out, null, 2);
      const tmpPath = `${STORE_PATH}.tmp`;
      try {
        fs.writeFileSync(tmpPath, payload, 'utf8');
        fs.renameSync(tmpPath, STORE_PATH);
      } catch {
        fs.writeFileSync(STORE_PATH, payload, 'utf8');
      }

      // Persist sensitive cookies, profiles & hashed host sessions in AES-256-GCM vault
      const now = Date.now();
      const vaultRooms: Record<string, PersistedRoomCredentials> = {};
      for (const [code, room] of this.rooms.entries()) {
        const activeSessions = Array.from(room.secrets.hostSessions.entries())
          .filter(([, exp]) => exp > now)
          .slice(-MAX_HOST_SESSIONS_PER_ROOM)
          .map(([tokenHash, expiresAt]) => ({ tokenHash, expiresAt }));

        const hasAccounts =
          Boolean(room.secrets.bilibiliCookie) ||
          Boolean(room.secrets.neteaseCookie) ||
          Boolean(room.secrets.qqmusicCookie) ||
          Boolean(room.secrets.kugouCookie) ||
          Boolean(room.secrets.foliaToken) ||
          activeSessions.length > 0;

        if (!hasAccounts) continue;

        vaultRooms[code] = {
          bilibiliCookie: room.secrets.bilibiliCookie,
          neteaseCookie: room.secrets.neteaseCookie,
          qqmusicCookie: room.secrets.qqmusicCookie,
          kugouCookie: room.secrets.kugouCookie,
          foliaToken: room.secrets.foliaToken,
          accounts: {
            bilibili: room.secrets.bilibiliCookie ? room.state.accounts.bilibili : undefined,
            netease: room.secrets.neteaseCookie ? room.state.accounts.netease : undefined,
            qqmusic: room.secrets.qqmusicCookie ? room.state.accounts.qqmusic : undefined,
            kugou: room.secrets.kugouCookie ? room.state.accounts.kugou : undefined,
          },
          hostSessions: activeSessions,
        };
      }
      const vaultPayload: PersistedVaultPayload = {
        schemaVersion: 1,
        lastActiveRoomCode: this.lastActiveRoomCode || undefined,
        rooms: vaultRooms,
      };
      saveEncryptedVault(DATA_DIR, vaultPayload);
    } catch {
      // non-fatal on ephemeral container
    }
  }

  private createActiveRoom(
    roomCode: string,
    roomName: string,
    snap?: PersistedRoomSnapshot,
    creds?: PersistedRoomCredentials,
  ): ActiveRoom {
    const emptyAccount: AccountProfile = { loggedIn: false };
    const hasPersistedIdle = Boolean(snap && Array.isArray(snap.idlePlaylist));
    const idleList = hasPersistedIdle ? snap!.idlePlaylist : defaultIdlePlaylist();
    const now = Date.now();

    const restoredSessions = new Map<string, number>();
    if (Array.isArray(creds?.hostSessions)) {
      for (const entry of creds.hostSessions) {
        if (
          entry &&
          typeof entry.tokenHash === 'string' &&
          entry.tokenHash.length === 64 &&
          typeof entry.expiresAt === 'number' &&
          entry.expiresAt > now
        ) {
          restoredSessions.set(entry.tokenHash, entry.expiresAt);
        }
      }
    }

    const restoreAccount = (
      cookie?: string,
      profile?: AccountProfile,
    ): AccountProfile => {
      if (cookie && profile?.loggedIn) {
        return { ...profile, loggedIn: true };
      }
      return { ...emptyAccount };
    };

    const state: RoomState = {
      roomCode,
      roomName,
      hasHostPasscode: Boolean(snap?.hostPasscodeHash || snap?.identityCodeHash),
      identityBound: Boolean(snap?.identityBound || snap?.identityCodeHash),
      playback: {
        currentTrack: null,
        isPlaying: false,
        positionSec: 0,
        updatedAt: now,
        volume: 0.8,
        muted: false,
        preferVideoMode: false,
      },
      queue: snap?.queue || [],
      history: [],
      idlePlaylist: idleList,
      rules: snap?.rules ? { ...createDefaultRules(), ...snap.rules } : createDefaultRules(),
      overlay: snap?.overlay ? { ...createDefaultOverlay(), ...snap.overlay } : createDefaultOverlay(),
      accounts: {
        bilibili: restoreAccount(creds?.bilibiliCookie, creds?.accounts?.bilibili),
        netease: restoreAccount(creds?.neteaseCookie, creds?.accounts?.netease),
        qqmusic: restoreAccount(creds?.qqmusicCookie, creds?.accounts?.qqmusic),
        kugou: restoreAccount(creds?.kugouCookie, creds?.accounts?.kugou),
      },
      foliaBridge: {
        enabled: Boolean(snap?.foliaEnabled),
        connected: false,
        baseUrl: snap?.foliaBaseUrl || DEFAULT_FOLIA_BASE_URL,
        hasToken: Boolean(creds?.foliaToken),
        syncPlaybackToFolia: Boolean(snap?.foliaSyncPlayback),
      },
      liveBridge: {
        bilibiliRoomId: snap?.bilibiliRoomId || '',
        connected: false,
      },
      danmakuLog: [
        {
          id: `sys-${now}`,
          type: 'system',
          username: '系统',
          content: `房间 ${roomCode} 已就绪，支持网易云、QQ音乐、酷狗、B站与 Folia 多音源同步点歌`,
          timestamp: now,
        },
      ],
      devices: [],
    };

    const room: ActiveRoom = {
      state,
      secrets: {
        hostPasscodeHash: snap?.hostPasscodeHash,
        identityCodeHash: snap?.identityCodeHash,
        hostSessions: restoredSessions,
        bilibiliCookie: creds?.bilibiliCookie,
        neteaseCookie: creds?.neteaseCookie,
        qqmusicCookie: creds?.qqmusicCookie,
        kugouCookie: creds?.kugouCookie,
        foliaToken: creds?.foliaToken,
      },
      idleCustomized: Boolean(snap?.idleCustomized),
      clients: new Map(),
      userCooldowns: new Map(),
      liveBridge: new BilibiliLiveBridge({
        onStatus: (status) => {
          room.state.liveBridge = status;
          this.broadcastRoomState(room);
        },
        onDanmaku: (msg) => {
          void this.handleIncomingDanmaku(room, msg.username, msg.content, msg.uid, msg.guardLevel);
        },
        shouldCaptureDanmaku: (content) => this.shouldCaptureDanmaku(room, content),
        onGift: (gift) => {
          this.handleIncomingGift(room, gift.username, gift.uid, gift.giftName, gift.num, gift.totalCoinYuan);
        },
        onSystemLog: (text) => {
          this.pushDanmakuEvent(room, {
            id: `sys-${crypto.randomUUID()}`,
            type: 'system',
            username: '弹幕连接',
            content: text,
            timestamp: Date.now(),
          });
        },
      }),
    };

    return room;
  }

  getOrCreateRoom(rawCode: string, roomName?: string): ActiveRoom {
    const code = sanitizeRoomCode(rawCode);
    const existing = this.rooms.get(code);
    if (existing) return existing;
    const room = this.createActiveRoom(code, roomName || `音律直播间 ${code}`);
    this.rooms.set(code, room);
    this.schedulePersist();
    return room;
  }

  getRoomState(rawCode: string): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    return room.state;
  }

  private redactTrackForPublic(track: MediaTrack): MediaTrack {
    const { requesterUid: _uid, ...safeTrack } = track;
    return safeTrack;
  }

  private redactPlaybackForPublic(playback: RoomState['playback']): RoomState['playback'] {
    return {
      ...playback,
      currentTrack: playback.currentTrack ? this.redactTrackForPublic(playback.currentTrack) : null,
    };
  }

  redactRoomStateForPublic(state: RoomState): RoomState {
    return {
      ...state,
      playback: this.redactPlaybackForPublic(state.playback),
      queue: state.queue.map((t) => this.redactTrackForPublic(t)),
      history: [],
      idlePlaylist: [],
      rules: {
        ...state.rules,
        blacklistKeywords: [],
        danmakuCaptureKeywords: [],
      },
      accounts: {
        bilibili: { loggedIn: false },
        netease: { loggedIn: false },
        qqmusic: { loggedIn: false },
        kugou: { loggedIn: false },
      },
      foliaBridge: {
        enabled: false,
        connected: false,
        baseUrl: '',
        hasToken: false,
        syncPlaybackToFolia: false,
      },
      liveBridge: {
        bilibiliRoomId: '',
        connected: state.liveBridge.connected,
      },
      danmakuLog: [],
      devices: [],
    };
  }

  getScopedRoomState(rawCode: string, includeHostData: boolean): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    return includeHostData ? room.state : this.redactRoomStateForPublic(room.state);
  }

  getProviderAuthContext(rawCode: string): ProviderAuthContext {
    const room = this.getOrCreateRoom(rawCode);
    return {
      bilibili: room.secrets.bilibiliCookie,
      netease: room.secrets.neteaseCookie,
      qqmusic: room.secrets.qqmusicCookie,
      kugou: room.secrets.kugouCookie,
      folia: room.state.foliaBridge.enabled
        ? {
            enabled: true,
            baseUrl: room.state.foliaBridge.baseUrl,
            token: room.secrets.foliaToken,
          }
        : undefined,
    };
  }

  private issueHostToken(room: ActiveRoom): string {
    const token = crypto.randomBytes(24).toString('hex');
    const now = Date.now();
    for (const [h, exp] of room.secrets.hostSessions.entries()) {
      if (exp <= now) room.secrets.hostSessions.delete(h);
    }
    room.secrets.hostSessions.set(hashSessionToken(token), now + HOST_SESSION_TTL_MS);
    while (room.secrets.hostSessions.size > MAX_HOST_SESSIONS_PER_ROOM) {
      const oldestKey = room.secrets.hostSessions.keys().next().value;
      if (oldestKey) room.secrets.hostSessions.delete(oldestKey);
      else break;
    }
    this.lastActiveRoomCode = room.state.roomCode;
    return token;
  }

  getLastActiveRoomCode(): string | null {
    if (this.lastActiveRoomCode && this.rooms.has(this.lastActiveRoomCode)) {
      return this.lastActiveRoomCode;
    }
    return null;
  }

  isAuthorizedHost(rawCode: string, authHeader?: string, cookieToken?: string): boolean {
    const room = this.getOrCreateRoom(rawCode);
    // If room has no host passcode or identity lock configured yet, allow seamless console control
    if (!room.secrets.hostPasscodeHash && !room.secrets.identityCodeHash) return true;

    const candidates: string[] = [];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const bearer = authHeader.slice(7).trim();
      if (bearer) candidates.push(bearer);
    }
    if (cookieToken && cookieToken.trim()) {
      candidates.push(cookieToken.trim());
    }
    if (candidates.length === 0) return false;

    const now = Date.now();
    for (const token of candidates) {
      const tokenHash = hashSessionToken(token);
      const expiresAt = room.secrets.hostSessions.get(tokenHash);
      if (expiresAt && expiresAt > now) {
        return true;
      }
      if (expiresAt && expiresAt <= now) {
        room.secrets.hostSessions.delete(tokenHash);
      }
    }
    return false;
  }

  revokeHostSession(rawCode: string, authHeader?: string, cookieToken?: string): void {
    const code = sanitizeRoomCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) return;
    let changed = false;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const bearer = authHeader.slice(7).trim();
      if (bearer && room.secrets.hostSessions.delete(hashSessionToken(bearer))) {
        changed = true;
      }
    }
    if (cookieToken && cookieToken.trim()) {
      if (room.secrets.hostSessions.delete(hashSessionToken(cookieToken.trim()))) {
        changed = true;
      }
    }
    if (changed) {
      this.flushPersist();
    }
  }

  setHostPasscode(rawCode: string, passcode: string): string {
    const room = this.getOrCreateRoom(rawCode);
    const cleaned = passcode.trim();
    // Rotate sessions whenever host passcode is changed or cleared
    room.secrets.hostSessions.clear();
    if (!cleaned) {
      room.secrets.hostPasscodeHash = undefined;
      room.state.hasHostPasscode = Boolean(room.secrets.identityCodeHash);
      const token = room.secrets.identityCodeHash ? this.issueHostToken(room) : '';
      if (room.state.hasHostPasscode) {
        for (const client of room.clients.values()) {
          client.isPrivileged = false;
        }
      }
      this.flushPersist();
      this.broadcastRoomState(room);
      return token;
    }
    room.secrets.hostPasscodeHash = hashPasscode(cleaned);
    room.state.hasHostPasscode = true;
    for (const client of room.clients.values()) {
      client.isPrivileged = false;
    }
    const token = this.issueHostToken(room);
    this.flushPersist();
    this.broadcastRoomState(room);
    return token;
  }

  verifyHostPasscode(rawCode: string, passcode: string): string | null {
    const room = this.getOrCreateRoom(rawCode);
    if (!room.secrets.hostPasscodeHash && !room.secrets.identityCodeHash) {
      const token = this.issueHostToken(room);
      this.flushPersist();
      return token;
    }
    const matchedPasscode =
      Boolean(room.secrets.hostPasscodeHash) &&
      verifyPasscode(passcode, room.secrets.hostPasscodeHash!);
    const matchedIdentity =
      Boolean(room.secrets.identityCodeHash) &&
      verifyPasscode(normalizeBilibiliIdentityCode(passcode), room.secrets.identityCodeHash!);

    if (!matchedPasscode && !matchedIdentity) {
      return null;
    }
    const token = this.issueHostToken(room);
    this.flushPersist();
    return token;
  }

  bindBilibiliIdentityCode(
    rawIdentityCode: string,
    sourceRoomCode?: string,
    sourceAuthHeader?: string,
    sourceCookieToken?: string,
  ): {
    roomCode: string;
    token: string;
    isNewRoom: boolean;
    migrated: boolean;
    state: RoomState;
  } {
    const normalized = validateBilibiliIdentityCode(rawIdentityCode);
    const derivedCode = deriveIdentityRoomCode(normalized);
    const existing = this.rooms.get(derivedCode);

    if (existing) {
      if (
        existing.secrets.identityCodeHash &&
        !verifyPasscode(normalized, existing.secrets.identityCodeHash)
      ) {
        throw new Error('身份码校验未通过，请核对后重试');
      }
      if (!existing.secrets.identityCodeHash) {
        existing.secrets.identityCodeHash = hashPasscode(normalized);
        existing.state.identityBound = true;
        existing.state.hasHostPasscode = true;
      }
      const token = this.issueHostToken(existing);
      this.flushPersist();
      return {
        roomCode: derivedCode,
        token,
        isNewRoom: false,
        migrated: false,
        state: existing.state,
      };
    }

    const room = this.createActiveRoom(derivedCode, `B站专属直播台 ${derivedCode.slice(-6)}`);
    room.secrets.identityCodeHash = hashPasscode(normalized);
    room.state.identityBound = true;
    room.state.hasHostPasscode = true;

    let migrated = false;
    if (sourceRoomCode) {
      const cleanSource = sanitizeRoomCode(sourceRoomCode);
      const sourceRoom = this.rooms.get(cleanSource);
      if (
        sourceRoom &&
        cleanSource !== derivedCode &&
        !sourceRoom.state.identityBound &&
        this.isAuthorizedHost(cleanSource, sourceAuthHeader, sourceCookieToken)
      ) {
        room.state.rules = { ...createDefaultRules(), ...sourceRoom.state.rules };
        room.state.overlay = { ...createDefaultOverlay(), ...sourceRoom.state.overlay };
        if (sourceRoom.idleCustomized && sourceRoom.state.idlePlaylist.length > 0) {
          room.state.idlePlaylist = [...sourceRoom.state.idlePlaylist];
          room.idleCustomized = true;
        }
        if (sourceRoom.state.liveBridge.bilibiliRoomId) {
          room.state.liveBridge.bilibiliRoomId = sourceRoom.state.liveBridge.bilibiliRoomId;
        }
        if (sourceRoom.secrets.bilibiliCookie && sourceRoom.state.accounts.bilibili.loggedIn) {
          room.secrets.bilibiliCookie = sourceRoom.secrets.bilibiliCookie;
          room.state.accounts.bilibili = { ...sourceRoom.state.accounts.bilibili };
          sourceRoom.secrets.bilibiliCookie = undefined;
          sourceRoom.state.accounts.bilibili = { loggedIn: false };
        }
        if (sourceRoom.secrets.neteaseCookie && sourceRoom.state.accounts.netease.loggedIn) {
          room.secrets.neteaseCookie = sourceRoom.secrets.neteaseCookie;
          room.state.accounts.netease = { ...sourceRoom.state.accounts.netease };
          sourceRoom.secrets.neteaseCookie = undefined;
          sourceRoom.state.accounts.netease = { loggedIn: false };
        }
        if (sourceRoom.secrets.qqmusicCookie && sourceRoom.state.accounts.qqmusic.loggedIn) {
          room.secrets.qqmusicCookie = sourceRoom.secrets.qqmusicCookie;
          room.state.accounts.qqmusic = { ...sourceRoom.state.accounts.qqmusic };
          sourceRoom.secrets.qqmusicCookie = undefined;
          sourceRoom.state.accounts.qqmusic = { loggedIn: false };
        }
        if (sourceRoom.secrets.kugouCookie && sourceRoom.state.accounts.kugou.loggedIn) {
          room.secrets.kugouCookie = sourceRoom.secrets.kugouCookie;
          room.state.accounts.kugou = { ...sourceRoom.state.accounts.kugou };
          sourceRoom.secrets.kugouCookie = undefined;
          sourceRoom.state.accounts.kugou = { loggedIn: false };
        }
        if (sourceRoom.secrets.foliaToken) {
          room.secrets.foliaToken = sourceRoom.secrets.foliaToken;
          room.state.foliaBridge = { ...sourceRoom.state.foliaBridge };
          sourceRoom.secrets.foliaToken = undefined;
        }
        migrated = true;
      }
    }

    this.rooms.set(derivedCode, room);
    const token = this.issueHostToken(room);
    this.flushPersist();

    return {
      roomCode: derivedCode,
      token,
      isNewRoom: true,
      migrated,
      state: room.state,
    };
  }

  registerClient(
    rawCode: string,
    ws: WebSocket,
    role: ClientRole,
    label?: string,
    isPrivileged = false,
  ): string {
    const room = this.getOrCreateRoom(rawCode);
    const clientId = crypto.randomUUID();
    const roleLabelMap: Record<ClientRole, string> = {
      console: '主控台',
      remote: '副屏遥控',
      overlay: 'OBS组件',
      request: '观众点歌',
    };
    const device: ConnectedDevice = {
      clientId,
      role,
      label: label || roleLabelMap[role],
      connectedAt: Date.now(),
    };
    const privileged = Boolean(isPrivileged && (role === 'console' || role === 'remote'));
    room.clients.set(clientId, { ws, device, isPrivileged: privileged });
    room.state.devices = Array.from(room.clients.values()).map((c) => c.device);

    // Send scoped initial state based on client role & host authorization
    this.safeSend(ws, {
      type: 'room:state',
      payload: privileged ? room.state : this.redactRoomStateForPublic(room.state),
    });
    // Notify privileged host consoles of updated device list only
    this.broadcast(room, { type: 'devices:update', payload: room.state.devices }, true);
    return clientId;
  }

  setClientPrivilege(rawCode: string, clientId: string, isPrivileged: boolean): void {
    const code = sanitizeRoomCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) return;
    const client = room.clients.get(clientId);
    if (!client) return;
    const canBePrivileged = client.device.role === 'console' || client.device.role === 'remote';
    const nextPrivileged = Boolean(isPrivileged && canBePrivileged);
    client.isPrivileged = nextPrivileged;
    this.safeSend(client.ws, {
      type: 'room:state',
      payload: nextPrivileged ? room.state : this.redactRoomStateForPublic(room.state),
    });
  }

  unregisterClient(rawCode: string, clientId: string): void {
    const code = sanitizeRoomCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) return;
    room.clients.delete(clientId);
    room.state.devices = Array.from(room.clients.values()).map((c) => c.device);
    this.broadcast(room, { type: 'devices:update', payload: room.state.devices }, true);
  }

  private safeSend(ws: WebSocket, msg: unknown): void {
    if (ws.readyState === 1) {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        // ignore closed socket
      }
    }
  }

  private broadcast(room: ActiveRoom, msg: unknown, privilegedOnly = false): void {
    const serialized = JSON.stringify(msg);
    for (const { ws, isPrivileged } of room.clients.values()) {
      if (privilegedOnly && !isPrivileged) continue;
      if (ws.readyState === 1) {
        try {
          ws.send(serialized);
        } catch {
          // ignore
        }
      }
    }
  }

  private broadcastQueueUpdate(room: ActiveRoom): void {
    let fullSerialized: string | null = null;
    let publicSerialized: string | null = null;
    for (const { ws, isPrivileged } of room.clients.values()) {
      if (ws.readyState !== 1) continue;
      try {
        if (isPrivileged) {
          fullSerialized ??= JSON.stringify({ type: 'queue:update', payload: room.state.queue });
          ws.send(fullSerialized);
        } else {
          publicSerialized ??= JSON.stringify({
            type: 'queue:update',
            payload: room.state.queue.map((t) => this.redactTrackForPublic(t)),
          });
          ws.send(publicSerialized);
        }
      } catch {
        // ignore
      }
    }
  }

  private broadcastPlaybackUpdate(room: ActiveRoom): void {
    let fullSerialized: string | null = null;
    let publicSerialized: string | null = null;
    for (const { ws, isPrivileged } of room.clients.values()) {
      if (ws.readyState !== 1) continue;
      try {
        if (isPrivileged) {
          fullSerialized ??= JSON.stringify({
            type: 'playback:update',
            payload: room.state.playback,
          });
          ws.send(fullSerialized);
        } else {
          publicSerialized ??= JSON.stringify({
            type: 'playback:update',
            payload: this.redactPlaybackForPublic(room.state.playback),
          });
          ws.send(publicSerialized);
        }
      } catch {
        // ignore
      }
    }
  }

  broadcastRoomState(room: ActiveRoom): void {
    let fullSerialized: string | null = null;
    let publicSerialized: string | null = null;
    for (const { ws, isPrivileged } of room.clients.values()) {
      if (ws.readyState !== 1) continue;
      try {
        if (isPrivileged) {
          fullSerialized ??= JSON.stringify({ type: 'room:state', payload: room.state });
          ws.send(fullSerialized);
        } else {
          publicSerialized ??= JSON.stringify({
            type: 'room:state',
            payload: this.redactRoomStateForPublic(room.state),
          });
          ws.send(publicSerialized);
        }
      } catch {
        // ignore
      }
    }
  }

  private pushDanmakuEvent(room: ActiveRoom, item: DanmakuEventItem): void {
    room.state.danmakuLog = [item, ...room.state.danmakuLog].slice(0, 80);
    this.broadcast(room, { type: 'danmaku:event', payload: item }, true);
  }

  setBilibiliSession(rawCode: string, cookieString: string, profile: AccountProfile): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    room.secrets.bilibiliCookie = cookieString;
    room.state.accounts.bilibili = profile;
    this.lastActiveRoomCode = room.state.roomCode;
    this.flushPersist();
    this.pushDanmakuEvent(room, {
      id: `acc-${crypto.randomUUID()}`,
      type: 'system',
      username: '账号中心',
      content: `B站账号已登录：${profile.nickname}（${profile.vipLabel || '已验证'}）`,
      timestamp: Date.now(),
    });
    this.broadcastRoomState(room);
    return room.state;
  }

  clearBilibiliSession(rawCode: string): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    room.secrets.bilibiliCookie = undefined;
    room.state.accounts.bilibili = { loggedIn: false };
    this.flushPersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  setNetEaseSession(rawCode: string, cookieString: string, profile: AccountProfile): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    room.secrets.neteaseCookie = cookieString;
    room.state.accounts.netease = profile;
    this.lastActiveRoomCode = room.state.roomCode;
    this.flushPersist();
    this.pushDanmakuEvent(room, {
      id: `acc-${crypto.randomUUID()}`,
      type: 'system',
      username: '账号中心',
      content: `网易云账号已绑定：${profile.nickname}（${profile.vipLabel || '已验证'}）`,
      timestamp: Date.now(),
    });
    this.broadcastRoomState(room);
    return room.state;
  }

  clearNetEaseSession(rawCode: string): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    room.secrets.neteaseCookie = undefined;
    room.state.accounts.netease = { loggedIn: false };
    this.flushPersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  setQQMusicSession(rawCode: string, cookieString: string, profile: AccountProfile): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    room.secrets.qqmusicCookie = cookieString;
    room.state.accounts.qqmusic = profile;
    this.lastActiveRoomCode = room.state.roomCode;
    this.flushPersist();
    this.pushDanmakuEvent(room, {
      id: `acc-${crypto.randomUUID()}`,
      type: 'system',
      username: '账号中心',
      content: `QQ音乐账号已绑定：${profile.nickname}（${profile.vipLabel || '已验证'}）`,
      timestamp: Date.now(),
    });
    this.broadcastRoomState(room);
    return room.state;
  }

  clearQQMusicSession(rawCode: string): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    room.secrets.qqmusicCookie = undefined;
    room.state.accounts.qqmusic = { loggedIn: false };
    this.flushPersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  setKugouSession(rawCode: string, cookieString: string, profile: AccountProfile): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    room.secrets.kugouCookie = cookieString;
    room.state.accounts.kugou = profile;
    this.lastActiveRoomCode = room.state.roomCode;
    this.flushPersist();
    this.pushDanmakuEvent(room, {
      id: `acc-${crypto.randomUUID()}`,
      type: 'system',
      username: '账号中心',
      content: `酷狗音乐账号已绑定：${profile.nickname}（${profile.vipLabel || '已验证'}）`,
      timestamp: Date.now(),
    });
    this.broadcastRoomState(room);
    return room.state;
  }

  clearKugouSession(rawCode: string): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    room.secrets.kugouCookie = undefined;
    room.state.accounts.kugou = { loggedIn: false };
    this.flushPersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  async configureFoliaBridge(
    rawCode: string,
    cfg: {
      enabled?: boolean;
      baseUrl?: string;
      token?: string;
      clearToken?: boolean;
      syncPlaybackToFolia?: boolean;
    },
  ): Promise<RoomState> {
    const room = this.getOrCreateRoom(rawCode);
    const nextBaseUrl = cfg.baseUrl !== undefined ? cfg.baseUrl : room.state.foliaBridge.baseUrl;
    const validated = validateFoliaBaseUrl(nextBaseUrl);
    if (!validated.ok || !validated.url) {
      throw new Error(validated.error || 'Folia Stage 地址无效');
    }

    if (cfg.clearToken) {
      room.secrets.foliaToken = undefined;
    } else if (typeof cfg.token === 'string' && cfg.token.trim()) {
      room.secrets.foliaToken = cfg.token.trim().slice(0, 512);
    }

    const enabled = typeof cfg.enabled === 'boolean' ? cfg.enabled : room.state.foliaBridge.enabled;
    const syncPlayback =
      typeof cfg.syncPlaybackToFolia === 'boolean'
        ? cfg.syncPlaybackToFolia
        : room.state.foliaBridge.syncPlaybackToFolia;

    room.state.foliaBridge = {
      ...room.state.foliaBridge,
      enabled,
      baseUrl: validated.url,
      hasToken: Boolean(room.secrets.foliaToken),
      syncPlaybackToFolia: syncPlayback,
    };

    if (enabled) {
      const check = await checkFoliaStageConnection(validated.url, room.secrets.foliaToken);
      room.state.foliaBridge.connected = check.connected;
      room.state.foliaBridge.currentFoliaTitle = check.currentFoliaTitle;
      room.state.foliaBridge.statusMessage = check.statusMessage;
    } else {
      room.state.foliaBridge.connected = false;
      room.state.foliaBridge.currentFoliaTitle = undefined;
      room.state.foliaBridge.statusMessage = 'Folia Stage 联动已停用';
    }

    this.flushPersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  async testFoliaBridge(rawCode: string): Promise<RoomState> {
    const room = this.getOrCreateRoom(rawCode);
    const check = await checkFoliaStageConnection(
      room.state.foliaBridge.baseUrl,
      room.secrets.foliaToken,
    );
    room.state.foliaBridge = {
      ...room.state.foliaBridge,
      connected: check.connected,
      currentFoliaTitle: check.currentFoliaTitle,
      statusMessage: check.statusMessage,
    };
    this.broadcastRoomState(room);
    return room.state;
  }

  async connectBilibiliLive(rawCode: string, bilibiliRoomId: string): Promise<RoomState> {
    const room = this.getOrCreateRoom(rawCode);
    const status = await room.liveBridge.connect(
      bilibiliRoomId,
      room.secrets.bilibiliCookie,
      room.state.accounts.bilibili.uid,
    );
    room.state.liveBridge = status;
    this.schedulePersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  disconnectBilibiliLive(rawCode: string): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    room.liveBridge.disconnect();
    this.broadcastRoomState(room);
    return room.state;
  }

  async enqueueTrack(
    rawCode: string,
    item: SearchResultItem,
    requester: {
      name: string;
      uid?: string;
      guardLevel?: GuardLevel;
      bypassRules?: boolean;
      pin?: boolean;
    },
  ): Promise<{ ok: boolean; message: string; track?: MediaTrack }> {
    const room = this.getOrCreateRoom(rawCode);
    const rules = room.state.rules;
    const isGuard = (requester.guardLevel || 0) > 0;

    if (!requester.bypassRules) {
      // Queue capacity check
      if (room.state.queue.length >= rules.maxQueueSize) {
        return { ok: false, message: `待播队列已满（上限 ${rules.maxQueueSize} 首）` };
      }

      // Video allowed check
      if (!rules.allowVideoRequests && item.mediaKind === 'video' && item.source === 'bilibili_video') {
        // Still allow audio extraction from Bilibili video, only block pure video flag
      }

      // Blacklist check
      const haystack = `${item.title} ${item.artist}`.toLowerCase();
      const matchedBad = rules.blacklistKeywords.find(
        (kw) => kw.trim() && haystack.includes(kw.trim().toLowerCase()),
      );
      if (matchedBad) {
        return { ok: false, message: `歌曲命中屏蔽词「${matchedBad}」，无法加入队列` };
      }

      // Duration check
      if (rules.maxDurationSec > 0 && item.durationSec > rules.maxDurationSec) {
        return {
          ok: false,
          message: `歌曲时长超出限制（上限 ${Math.round(rules.maxDurationSec / 60)} 分钟）`,
        };
      }

      // Duplicate check: allow requesting the currently playing song so it replays after finishing,
      // but still prevent duplicate entries already waiting in the queue
      const duplicateInQueue = room.state.queue.some(
        (t) => t.sourceId === item.sourceId && t.source === item.source,
      );
      if (duplicateInQueue) {
        return { ok: false, message: `《${item.title}》已在待播队列中` };
      }

      // Per-user limit check
      const userKey = requester.uid || requester.name;
      const userLimit = isGuard && rules.guardPriority ? rules.guardMaxPerUser : rules.maxPerUser;
      const existingCount = room.state.queue.filter(
        (t) => (t.requesterUid || t.requesterName) === userKey,
      ).length;
      if (existingCount >= userLimit) {
        return { ok: false, message: `${requester.name} 待播歌曲已达上限（${userLimit} 首）` };
      }

      // Cooldown check (skip cooldown for guards if guardPriority)
      if (!isGuard || !rules.guardPriority) {
        const lastAt = room.userCooldowns.get(userKey) || 0;
        const elapsed = (Date.now() - lastAt) / 1000;
        if (elapsed < rules.userCooldownSec) {
          const wait = Math.ceil(rules.userCooldownSec - elapsed);
          return { ok: false, message: `点歌冷却中，请 ${wait} 秒后再试` };
        }
        room.userCooldowns.set(userKey, Date.now());
      }
    }

    const track: MediaTrack = {
      id: crypto.randomUUID(),
      sourceId: item.sourceId,
      extraId: item.extraId,
      bvid: item.bvid,
      cid: item.cid,
      source: item.source,
      mediaKind: item.mediaKind,
      title: item.title,
      artist: item.artist,
      album: item.album,
      coverUrl: item.coverUrl,
      durationSec: item.durationSec,
      requesterName: requester.name || '主播',
      requesterUid: requester.uid,
      guardLevel: requester.guardLevel || 0,
      pinned: Boolean(requester.pin || (isGuard && rules.guardPriority)),
      addedAt: Date.now(),
      directUrl: item.directUrl,
      embedUrl: item.embedUrl,
    };

    if (track.pinned) {
      // Insert after existing pinned tracks
      let insertIdx = 0;
      while (insertIdx < room.state.queue.length && room.state.queue[insertIdx].pinned) {
        insertIdx++;
      }
      room.state.queue.splice(insertIdx, 0, track);
    } else {
      room.state.queue.push(track);
    }

    this.schedulePersist();

    const current = room.state.playback.currentTrack;
    const isSameAsPlaying = Boolean(
      current &&
        !current.isIdleTrack &&
        current.sourceId === track.sourceId &&
        current.source === track.source,
    );

    // Auto-start if nothing is playing or an idle track is playing
    if (!current || current.isIdleTrack) {
      await this.playNext(rawCode);
    } else {
      this.broadcastQueueUpdate(room);
    }

    return {
      ok: true,
      message: track.pinned
        ? isSameAsPlaying
          ? `已置顶加入队列：《${track.title}》（当前曲目播完后再次播放）`
          : `已置顶加入队列：《${track.title}》`
        : isSameAsPlaying
          ? `已加入点歌队列：《${track.title}》（当前曲目播完后再次播放）`
          : `已加入点歌队列：《${track.title}》`,
      track,
    };
  }

  async playNext(rawCode: string): Promise<RoomState> {
    const room = this.getOrCreateRoom(rawCode);

    if (room.state.playback.currentTrack && !room.state.playback.currentTrack.isIdleTrack) {
      room.state.history = [room.state.playback.currentTrack, ...room.state.history].slice(0, 40);
    }

    let nextTrack = room.state.queue.shift() || null;

    if (!nextTrack && room.state.rules.idleAutoPlay && room.state.idlePlaylist.length > 0) {
      // Rotate idle playlist
      const nextIdle = room.state.idlePlaylist.shift()!;
      room.state.idlePlaylist.push(nextIdle);
      nextTrack = { ...nextIdle, id: `idle-${Date.now()}`, isIdleTrack: true };
    }

    if (!nextTrack) {
      room.state.playback = {
        ...room.state.playback,
        currentTrack: null,
        isPlaying: false,
        positionSec: 0,
        updatedAt: Date.now(),
        resolvedStreamUrl: undefined,
        resolvedEmbedUrl: undefined,
        streamWarning: undefined,
      };
      this.schedulePersist();
      this.broadcastRoomState(room);
      return room.state;
    }

    await this.activateTrack(room, nextTrack);
    return room.state;
  }

  async playTrackNow(rawCode: string, trackId: string): Promise<RoomState> {
    const room = this.getOrCreateRoom(rawCode);
    const idx = room.state.queue.findIndex((t) => t.id === trackId);
    if (idx === -1) return room.state;
    const [picked] = room.state.queue.splice(idx, 1);
    if (room.state.playback.currentTrack && !room.state.playback.currentTrack.isIdleTrack) {
      room.state.history = [room.state.playback.currentTrack, ...room.state.history].slice(0, 40);
    }
    await this.activateTrack(room, picked);
    return room.state;
  }

  private async activateTrack(room: ActiveRoom, track: MediaTrack): Promise<void> {
    const authCtx = this.getProviderAuthContext(room.state.roomCode);
    const resolved = await resolveTrackPlayback(
      track,
      room.state.playback.preferVideoMode,
      room.state.rules.autoVipFallback,
      authCtx,
    );

    if (resolved.fallbackBvid) {
      track.isVipFallback = true;
      track.bvid = resolved.fallbackBvid;
      track.fallbackNote = `自动匹配 B站 ${resolved.fallbackBvid}`;
    }

    // Optional Folia Stage dual-screen lyrics/playback mirror for non-Folia sources
    if (
      room.state.foliaBridge.enabled &&
      room.state.foliaBridge.syncPlaybackToFolia &&
      track.source !== 'folia'
    ) {
      void triggerFoliaStagePlay(
        track,
        room.state.foliaBridge.baseUrl,
        room.secrets.foliaToken,
      )
        .then((syncRes) => {
          room.state.foliaBridge.connected = syncRes.ok;
          room.state.foliaBridge.statusMessage = syncRes.message;
        })
        .catch(() => {});
    }

    room.state.playback = {
      ...room.state.playback,
      currentTrack: track,
      isPlaying: true,
      positionSec: 0,
      updatedAt: Date.now(),
      resolvedStreamUrl: resolved.streamUrl,
      resolvedMediaKind: resolved.mediaKind,
      resolvedEmbedUrl: resolved.embedUrl,
      streamWarning: resolved.warning,
    };

    this.schedulePersist();
    this.broadcastRoomState(room);
  }

  async updatePlayback(
    rawCode: string,
    patch: Partial<{
      isPlaying: boolean;
      positionSec: number;
      volume: number;
      muted: boolean;
      preferVideoMode: boolean;
    }>,
  ): Promise<RoomState> {
    const room = this.getOrCreateRoom(rawCode);
    const modeChanged =
      typeof patch.preferVideoMode === 'boolean' &&
      patch.preferVideoMode !== room.state.playback.preferVideoMode;
    const playStateChanged =
      typeof patch.isPlaying === 'boolean' &&
      patch.isPlaying !== room.state.playback.isPlaying;

    room.state.playback = {
      ...room.state.playback,
      ...(typeof patch.isPlaying === 'boolean' ? { isPlaying: patch.isPlaying } : {}),
      ...(typeof patch.positionSec === 'number'
        ? { positionSec: Math.max(0, patch.positionSec) }
        : {}),
      ...(typeof patch.volume === 'number'
        ? { volume: Math.min(1, Math.max(0, patch.volume)) }
        : {}),
      ...(typeof patch.muted === 'boolean' ? { muted: patch.muted } : {}),
      ...(typeof patch.preferVideoMode === 'boolean'
        ? { preferVideoMode: patch.preferVideoMode }
        : {}),
      updatedAt: Date.now(),
    };

    // Re-resolve current track if user switched between Audio and Video mode
    if (modeChanged && room.state.playback.currentTrack) {
      const current = room.state.playback.currentTrack;
      const resolved = await resolveTrackPlayback(
        current,
        room.state.playback.preferVideoMode,
        room.state.rules.autoVipFallback,
        this.getProviderAuthContext(room.state.roomCode),
      );
      if (resolved.fallbackBvid) {
        current.isVipFallback = true;
        current.bvid = resolved.fallbackBvid;
        current.fallbackNote = `自动匹配 B站 ${resolved.fallbackBvid}`;
      }
      room.state.playback.resolvedStreamUrl = resolved.streamUrl;
      room.state.playback.resolvedMediaKind = resolved.mediaKind;
      room.state.playback.resolvedEmbedUrl = resolved.embedUrl;
      room.state.playback.streamWarning = resolved.warning;
    }

    // Mirror play/pause to Folia Stage when active
    if (
      playStateChanged &&
      room.state.foliaBridge.enabled &&
      (room.state.foliaBridge.syncPlaybackToFolia ||
        room.state.playback.currentTrack?.source === 'folia')
    ) {
      void sendFoliaStageControl(
        room.state.playback.isPlaying ? 'play' : 'pause',
        room.state.foliaBridge.baseUrl,
        room.secrets.foliaToken,
      ).catch(() => {});
    }

    this.broadcastPlaybackUpdate(room);
    return room.state;
  }

  async fallbackCurrentTrackToBilibili(
    rawCode: string,
    trackId?: string,
  ): Promise<{ ok: boolean; state: RoomState }> {
    const room = this.getOrCreateRoom(rawCode);
    const current = room.state.playback.currentTrack;
    if (
      !current ||
      (trackId && current.id !== trackId) ||
      !room.state.rules.autoVipFallback ||
      current.source === 'bilibili_video' ||
      current.isVipFallback
    ) {
      return { ok: false, state: room.state };
    }

    const authCtx = this.getProviderAuthContext(room.state.roomCode);
    const fallback = await resolveBilibiliFallbackForTrack(
      current,
      room.state.playback.preferVideoMode,
      authCtx.bilibili,
      '原音源播放流加载失败',
    );

    if (!fallback) {
      return { ok: false, state: room.state };
    }

    current.isVipFallback = true;
    if (fallback.fallbackBvid) {
      current.bvid = fallback.fallbackBvid;
      current.fallbackNote = `自动匹配 B站 ${fallback.fallbackBvid}`;
    }

    room.state.playback = {
      ...room.state.playback,
      currentTrack: current,
      isPlaying: true,
      positionSec: 0,
      updatedAt: Date.now(),
      resolvedStreamUrl: fallback.streamUrl,
      resolvedMediaKind: fallback.mediaKind,
      resolvedEmbedUrl: fallback.embedUrl,
      streamWarning: fallback.warning,
    };

    this.schedulePersist();
    this.broadcastRoomState(room);
    return { ok: true, state: room.state };
  }

  mutateQueue(
    rawCode: string,
    action: 'pin' | 'remove' | 'moveUp' | 'moveDown' | 'clear',
    trackId?: string,
  ): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    const q = room.state.queue;

    if (action === 'clear') {
      room.state.queue = [];
    } else if (trackId) {
      const idx = q.findIndex((t) => t.id === trackId);
      if (idx !== -1) {
        if (action === 'remove') {
          q.splice(idx, 1);
        } else if (action === 'pin') {
          const [item] = q.splice(idx, 1);
          item.pinned = true;
          q.unshift(item);
        } else if (action === 'moveUp' && idx > 0) {
          [q[idx - 1], q[idx]] = [q[idx], q[idx - 1]];
        } else if (action === 'moveDown' && idx < q.length - 1) {
          [q[idx + 1], q[idx]] = [q[idx], q[idx + 1]];
        }
      }
    }

    this.schedulePersist();
    this.broadcastQueueUpdate(room);
    return room.state;
  }

  getEnabledSources(rawCode: string): ConfigurableMediaSource[] {
    const room = this.getOrCreateRoom(rawCode);
    return sanitizeEnabledSources(room.state.rules.enabledSources);
  }

  updateRules(rawCode: string, patch: Partial<RequestRuleConfig>): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    const nextPatch: Partial<RequestRuleConfig> = { ...patch };
    if (nextPatch.enabledSources !== undefined) {
      nextPatch.enabledSources = sanitizeEnabledSources(nextPatch.enabledSources);
    }
    const merged: RequestRuleConfig = { ...room.state.rules, ...nextPatch };
    merged.enabledSources = sanitizeEnabledSources(merged.enabledSources);
    if (
      merged.defaultSource !== 'auto' &&
      !merged.enabledSources.includes(merged.defaultSource)
    ) {
      merged.defaultSource = 'auto';
    }
    room.state.rules = merged;
    this.schedulePersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  updateOverlay(rawCode: string, patch: Partial<OverlayConfig>): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    const nextPatch: Partial<OverlayConfig> = { ...patch };
    if (nextPatch.layoutMode !== undefined) {
      nextPatch.layoutMode = nextPatch.layoutMode === 'horizontal' ? 'horizontal' : 'vertical';
    }
    const targetMode = nextPatch.layoutMode || room.state.overlay.layoutMode || 'vertical';
    const limits = GLOBAL_OVERLAY_LIMITS[targetMode];
    if (nextPatch.customSizeEnabled !== undefined) {
      nextPatch.customSizeEnabled = Boolean(nextPatch.customSizeEnabled);
    }
    if (nextPatch.customWidth !== undefined) {
      nextPatch.customWidth = clampInt(Number(nextPatch.customWidth), limits.minWidth, limits.maxWidth);
    }
    if (nextPatch.customHeight !== undefined) {
      nextPatch.customHeight = clampInt(Number(nextPatch.customHeight), limits.minHeight, limits.maxHeight);
    }
    room.state.overlay = { ...room.state.overlay, ...nextPatch };
    this.schedulePersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  updateRoomMeta(rawCode: string, roomName: string): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    if (roomName.trim()) {
      room.state.roomName = roomName.trim().slice(0, 48);
      this.schedulePersist();
      this.broadcastRoomState(room);
    }
    return room.state;
  }

  addIdleTrack(rawCode: string, item: SearchResultItem): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    const track: MediaTrack = {
      id: `idle-${crypto.randomUUID()}`,
      sourceId: item.sourceId,
      extraId: item.extraId,
      bvid: item.bvid,
      cid: item.cid,
      source: item.source,
      mediaKind: item.mediaKind,
      title: item.title,
      artist: item.artist,
      coverUrl: item.coverUrl,
      durationSec: item.durationSec,
      requesterName: '空闲歌单',
      addedAt: Date.now(),
      isIdleTrack: true,
      directUrl: item.directUrl,
      embedUrl: item.embedUrl,
    };
    room.state.idlePlaylist.push(track);
    room.idleCustomized = true;
    this.flushPersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  importIdleTracks(
    rawCode: string,
    items: SearchResultItem[],
    mode: 'append' | 'replace' = 'append',
  ): {
    state: RoomState;
    addedCount: number;
    skippedDuplicates: number;
    truncatedCount: number;
  } {
    const MAX_IDLE_TRACKS = 100;
    const room = this.getOrCreateRoom(rawCode);
    const baseList: MediaTrack[] = mode === 'replace' ? [] : [...room.state.idlePlaylist];
    const seen = new Set<string>(baseList.map((t) => `${t.source}:${t.sourceId}`));

    let addedCount = 0;
    let skippedDuplicates = 0;
    let truncatedCount = 0;
    const now = Date.now();

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      if (!item?.sourceId || !item?.title) continue;
      const key = `${item.source}:${item.sourceId}`;
      if (seen.has(key)) {
        skippedDuplicates += 1;
        continue;
      }
      if (baseList.length >= MAX_IDLE_TRACKS) {
        truncatedCount += 1;
        continue;
      }
      seen.add(key);
      baseList.push({
        id: `idle-${crypto.randomUUID()}`,
        sourceId: String(item.sourceId),
        extraId: item.extraId,
        bvid: item.bvid,
        cid: item.cid,
        source: item.source,
        mediaKind: item.mediaKind === 'video' ? 'video' : 'audio',
        title: String(item.title).slice(0, 120),
        artist: String(item.artist || '未知歌手').slice(0, 80),
        album: item.album ? String(item.album).slice(0, 80) : undefined,
        coverUrl: typeof item.coverUrl === 'string' ? item.coverUrl : '',
        durationSec:
          typeof item.durationSec === 'number' && Number.isFinite(item.durationSec)
            ? Math.max(0, Math.round(item.durationSec))
            : 0,
        requesterName: '空闲歌单',
        addedAt: now + idx,
        isIdleTrack: true,
        directUrl: item.directUrl,
        embedUrl: item.embedUrl,
      });
      addedCount += 1;
    }

    room.state.idlePlaylist = baseList;
    room.idleCustomized = true;
    this.flushPersist();
    this.broadcastRoomState(room);
    return {
      state: room.state,
      addedCount,
      skippedDuplicates,
      truncatedCount,
    };
  }

  removeIdleTrack(rawCode: string, trackId: string): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    room.state.idlePlaylist = room.state.idlePlaylist.filter((t) => t.id !== trackId);
    room.idleCustomized = true;
    this.flushPersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  mutateIdlePlaylist(
    rawCode: string,
    action: 'moveUp' | 'moveDown' | 'moveToTop' | 'reorder' | 'shuffle',
    payload?: { trackId?: string; fromIndex?: number; toIndex?: number },
  ): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    const list = room.state.idlePlaylist;

    if (action === 'shuffle') {
      if (list.length > 1) {
        const beforeOrder = list.map((t) => t.id).join(',');
        for (let i = list.length - 1; i > 0; i--) {
          const j = crypto.randomInt(i + 1);
          [list[i], list[j]] = [list[j], list[i]];
        }
        if (list.map((t) => t.id).join(',') === beforeOrder) {
          [list[0], list[1]] = [list[1], list[0]];
        }
      }
    } else if (action === 'reorder') {
      const from = payload?.fromIndex;
      const to = payload?.toIndex;
      if (
        typeof from === 'number' &&
        typeof to === 'number' &&
        Number.isInteger(from) &&
        Number.isInteger(to) &&
        from >= 0 &&
        from < list.length &&
        to >= 0 &&
        to < list.length &&
        from !== to
      ) {
        const [moved] = list.splice(from, 1);
        list.splice(to, 0, moved);
      }
    } else if (payload?.trackId) {
      const idx = list.findIndex((t) => t.id === payload.trackId);
      if (idx !== -1) {
        if (action === 'moveUp' && idx > 0) {
          [list[idx - 1], list[idx]] = [list[idx], list[idx - 1]];
        } else if (action === 'moveDown' && idx < list.length - 1) {
          [list[idx + 1], list[idx]] = [list[idx], list[idx + 1]];
        } else if (action === 'moveToTop' && idx > 0) {
          const [moved] = list.splice(idx, 1);
          list.unshift(moved);
        }
      }
    }

    room.idleCustomized = true;
    this.flushPersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  replaceIdlePlaylist(
    rawCode: string,
    tracks: MediaTrack[],
    onlyIfDefault = false,
  ): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    if (onlyIfDefault && room.idleCustomized) {
      return room.state;
    }
    const sanitized: MediaTrack[] = tracks
      .filter((t) => t && typeof t.sourceId === 'string' && typeof t.title === 'string')
      .slice(0, 100)
      .map((t, index) => ({
        id: typeof t.id === 'string' && t.id.trim() ? t.id : `idle-${Date.now()}-${index}`,
        sourceId: String(t.sourceId),
        extraId: typeof t.extraId === 'string' ? t.extraId : undefined,
        bvid: typeof t.bvid === 'string' ? t.bvid : undefined,
        cid: typeof t.cid === 'number' ? t.cid : undefined,
        source:
          t.source === 'netease' ||
          t.source === 'qqmusic' ||
          t.source === 'kugou' ||
          t.source === 'bilibili_video' ||
          t.source === 'bilibili_audio' ||
          t.source === 'folia' ||
          t.source === 'direct'
            ? t.source
            : 'netease',
        mediaKind: t.mediaKind === 'video' ? 'video' : 'audio',
        title: String(t.title).slice(0, 120),
        artist: String(t.artist || '未知歌手').slice(0, 80),
        album: typeof t.album === 'string' ? t.album.slice(0, 80) : undefined,
        coverUrl: typeof t.coverUrl === 'string' ? t.coverUrl : '',
        durationSec: typeof t.durationSec === 'number' && Number.isFinite(t.durationSec) ? Math.max(0, t.durationSec) : 0,
        requesterName: '空闲歌单',
        addedAt: typeof t.addedAt === 'number' ? t.addedAt : Date.now(),
        isIdleTrack: true,
        directUrl: typeof t.directUrl === 'string' ? t.directUrl : undefined,
        embedUrl: typeof t.embedUrl === 'string' ? t.embedUrl : undefined,
      }));
    room.state.idlePlaylist = sanitized;
    room.idleCustomized = true;
    this.flushPersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  exportPortableConfig(rawCode: string): PortableRoomConfig {
    const room = this.getOrCreateRoom(rawCode);
    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      roomName: room.state.roomName,
      bilibiliRoomId: room.state.liveBridge.bilibiliRoomId,
      rules: room.state.rules,
      overlay: room.state.overlay,
      idlePlaylist: room.state.idlePlaylist,
    };
  }

  importPortableConfig(rawCode: string, cfg: Partial<PortableRoomConfig>): RoomState {
    const room = this.getOrCreateRoom(rawCode);
    if (cfg.roomName && typeof cfg.roomName === 'string') {
      room.state.roomName = cfg.roomName.slice(0, 48);
    }
    if (cfg.rules && typeof cfg.rules === 'object') {
      room.state.rules = { ...createDefaultRules(), ...cfg.rules };
    }
    if (cfg.overlay && typeof cfg.overlay === 'object') {
      room.state.overlay = { ...createDefaultOverlay(), ...cfg.overlay };
    }
    if (Array.isArray(cfg.idlePlaylist)) {
      room.state.idlePlaylist = cfg.idlePlaylist.slice(0, 100);
      room.idleCustomized = true;
    }
    if (typeof cfg.bilibiliRoomId === 'string') {
      room.state.liveBridge.bilibiliRoomId = cfg.bilibiliRoomId.replace(/\D/g, '');
    }
    this.flushPersist();
    this.broadcastRoomState(room);
    return room.state;
  }

  // ==========================================
  // Danmaku & Gift Command Processor
  // ==========================================
  private matchesCaptureKeywords(room: ActiveRoom, rawContent: string): boolean {
    const content = rawContent.trim().toLowerCase();
    if (!content) return false;
    const rules = room.state.rules;
    const keywords = [
      rules.commandPrefix,
      rules.skipCommand,
      rules.withdrawCommand,
      rules.pinCommand,
      ...(Array.isArray(rules.danmakuCaptureKeywords) ? rules.danmakuCaptureKeywords : []),
    ]
      .map((kw) => String(kw || '').trim().toLowerCase())
      .filter(Boolean);
    if (keywords.length === 0) return false;
    return keywords.some((kw) => content.includes(kw));
  }

  shouldCaptureDanmaku(room: ActiveRoom, rawContent: string): boolean {
    if (!room.state.rules.danmakuKeywordFilterOnly) return true;
    return this.matchesCaptureKeywords(room, rawContent);
  }

  async handleIncomingDanmaku(
    roomOrCode: ActiveRoom | string,
    username: string,
    rawContent: string,
    uid?: string,
    guardLevel: GuardLevel = 0,
  ): Promise<{ handled: boolean; resultNote?: string }> {
    const room = typeof roomOrCode === 'string' ? this.getOrCreateRoom(roomOrCode) : roomOrCode;
    const content = rawContent.trim();
    if (!content) return { handled: false };

    const rules = room.state.rules;
    const prefix = rules.commandPrefix.trim() || '点歌';

    // 1. Song Request command: 点歌 [网易云|QQ|酷狗|B站|Folia] <关键词/BV号/链接>
    if (content.startsWith(prefix)) {
      let query = content.slice(prefix.length).trim();
      let preferredSource = rules.defaultSource;

      if (query.startsWith('网易云') || query.toLowerCase().startsWith('wy')) {
        preferredSource = 'netease';
        query = query.replace(/^(网易云|wy)/i, '').trim();
      } else if (/^(qq音乐|qq)\s*/i.test(query)) {
        preferredSource = 'qqmusic';
        query = query.replace(/^(qq音乐|qq)/i, '').trim();
      } else if (/^(酷狗音乐|酷狗|kugou|kg)\s*/i.test(query)) {
        preferredSource = 'kugou';
        query = query.replace(/^(酷狗音乐|酷狗|kugou|kg)/i, '').trim();
      } else if (/^folia\s*/i.test(query)) {
        preferredSource = 'folia';
        query = query.replace(/^folia/i, '').trim();
      } else if (query.startsWith('B站') || query.startsWith('b站') || query.toLowerCase().startsWith('bili')) {
        preferredSource = 'bilibili_video';
        query = query.replace(/^(B站|b站|bili)/i, '').trim();
      }

      if (!query) {
        const note = `用法：${prefix} 歌名 / BV号 / QQ或网易云链接`;
        this.pushDanmakuEvent(room, {
          id: `dm-${crypto.randomUUID()}`,
          type: 'command',
          username,
          uid,
          guardLevel,
          content,
          resultNote: note,
          accepted: false,
          timestamp: Date.now(),
        });
        return { handled: true, resultNote: note };
      }

      const authCtx = this.getProviderAuthContext(room.state.roomCode);
      const enabledSources = sanitizeEnabledSources(rules.enabledSources);
      let results = await parseDirectInputOrSearch(query, preferredSource, authCtx, enabledSources);
      let fellBackToBiliSearch = false;

      if (
        results.length === 0 &&
        rules.autoVipFallback &&
        preferredSource !== 'bilibili_video' &&
        preferredSource !== 'bilibili_audio' &&
        preferredSource !== 'auto'
      ) {
        const biliResults = await parseDirectInputOrSearch(query, 'bilibili_video', authCtx, [
          'bilibili_video',
        ]);
        if (biliResults.length > 0) {
          results = biliResults;
          fellBackToBiliSearch = true;
        }
      }

      if (results.length === 0) {
        const note = `未搜索到「${query}」相关音源`;
        this.pushDanmakuEvent(room, {
          id: `dm-${crypto.randomUUID()}`,
          type: 'command',
          username,
          uid,
          guardLevel,
          content,
          resultNote: note,
          accepted: false,
          timestamp: Date.now(),
        });
        return { handled: true, resultNote: note };
      }

      const enqueueRes = await this.enqueueTrack(room.state.roomCode, results[0], {
        name: username,
        uid,
        guardLevel,
      });

      const finalResultNote =
        fellBackToBiliSearch && enqueueRes.ok
          ? `原音源未命中，已自动切换B站音源：${enqueueRes.message}`
          : enqueueRes.message;

      this.pushDanmakuEvent(room, {
        id: `dm-${crypto.randomUUID()}`,
        type: 'command',
        username,
        uid,
        guardLevel,
        content,
        resultNote: finalResultNote,
        accepted: enqueueRes.ok,
        timestamp: Date.now(),
      });
      return { handled: true, resultNote: finalResultNote };
    }

    // 2. Skip command (切歌)
    if (content === rules.skipCommand.trim()) {
      const current = room.state.playback.currentTrack;
      const isRequester =
        current && ((uid && current.requesterUid === uid) || current.requesterName === username);
      if (current && ((rules.allowRequesterSkip && isRequester) || guardLevel > 0)) {
        await this.playNext(room.state.roomCode);
        const note = `已切歌（跳过《${current.title}》）`;
        this.pushDanmakuEvent(room, {
          id: `dm-${crypto.randomUUID()}`,
          type: 'command',
          username,
          uid,
          guardLevel,
          content,
          resultNote: note,
          accepted: true,
          timestamp: Date.now(),
        });
        return { handled: true, resultNote: note };
      }
      const note = '仅点歌本人或大航海舰长可执行切歌';
      this.pushDanmakuEvent(room, {
        id: `dm-${crypto.randomUUID()}`,
        type: 'command',
        username,
        uid,
        guardLevel,
        content,
        resultNote: note,
        accepted: false,
        timestamp: Date.now(),
      });
      return { handled: true, resultNote: note };
    }

    // 3. Withdraw command (撤回)
    if (content === rules.withdrawCommand.trim()) {
      const userKey = uid || username;
      const idx = [...room.state.queue]
        .reverse()
        .findIndex((t) => (t.requesterUid || t.requesterName) === userKey);
      if (idx !== -1) {
        const realIdx = room.state.queue.length - 1 - idx;
        const [removed] = room.state.queue.splice(realIdx, 1);
        this.schedulePersist();
        this.broadcastQueueUpdate(room);
        const note = `已撤回《${removed.title}》`;
        this.pushDanmakuEvent(room, {
          id: `dm-${crypto.randomUUID()}`,
          type: 'command',
          username,
          uid,
          guardLevel,
          content,
          resultNote: note,
          accepted: true,
          timestamp: Date.now(),
        });
        return { handled: true, resultNote: note };
      }
      const note = '队列中没有你点播的歌曲';
      this.pushDanmakuEvent(room, {
        id: `dm-${crypto.randomUUID()}`,
        type: 'command',
        username,
        uid,
        guardLevel,
        content,
        resultNote: note,
        accepted: false,
        timestamp: Date.now(),
      });
      return { handled: true, resultNote: note };
    }

    // 4. Pin command (置顶 - guards only)
    if (content === rules.pinCommand.trim()) {
      if (guardLevel > 0) {
        const userKey = uid || username;
        const found = room.state.queue.find((t) => (t.requesterUid || t.requesterName) === userKey);
        if (found) {
          this.mutateQueue(room.state.roomCode, 'pin', found.id);
          const note = `舰长特权已置顶《${found.title}》`;
          this.pushDanmakuEvent(room, {
            id: `dm-${crypto.randomUUID()}`,
            type: 'command',
            username,
            uid,
            guardLevel,
            content,
            resultNote: note,
            accepted: true,
            timestamp: Date.now(),
          });
          return { handled: true, resultNote: note };
        }
      }
    }

    // Non-command danmaku: only capture if keyword filter is disabled or content contains a configured keyword
    if (rules.danmakuKeywordFilterOnly && !this.matchesCaptureKeywords(room, content)) {
      return { handled: false, resultNote: '弹幕未包含关键词，已自动过滤' };
    }

    this.pushDanmakuEvent(room, {
      id: `dm-${crypto.randomUUID()}`,
      type: 'danmaku',
      username,
      uid,
      guardLevel,
      content,
      timestamp: Date.now(),
    });
    return { handled: false };
  }

  handleIncomingGift(
    roomOrCode: ActiveRoom | string,
    username: string,
    uid: string | undefined,
    giftName: string,
    num: number,
    totalCoinYuan: number,
  ): void {
    const room = typeof roomOrCode === 'string' ? this.getOrCreateRoom(roomOrCode) : roomOrCode;
    const threshold = room.state.rules.giftPinThresholdCoin;
    let resultNote: string | undefined;
    let accepted = false;

    if (threshold > 0 && totalCoinYuan >= threshold) {
      const userKey = uid || username;
      const target = room.state.queue.find((t) => (t.requesterUid || t.requesterName) === userKey);
      if (target) {
        this.mutateQueue(room.state.roomCode, 'pin', target.id);
        resultNote = `触发礼物插队规则，已自动置顶《${target.title}》`;
        accepted = true;
      } else {
        resultNote = `已达到 ¥${threshold} 插队门槛（队列暂无该用户歌曲）`;
      }
    }

    this.pushDanmakuEvent(room, {
      id: `gift-${crypto.randomUUID()}`,
      type: 'gift',
      username,
      uid,
      content: `投喂 ${giftName} × ${num}${totalCoinYuan > 0 ? `（¥${totalCoinYuan.toFixed(1)}）` : ''}`,
      resultNote,
      accepted,
      timestamp: Date.now(),
    });
  }
}
