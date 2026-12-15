import http from 'node:http';
import os from 'node:os';
import { Readable } from 'node:stream';
import express from 'express';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import type {
  ClientRole,
  GuardLevel,
  MediaTrack,
  SearchResultItem,
  SearchSourceFilter,
} from '../src/types.ts';
import {
  generateBiliQrLogin,
  generateNetEaseQrLogin,
  getChinaMainlandHeaders,
  importPlaylistFromUrl,
  isAllowedProxyUrl,
  parseDirectInputOrSearch,
  pollBiliQrLogin,
  pollNetEaseQrLogin,
  verifyBilibiliCookie,
  verifyKugouCookie,
  verifyNetEaseCookie,
  verifyQQMusicCookie,
} from './mediaProviders.ts';
import { RoomManager, sanitizeRoomCode } from './roomManager.ts';
import {
  createSkinModTemplate,
  ensureUserSkinModsFolder,
  importSkinModFromZip,
  loadAllSkinMods,
} from './skinMods.ts';

export interface SyncBeatAppBundle {
  app: express.Express;
  roomManager: RoomManager;
  attachWebSocket: (server: http.Server) => WebSocketServer;
}

export function createSyncBeatApp(): SyncBeatAppBundle {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const roomManager = new RoomManager();
  ensureUserSkinModsFolder();

  const HOST_SESSION_COOKIE = 'syncbeat_host_sess';
  const HOST_SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days

  function isHttpsRequest(req: express.Request): boolean {
    if (req.secure) return true;
    const proto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return proto === 'https';
  }

  function parseRawHostSessionCookie(cookieHeader?: string): { roomCode: string; token: string } | null {
    if (!cookieHeader) return null;
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      if (key !== HOST_SESSION_COOKIE) continue;
      const val = part.slice(idx + 1).trim();
      const dot = val.indexOf('.');
      if (dot <= 0) return null;
      const rawCode = val.slice(0, dot);
      const token = val.slice(dot + 1);
      if (!/^[A-Za-z0-9_-]{3,32}$/.test(rawCode) || !/^[a-fA-F0-9]{32,128}$/.test(token)) {
        return null;
      }
      return { roomCode: sanitizeRoomCode(rawCode), token };
    }
    return null;
  }

  function getCookieTokenForRoom(cookieHeader: string | undefined, roomCode: string): string | undefined {
    const parsed = parseRawHostSessionCookie(cookieHeader);
    if (!parsed || parsed.roomCode !== sanitizeRoomCode(roomCode)) return undefined;
    return parsed.token;
  }

  function setHostSessionCookie(
    req: express.Request,
    res: express.Response,
    roomCode: string,
    token: string,
  ): void {
    const cleanCode = sanitizeRoomCode(roomCode);
    const base = `${HOST_SESSION_COOKIE}=${cleanCode}.${token}; Path=/; Max-Age=${HOST_SESSION_MAX_AGE_SEC}; HttpOnly`;
    const cookie = isHttpsRequest(req)
      ? `${base}; Secure; SameSite=None; Partitioned`
      : `${base}; SameSite=Lax`;
    res.setHeader('Set-Cookie', cookie);
  }

  function clearHostSessionCookie(req: express.Request, res: express.Response): void {
    const base = `${HOST_SESSION_COOKIE}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly`;
    const cookie = isHttpsRequest(req)
      ? `${base}; Secure; SameSite=None; Partitioned`
      : `${base}; SameSite=Lax`;
    res.setHeader('Set-Cookie', cookie);
  }

  function passesCookieCsrfCheck(req: express.Request): boolean {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
    const xrw = String(req.headers['x-requested-with'] || '').trim();
    if (xrw === 'SyncBeat-Client' || xrw === 'XMLHttpRequest') return true;
    const origin = String(req.headers.origin || '').trim();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (origin && expectedHost) {
      try {
        if (new URL(origin).host.toLowerCase() === expectedHost) return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  function requireHost(req: express.Request, res: express.Response): string | null {
    const code = sanitizeRoomCode(String(req.params.roomCode || 'STUDIO-01'));
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      if (roomManager.isAuthorizedHost(code, authHeader)) {
        return code;
      }
      res.status(401).json({ error: '房间已启用主控口令，请先验证主控口令' });
      return null;
    }

    const cookieToken = getCookieTokenForRoom(req.headers.cookie, code);
    if (roomManager.isAuthorizedHost(code, undefined, cookieToken)) {
      if (cookieToken && !passesCookieCsrfCheck(req)) {
        res.status(403).json({ error: '跨站请求校验未通过，请刷新页面后重试' });
        return null;
      }
      return code;
    }

    res.status(401).json({ error: '房间已启用主控口令，请先验证主控口令' });
    return null;
  }

  // ==========================================
  // Room State & Auth Routes
  // ==========================================
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'Vespertide' });
  });

  app.get('/api/skin-mods', (_req, res) => {
    const result = loadAllSkinMods();
    res.json({
      mods: result.mods,
      userModsDir: result.userModsDir,
    });
  });

  app.post('/api/rooms/:roomCode/skin-mods/create-template', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    try {
      const preferredName =
        typeof req.body?.name === 'string' ? req.body.name : undefined;
      const created = createSkinModTemplate(preferredName);
      res.json({
        ok: true,
        mod: created.mod,
        mods: created.mods,
        userModsDir: created.userModsDir,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '生成皮肤模板失败',
      });
    }
  });

  app.post(
    '/api/rooms/:roomCode/skin-mods/import-zip',
    express.raw({ type: ['application/zip', 'application/octet-stream', 'application/x-zip-compressed'], limit: '2mb' }),
    (req, res) => {
      const code = requireHost(req, res);
      if (!code) return;
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: '缺少压缩包数据，请选择有效的 .zip 文件' });
          return;
        }
        const imported = importSkinModFromZip(req.body);
        res.json({
          ok: true,
          mod: imported.mod,
          mods: imported.mods,
          userModsDir: imported.userModsDir,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : '导入皮肤 Mod 失败',
        });
      }
    },
  );

  app.get('/api/rooms/last-active', (req, res) => {
    const parsedCookie = parseRawHostSessionCookie(req.headers.cookie);
    if (
      parsedCookie &&
      roomManager.isAuthorizedHost(parsedCookie.roomCode, undefined, parsedCookie.token)
    ) {
      res.json({ roomCode: parsedCookie.roomCode, authenticated: true });
      return;
    }
    const remoteIp = String(req.socket.remoteAddress || '');
    const isLoopback =
      remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';
    if (isLoopback) {
      const last = roomManager.getLastActiveRoomCode();
      res.json({ roomCode: last, authenticated: false });
      return;
    }
    res.json({ roomCode: null, authenticated: false });
  });

  app.post('/api/rooms/identity/bind', (req, res) => {
    try {
      const identityCode = typeof req.body?.identityCode === 'string' ? req.body.identityCode : '';
      const currentRoomCode =
        typeof req.body?.currentRoomCode === 'string' ? req.body.currentRoomCode : undefined;
      const sourceCookieToken = currentRoomCode
        ? getCookieTokenForRoom(req.headers.cookie, currentRoomCode)
        : undefined;
      const bound = roomManager.bindBilibiliIdentityCode(
        identityCode,
        currentRoomCode,
        req.headers.authorization,
        sourceCookieToken,
      );
      setHostSessionCookie(req, res, bound.roomCode, bound.token);
      res.json({
        ok: true,
        roomCode: bound.roomCode,
        token: bound.token,
        isNewRoom: bound.isNewRoom,
        migrated: bound.migrated,
        state: bound.state,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '哔哩哔哩直播间身份码绑定失败',
      });
    }
  });

  app.get('/api/rooms/:roomCode', (req, res) => {
    const code = sanitizeRoomCode(req.params.roomCode);
    const cookieToken = getCookieTokenForRoom(req.headers.cookie, code);
    const authorized = roomManager.isAuthorizedHost(code, req.headers.authorization, cookieToken);
    const roleParam = String(req.query.role || '').toLowerCase();
    const includeHostData = authorized && roleParam !== 'overlay' && roleParam !== 'request';
    const state = roomManager.getScopedRoomState(code, includeHostData);
    res.setHeader('X-SyncBeat-Host-Authorized', authorized ? '1' : '0');
    res.json(state);
  });

  app.post('/api/rooms/:roomCode/auth/verify', (req, res) => {
    const code = sanitizeRoomCode(req.params.roomCode);
    const passcode = String(req.body?.passcode || '');
    const token = roomManager.verifyHostPasscode(code, passcode);
    if (!token) {
      res.status(401).json({ error: '身份码或主控口令不正确' });
      return;
    }
    setHostSessionCookie(req, res, code, token);
    res.json({ ok: true, token, state: roomManager.getRoomState(code) });
  });

  app.post('/api/rooms/:roomCode/auth/passcode', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const passcode = String(req.body?.passcode || '');
    const token = roomManager.setHostPasscode(code, passcode);
    const state = roomManager.getRoomState(code);
    if (token) {
      setHostSessionCookie(req, res, code, token);
    } else {
      clearHostSessionCookie(req, res);
    }
    res.json({ ok: true, token, hasHostPasscode: state.hasHostPasscode });
  });

  app.post('/api/rooms/:roomCode/auth/logout', (req, res) => {
    const code = sanitizeRoomCode(req.params.roomCode);
    const cookieToken = getCookieTokenForRoom(req.headers.cookie, code);
    if (cookieToken && !req.headers.authorization && !passesCookieCsrfCheck(req)) {
      res.status(403).json({ error: '跨站请求校验未通过' });
      return;
    }
    roomManager.revokeHostSession(code, req.headers.authorization, cookieToken);
    clearHostSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.patch('/api/rooms/:roomCode/meta', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = roomManager.updateRoomMeta(code, String(req.body?.roomName || ''));
    res.json(state);
  });

  // ==========================================
  // Multi-Source Search & Enqueue
  // ==========================================
  app.get('/api/rooms/:roomCode/search', async (req, res) => {
    const code = sanitizeRoomCode(req.params.roomCode);
    const q = String(req.query.q || '').trim();
    const sourceRaw = String(req.query.source || 'auto');
    const source: SearchSourceFilter =
      sourceRaw === 'netease' ||
      sourceRaw === 'qqmusic' ||
      sourceRaw === 'kugou' ||
      sourceRaw === 'bilibili_video' ||
      sourceRaw === 'bilibili_audio' ||
      sourceRaw === 'folia'
        ? sourceRaw
        : 'auto';

    if (!q) {
      res.json({ results: [] });
      return;
    }
    try {
      const cookieToken = getCookieTokenForRoom(req.headers.cookie, code);
      const isHost = roomManager.isAuthorizedHost(code, req.headers.authorization, cookieToken);
      const authCtx = isHost ? roomManager.getProviderAuthContext(code) : {};
      const enabledSources = roomManager.getEnabledSources(code);
      const results = await parseDirectInputOrSearch(q, source, authCtx, enabledSources);
      res.json({ results });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : '音源搜索失败',
        results: [],
      });
    }
  });

  app.post('/api/rooms/:roomCode/queue', async (req, res) => {
    const code = sanitizeRoomCode(req.params.roomCode);
    const track = req.body?.track as SearchResultItem | undefined;
    const requesterName = String(req.body?.requesterName || '观众').slice(0, 32);
    const requesterUid = req.body?.requesterUid ? String(req.body.requesterUid).slice(0, 32) : undefined;
    const cookieToken = getCookieTokenForRoom(req.headers.cookie, code);
    const isHost =
      roomManager.isAuthorizedHost(code, req.headers.authorization, cookieToken) &&
      (Boolean(req.headers.authorization) || !cookieToken || passesCookieCsrfCheck(req));
    const bypassRules = Boolean(req.body?.bypassRules) && isHost;
    const pin = Boolean(req.body?.pin) && isHost;
    const guardLevel = Number(req.body?.guardLevel || 0) as GuardLevel;

    if (!track?.sourceId || !track?.title) {
      res.status(400).json({ error: '无效的歌曲信息' });
      return;
    }

    const roomState = roomManager.getRoomState(code);
    if (!bypassRules && !roomState.rules.allowAudienceWebRequest) {
      res.status(403).json({ error: '主播当前已关闭网页自助点歌，请通过直播间弹幕点歌' });
      return;
    }

    const result = await roomManager.enqueueTrack(code, track, {
      name: requesterName,
      uid: requesterUid,
      guardLevel: isHost ? guardLevel : 0,
      bypassRules,
      pin,
    });

    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/rooms/:roomCode/queue/:action', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const action = req.params.action;
    const trackId = req.body?.trackId ? String(req.body.trackId) : undefined;

    if (action === 'next') {
      const state = await roomManager.playNext(code);
      res.json(state);
      return;
    }
    if (action === 'playNow' && trackId) {
      const state = await roomManager.playTrackNow(code, trackId);
      res.json(state);
      return;
    }
    if (
      action === 'pin' ||
      action === 'remove' ||
      action === 'moveUp' ||
      action === 'moveDown' ||
      action === 'clear'
    ) {
      const state = roomManager.mutateQueue(code, action, trackId);
      res.json(state);
      return;
    }
    res.status(400).json({ error: '未知队列操作' });
  });

  app.patch('/api/rooms/:roomCode/playback', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = await roomManager.updatePlayback(code, req.body || {});
    res.json(state);
  });

  app.post('/api/rooms/:roomCode/playback/fallback', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const trackId = req.body?.trackId ? String(req.body.trackId) : undefined;
    const result = await roomManager.fallbackCurrentTrackToBilibili(code, trackId);
    res.json(result);
  });

  // ==========================================
  // Rules, Overlay & Idle Playlist
  // ==========================================
  app.patch('/api/rooms/:roomCode/rules', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = roomManager.updateRules(code, req.body || {});
    res.json(state);
  });

  app.patch('/api/rooms/:roomCode/overlay', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = roomManager.updateOverlay(code, req.body || {});
    res.json(state);
  });

  app.post('/api/rooms/:roomCode/idle', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const track = req.body?.track as SearchResultItem | undefined;
    if (!track?.sourceId || !track?.title) {
      res.status(400).json({ error: '无效歌曲信息' });
      return;
    }
    const state = roomManager.addIdleTrack(code, track);
    res.json(state);
  });

  app.delete('/api/rooms/:roomCode/idle/:trackId', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = roomManager.removeIdleTrack(code, req.params.trackId);
    res.json(state);
  });

  app.put('/api/rooms/:roomCode/idle', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const tracks = Array.isArray(req.body?.tracks) ? (req.body.tracks as MediaTrack[]) : null;
    if (!tracks) {
      res.status(400).json({ error: '无效的空闲歌单列表' });
      return;
    }
    const onlyIfDefault = Boolean(req.body?.onlyIfDefault);
    const state = roomManager.replaceIdlePlaylist(code, tracks, onlyIfDefault);
    res.json(state);
  });

  app.post('/api/rooms/:roomCode/idle/import-playlist', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl || rawUrl.length > 1000) {
      res.status(400).json({ error: '请输入有效的歌单链接（长度不超过 1000 字符）' });
      return;
    }
    const mode = req.body?.mode === 'replace' ? 'replace' : 'append';
    const rawLimit = typeof req.body?.limit === 'number' ? req.body.limit : Number(req.body?.limit || 50);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.round(rawLimit))) : 50;

    try {
      const authCtx = roomManager.getProviderAuthContext(code);
      const imported = await importPlaylistFromUrl(rawUrl, authCtx, limit);
      if (imported.tracks.length === 0) {
        res.status(400).json({ error: '歌单内暂无可导入的有效曲目' });
        return;
      }
      const outcome = roomManager.importIdleTracks(code, imported.tracks, mode);
      res.json({
        state: outcome.state,
        playlistName: imported.playlistName,
        platformLabel: imported.platformLabel,
        totalCount: imported.totalCount,
        fetchedCount: imported.tracks.length,
        addedCount: outcome.addedCount,
        skippedDuplicates: outcome.skippedDuplicates,
        truncatedCount: outcome.truncatedCount,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '歌单解析或导入失败',
      });
    }
  });

  app.post('/api/rooms/:roomCode/idle/:action', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const action = req.params.action;
    if (
      action !== 'moveUp' &&
      action !== 'moveDown' &&
      action !== 'moveToTop' &&
      action !== 'reorder' &&
      action !== 'shuffle'
    ) {
      res.status(400).json({ error: '未知空闲歌单排序操作' });
      return;
    }
    const trackId = typeof req.body?.trackId === 'string' ? req.body.trackId : undefined;
    const fromIndex = typeof req.body?.fromIndex === 'number' ? req.body.fromIndex : undefined;
    const toIndex = typeof req.body?.toIndex === 'number' ? req.body.toIndex : undefined;
    const state = roomManager.mutateIdlePlaylist(code, action, { trackId, fromIndex, toIndex });
    res.json(state);
  });

  // ==========================================
  // Portable Config Export / Import & QR Share
  // ==========================================
  app.get('/api/rooms/:roomCode/export', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const snapshot = roomManager.exportPortableConfig(code);
    res.json(snapshot);
  });

  app.post('/api/rooms/:roomCode/import', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = roomManager.importPortableConfig(code, req.body || {});
    res.json(state);
  });

  app.get('/api/qrcode', async (req, res) => {
    const text = String(req.query.text || '').trim();
    if (!text || text.length > 512) {
      res.status(400).json({ error: 'Invalid QR text' });
      return;
    }
    try {
      const dataUrl = await QRCode.toDataURL(text, {
        width: 220,
        margin: 2,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      res.json({ dataUrl });
    } catch {
      res.status(500).json({ error: 'QR generation failed' });
    }
  });

  // ==========================================
  // Bilibili Live Bridge & Command Tester
  // ==========================================
  app.post('/api/rooms/:roomCode/live/connect', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const bilibiliRoomId = String(req.body?.bilibiliRoomId || '').trim();
    try {
      const state = await roomManager.connectBilibiliLive(code, bilibiliRoomId);
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '直播间连接失败' });
    }
  });

  app.post('/api/rooms/:roomCode/live/disconnect', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = roomManager.disconnectBilibiliLive(code);
    res.json(state);
  });

  app.post('/api/rooms/:roomCode/danmaku/test', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const kind = String(req.body?.kind || 'danmaku');
    const username = String(req.body?.username || '测试观众').slice(0, 32);
    const guardLevel = Number(req.body?.guardLevel || 0) as GuardLevel;

    if (kind === 'gift') {
      const giftName = String(req.body?.giftName || '小花花').slice(0, 24);
      const num = Math.max(1, Number(req.body?.num || 1));
      const totalCoinYuan = Math.max(0, Number(req.body?.totalCoinYuan || 10));
      roomManager.handleIncomingGift(code, username, `test-${username}`, giftName, num, totalCoinYuan);
      res.json({ ok: true, resultNote: '已触发礼物规则测试' });
      return;
    }

    const content = String(req.body?.content || '').trim();
    const result = await roomManager.handleIncomingDanmaku(
      code,
      username,
      content,
      `test-${username}`,
      guardLevel,
    );
    res.json({ ok: true, ...result });
  });

  // ==========================================
  // Bilibili & NetEase Login Options
  // ==========================================
  app.post('/api/rooms/:roomCode/accounts/bilibili/qr/generate', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    try {
      const qr = await generateBiliQrLogin();
      res.json(qr);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : '二维码获取失败' });
    }
  });

  app.post('/api/rooms/:roomCode/accounts/bilibili/qr/poll', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const qrcodeKey = String(req.body?.qrcodeKey || '');
    if (!qrcodeKey) {
      res.status(400).json({ error: '缺少 qrcodeKey' });
      return;
    }
    try {
      const result = await pollBiliQrLogin(qrcodeKey);
      if (result.status === 'confirmed' && result.cookieString && result.profile) {
        roomManager.setBilibiliSession(code, result.cookieString, result.profile);
      }
      res.json({
        status: result.status,
        message: result.message,
        profile: result.profile,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : '轮询登录状态失败' });
    }
  });

  app.post('/api/rooms/:roomCode/accounts/bilibili/cookie', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const rawCookie = String(req.body?.cookie || '').trim();
    if (!rawCookie) {
      res.status(400).json({ error: '请输入 SESSDATA 或完整 B站 Cookie' });
      return;
    }
    try {
      const profile = await verifyBilibiliCookie(rawCookie);
      const cookieHeader = rawCookie.includes('SESSDATA=') ? rawCookie : `SESSDATA=${rawCookie}`;
      const state = roomManager.setBilibiliSession(code, cookieHeader, profile);
      res.json({ ok: true, profile, state });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'B站 Cookie 验证失败' });
    }
  });

  app.delete('/api/rooms/:roomCode/accounts/bilibili', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = roomManager.clearBilibiliSession(code);
    res.json(state);
  });

  app.post('/api/rooms/:roomCode/accounts/netease/qr/generate', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    try {
      const qr = await generateNetEaseQrLogin();
      res.json(qr);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : '网易云二维码获取失败' });
    }
  });

  app.post('/api/rooms/:roomCode/accounts/netease/qr/poll', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const unikey = String(req.body?.unikey || '').trim();
    if (!unikey) {
      res.status(400).json({ error: '缺少 unikey' });
      return;
    }
    try {
      const result = await pollNetEaseQrLogin(unikey);
      if (result.status === 'confirmed' && result.cookieString && result.profile) {
        roomManager.setNetEaseSession(code, result.cookieString, result.profile);
      }
      res.json({
        status: result.status,
        message: result.message,
        profile: result.profile,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : '轮询网易云登录状态失败' });
    }
  });

  app.post('/api/rooms/:roomCode/accounts/netease/cookie', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const rawCookie = String(req.body?.cookie || '').trim();
    if (!rawCookie) {
      res.status(400).json({ error: '请输入网易云 MUSIC_U 或完整 Cookie' });
      return;
    }
    try {
      const profile = await verifyNetEaseCookie(rawCookie);
      const cookieHeader = rawCookie.includes('MUSIC_U=') ? rawCookie : `MUSIC_U=${rawCookie}`;
      const state = roomManager.setNetEaseSession(code, cookieHeader, profile);
      res.json({ ok: true, profile, state });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '网易云 Cookie 验证失败' });
    }
  });

  app.delete('/api/rooms/:roomCode/accounts/netease', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = roomManager.clearNetEaseSession(code);
    res.json(state);
  });

  // QQ Music Cookie Bind / Clear
  app.post('/api/rooms/:roomCode/accounts/qqmusic/cookie', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const rawCookie = String(req.body?.cookie || '').trim();
    if (!rawCookie) {
      res.status(400).json({ error: '请输入 QQ 音乐 Cookie（需包含 uin 与 qm_keyst / qqmusic_key）' });
      return;
    }
    try {
      const profile = await verifyQQMusicCookie(rawCookie);
      const state = roomManager.setQQMusicSession(code, rawCookie, profile);
      res.json({ ok: true, profile, state });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'QQ音乐凭证验证失败' });
    }
  });

  app.delete('/api/rooms/:roomCode/accounts/qqmusic', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = roomManager.clearQQMusicSession(code);
    res.json(state);
  });

  // Kugou Music Cookie Bind / Clear
  app.post('/api/rooms/:roomCode/accounts/kugou/cookie', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const rawCookie = String(req.body?.cookie || '').trim();
    if (!rawCookie) {
      res.status(400).json({ error: '请输入酷狗音乐 Cookie（如 kg_mid / token）' });
      return;
    }
    try {
      const profile = await verifyKugouCookie(rawCookie);
      const state = roomManager.setKugouSession(code, rawCookie, profile);
      res.json({ ok: true, profile, state });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '酷狗音乐凭证验证失败' });
    }
  });

  app.delete('/api/rooms/:roomCode/accounts/kugou', (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    const state = roomManager.clearKugouSession(code);
    res.json(state);
  });

  // Folia Stage Local API Config & Health Test (Loopback-only)
  app.post('/api/rooms/:roomCode/folia/config', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    try {
      const state = await roomManager.configureFoliaBridge(code, {
        enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
        baseUrl: typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : undefined,
        token: typeof req.body?.token === 'string' ? req.body.token : undefined,
        clearToken: Boolean(req.body?.clearToken),
        syncPlaybackToFolia:
          typeof req.body?.syncPlaybackToFolia === 'boolean'
            ? req.body.syncPlaybackToFolia
            : undefined,
      });
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '保存 Folia 配置失败' });
    }
  });

  app.post('/api/rooms/:roomCode/folia/test', async (req, res) => {
    const code = requireHost(req, res);
    if (!code) return;
    try {
      const state = await roomManager.testFoliaBridge(code);
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '检测 Folia 连接失败' });
    }
  });

  // ==========================================
  // SSRF-Safe Media & Cover Proxy
  // ==========================================
  async function fetchWithConnectTimeout(
    url: string,
    init: Omit<RequestInit, 'signal'>,
    connectTimeoutMs: number,
    controller: AbortController,
  ): Promise<Response> {
    const timer = setTimeout(() => {
      if (!controller.signal.aborted) {
        controller.abort(new Error('Upstream connect timeout'));
      }
    }, connectTimeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function pipeWebStreamToExpress(
    body: ReadableStream<Uint8Array>,
    res: express.Response,
    controller: AbortController,
  ): void {
    const nodeStream = Readable.fromWeb(body as never);
    const cleanup = () => {
      if (!controller.signal.aborted) {
        controller.abort();
      }
      if (!nodeStream.destroyed) {
        nodeStream.destroy();
      }
    };

    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502);
      }
      if (!res.writableEnded) {
        res.end();
      }
    });

    res.on('close', () => {
      if (!res.writableEnded) {
        cleanup();
      }
    });

    res.on('error', cleanup);
    nodeStream.pipe(res);
  }

  function getUpstreamReferer(hostname: string): string {
    const h = hostname.toLowerCase();
    if (h.includes('hdslb') || h.includes('bilivideo') || h.includes('bili') || h.includes('akamaized')) {
      return 'https://www.bilibili.com/';
    }
    if (h.includes('qq.com') || h.includes('gtimg.cn')) {
      return 'https://y.qq.com/';
    }
    if (h.includes('kugou.') || h.includes('kgimg.com')) {
      return 'https://www.kugou.com/';
    }
    return 'https://music.163.com/';
  }

  app.get('/api/proxy/image', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    const check = isAllowedProxyUrl(rawUrl);
    if (!check.ok || !check.url) {
      res.status(403).json({ error: check.reason || 'Disallowed host' });
      return;
    }
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded && !controller.signal.aborted) {
        controller.abort();
      }
    });
    try {
      const upstream = await fetchWithConnectTimeout(
        check.url.toString(),
        {
          headers: {
            ...getChinaMainlandHeaders(),
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Referer: getUpstreamReferer(check.url.hostname),
          },
          redirect: 'manual',
        },
        8000,
        controller,
      );
      if (!upstream.ok || !upstream.body) {
        void upstream.body?.cancel().catch(() => {});
        res.status(upstream.status || 502).end();
        return;
      }
      const ct = upstream.headers.get('content-type') || 'image/jpeg';
      if (!ct.startsWith('image/')) {
        void upstream.body.cancel().catch(() => {});
        res.status(415).end();
        return;
      }
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      pipeWebStreamToExpress(upstream.body, res, controller);
    } catch {
      if (!res.headersSent) res.status(502);
      if (!res.writableEnded) res.end();
    }
  });

  app.get('/api/proxy/media', async (req, res) => {
    const rawUrl = String(req.query.url || '');
    const check = isAllowedProxyUrl(rawUrl);
    if (!check.ok || !check.url) {
      res.status(403).json({ error: check.reason || 'Disallowed media host' });
      return;
    }
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded && !controller.signal.aborted) {
        controller.abort();
      }
    });
    try {
      const reqHeaders: Record<string, string> = {
        ...getChinaMainlandHeaders(),
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Referer: getUpstreamReferer(check.url.hostname),
      };
      if (req.headers.range) {
        reqHeaders.Range = String(req.headers.range);
      }

      const upstream = await fetchWithConnectTimeout(
        check.url.toString(),
        {
          headers: reqHeaders,
          redirect: 'manual',
        },
        15000,
        controller,
      );

      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location');
        void upstream.body?.cancel().catch(() => {});
        if (!location || !isAllowedProxyUrl(location).ok) {
          res.status(403).end();
          return;
        }
        const redirected = await fetchWithConnectTimeout(
          location,
          {
            headers: reqHeaders,
            redirect: 'manual',
          },
          15000,
          controller,
        );
        if (!redirected.ok || !redirected.body) {
          void redirected.body?.cancel().catch(() => {});
          res.status(redirected.status || 502).end();
          return;
        }
        res.status(redirected.status);
        for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
          const v = redirected.headers.get(h);
          if (v) res.setHeader(h, v);
        }
        pipeWebStreamToExpress(redirected.body, res, controller);
        return;
      }

      if (!upstream.ok || !upstream.body) {
        void upstream.body?.cancel().catch(() => {});
        res.status(upstream.status || 502).end();
        return;
      }

      res.status(upstream.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const v = upstream.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      pipeWebStreamToExpress(upstream.body, res, controller);
    } catch {
      if (!res.headersSent) res.status(502);
      if (!res.writableEnded) res.end();
    }
  });

  function attachWebSocket(server: http.Server): WebSocketServer {
    const wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      try {
        const pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
        if (pathname !== '/ws') return;
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      } catch {
        socket.destroy();
      }
    });

    wss.on('connection', (ws, req) => {
      const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
      const roomCode = sanitizeRoomCode(url.searchParams.get('room') || 'STUDIO-01');
      const roleRaw = url.searchParams.get('role') || 'console';
      const role: ClientRole =
        roleRaw === 'remote' || roleRaw === 'overlay' || roleRaw === 'request'
          ? roleRaw
          : 'console';
      const label = url.searchParams.get('label') || undefined;
      const wsCookieToken = getCookieTokenForRoom(req.headers.cookie, roomCode);
      const initialPrivileged =
        (role === 'console' || role === 'remote') &&
        roomManager.isAuthorizedHost(roomCode, undefined, wsCookieToken);

      const clientId = roomManager.registerClient(roomCode, ws, role, label, initialPrivileged);

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(String(raw)) as {
            type?: string;
            payload?: Record<string, unknown>;
            token?: string;
          };
          if (msg.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
            return;
          }
          if (msg.type === 'auth:upgrade') {
            if (role === 'console' || role === 'remote') {
              const authHeader =
                typeof msg.token === 'string' && msg.token.trim()
                  ? `Bearer ${msg.token.trim()}`
                  : undefined;
              if (roomManager.isAuthorizedHost(roomCode, authHeader, wsCookieToken)) {
                roomManager.setClientPrivilege(roomCode, clientId, true);
              }
            }
            return;
          }
          if (msg.type === 'auth:downgrade') {
            roomManager.setClientPrivilege(roomCode, clientId, false);
            return;
          }
          if (msg.type === 'playback:progress' && typeof msg.payload?.positionSec === 'number') {
            const authHeader = msg.token ? `Bearer ${msg.token}` : undefined;
            if (roomManager.isAuthorizedHost(roomCode, authHeader, wsCookieToken)) {
              void roomManager.updatePlayback(roomCode, {
                positionSec: msg.payload.positionSec,
              });
            }
          }
        } catch {
          // ignore invalid frames
        }
      });

      ws.on('close', () => {
        roomManager.unregisterClient(roomCode, clientId);
      });
    });
    return wss;
  }

  return { app, roomManager, attachWebSocket };
}

export function printServerUrls(port: number): void {
  console.log('');
  console.log('==================================================');
  console.log('  Vespertide 已启动');
  console.log(`  本机访问:   http://localhost:${port}`);
  const nets = os.networkInterfaces();
  for (const addrs of Object.values(nets)) {
    for (const addr of addrs || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        console.log(`  局域网互联: http://${addr.address}:${port}`);
      }
    }
  }
  console.log(`  OBS 透明源: http://localhost:${port}/?mode=overlay&room=STUDIO-01`);
  console.log('==================================================');
  console.log('');
}
