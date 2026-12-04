export type MediaSource = 'netease' | 'bilibili_video' | 'bilibili_audio' | 'direct';

export type MediaKind = 'audio' | 'video';

export type BuiltinOverlaySkin = 'glass' | 'minimal' | 'vinyl' | 'video';

export type OverlaySkin = BuiltinOverlaySkin | (string & {});

export interface OverlaySkinModTokens {
  surfaceBg?: string;
  borderColor?: string;
  textPrimary?: string;
  textSecondary?: string;
  textMuted?: string;
  dividerColor?: string;
  progressTrackBg?: string;
  accentColor?: string;
  blurPx?: number;
  borderRadiusPx?: number;
  boxShadow?: string;
}

export interface OverlaySkinMod {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  baseLayout: BuiltinOverlaySkin;
  previewSwatch: string;
  tokens: OverlaySkinModTokens;
  customCss?: string;
  sourceDir: 'builtin' | 'user';
}

export type ClientRole = 'console' | 'remote' | 'overlay' | 'request';

export type GuardLevel = 0 | 1 | 2 | 3; // 0: 普通观众, 3: 舰长, 2: 提督, 1: 总督

export interface MediaTrack {
  id: string; // Unique queue item id
  sourceId: string; // NetEase song id, BV id, au id, or URL
  bvid?: string;
  cid?: number;
  source: MediaSource;
  mediaKind: MediaKind;
  title: string;
  artist: string;
  album?: string;
  coverUrl: string;
  durationSec: number;
  requesterName: string;
  requesterUid?: string;
  guardLevel?: GuardLevel;
  pinned?: boolean;
  isVipFallback?: boolean;
  fallbackNote?: string;
  addedAt: number;
  directUrl?: string;
  embedUrl?: string;
  isIdleTrack?: boolean;
}

export interface SearchResultItem {
  sourceId: string;
  bvid?: string;
  cid?: number;
  source: MediaSource;
  mediaKind: MediaKind;
  title: string;
  artist: string;
  album?: string;
  coverUrl: string;
  durationSec: number;
  isVip?: boolean;
  playCount?: number;
  directUrl?: string;
  embedUrl?: string;
}

export interface PlaybackState {
  currentTrack: MediaTrack | null;
  isPlaying: boolean;
  positionSec: number;
  updatedAt: number;
  volume: number; // 0 - 1
  muted: boolean;
  preferVideoMode: boolean; // Play Bilibili video viewport when available
  resolvedStreamUrl?: string;
  resolvedMediaKind?: MediaKind;
  resolvedEmbedUrl?: string;
  streamWarning?: string;
}

export interface RequestRuleConfig {
  commandPrefix: string; // e.g. "点歌"
  skipCommand: string; // e.g. "切歌"
  withdrawCommand: string; // e.g. "撤回"
  pinCommand: string; // e.g. "置顶"
  defaultSource: 'auto' | 'netease' | 'bilibili_video' | 'bilibili_audio';
  autoVipFallback: boolean; // Automatically match Bilibili rendition if NetEase is VIP
  allowAudienceWebRequest: boolean;
  allowVideoRequests: boolean;
  maxQueueSize: number;
  maxPerUser: number;
  userCooldownSec: number;
  maxDurationSec: number;
  guardPriority: boolean; // 舰长/提督/总督自动插队或更高额度
  guardMaxPerUser: number;
  giftPinThresholdCoin: number; // Gift value (in CNY yuan) to auto-pin user's latest song
  blacklistKeywords: string[];
  allowRequesterSkip: boolean;
  idleAutoPlay: boolean;
}

export interface AccountProfile {
  loggedIn: boolean;
  uid?: string;
  nickname?: string;
  avatarUrl?: string;
  vipLabel?: string;
  updatedAt?: number;
}

export interface LiveBridgeStatus {
  bilibiliRoomId: string;
  connected: boolean;
  roomTitle?: string;
  anchorName?: string;
  anchorUid?: string;
  onlineCount?: number;
  statusMessage?: string;
  lastConnectedAt?: number;
}

export interface DanmakuEventItem {
  id: string;
  type: 'danmaku' | 'gift' | 'system' | 'command';
  username: string;
  uid?: string;
  guardLevel?: GuardLevel;
  content: string;
  resultNote?: string;
  accepted?: boolean;
  timestamp: number;
}

export interface ConnectedDevice {
  clientId: string;
  role: ClientRole;
  label: string;
  connectedAt: number;
}

export interface OverlayConfig {
  skin: OverlaySkin;
  showCover: boolean;
  showRequester: boolean;
  showUpcoming: boolean;
  upcomingCount: number;
  accentColor: string;
  fontScale: number;
  showVideoInOverlay: boolean;
}

export interface RoomState {
  roomCode: string;
  roomName: string;
  hasHostPasscode: boolean;
  playback: PlaybackState;
  queue: MediaTrack[];
  history: MediaTrack[];
  idlePlaylist: MediaTrack[];
  rules: RequestRuleConfig;
  overlay: OverlayConfig;
  accounts: {
    bilibili: AccountProfile;
    netease: AccountProfile;
  };
  liveBridge: LiveBridgeStatus;
  danmakuLog: DanmakuEventItem[];
  devices: ConnectedDevice[];
}

export interface PortableRoomConfig {
  schemaVersion: 1;
  exportedAt: string;
  roomName: string;
  bilibiliRoomId: string;
  rules: RequestRuleConfig;
  overlay: OverlayConfig;
  idlePlaylist: MediaTrack[];
}

export interface WsServerMessage {
  type:
    | 'room:state'
    | 'playback:update'
    | 'queue:update'
    | 'danmaku:event'
    | 'devices:update'
    | 'toast';
  payload: unknown;
}
