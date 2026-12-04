import {
  ArrowUpCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  KeyRound,
  Keyboard,
  Laptop,
  LogOut,
  Monitor,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Tv,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DesktopClientState, DesktopUpdaterConfig } from '../hooks/useDesktopBridge';
import type { PortableRoomConfig, RoomState } from '../types';
import { buildModeUrl, formatTimeClock } from '../utils/format';
import { CoverArt } from './CoverArt';

interface AccountsPanelProps {
  roomState: RoomState;
  onGenerateBiliQr: () => Promise<{ qrcodeKey: string; url: string; qrDataUrl: string }>;
  onPollBiliQr: (qrcodeKey: string) => Promise<{
    status: 'waiting' | 'scanned' | 'expired' | 'confirmed';
    message: string;
  }>;
  onLoginBiliCookie: (cookie: string) => Promise<unknown>;
  onLogoutBili: () => Promise<unknown>;
  onGenerateNetEaseQr: () => Promise<{ unikey: string; url: string; qrDataUrl: string }>;
  onPollNetEaseQr: (unikey: string) => Promise<{
    status: 'waiting' | 'scanned' | 'expired' | 'confirmed';
    message: string;
  }>;
  onLoginNetEaseCookie: (cookie: string) => Promise<unknown>;
  onLogoutNetEase: () => Promise<unknown>;
  onNotify: (msg: string) => void;
}

export function AccountsPanel({
  roomState,
  onGenerateBiliQr,
  onPollBiliQr,
  onLoginBiliCookie,
  onLogoutBili,
  onGenerateNetEaseQr,
  onPollNetEaseQr,
  onLoginNetEaseCookie,
  onLogoutNetEase,
  onNotify,
}: AccountsPanelProps) {
  const [qrState, setQrState] = useState<{
    qrcodeKey: string;
    qrDataUrl: string;
    statusText: string;
    expired: boolean;
  } | null>(null);
  const [qrLoading, setQrLoading] = useState(false);

  const [neteaseQrState, setNeteaseQrState] = useState<{
    unikey: string;
    qrDataUrl: string;
    statusText: string;
    expired: boolean;
  } | null>(null);
  const [neteaseQrLoading, setNeteaseQrLoading] = useState(false);

  const [biliCookieInput, setBiliCookieInput] = useState('');
  const [neteaseCookieInput, setNeteaseCookieInput] = useState('');
  const [submitting, setSubmitting] = useState<'bili' | 'netease' | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const neteasePollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const stopNetEasePolling = () => {
    if (neteasePollTimerRef.current) {
      clearInterval(neteasePollTimerRef.current);
      neteasePollTimerRef.current = null;
    }
  };

  useEffect(
    () => () => {
      stopPolling();
      stopNetEasePolling();
    },
    [],
  );

  const startBiliQr = async () => {
    stopPolling();
    setQrLoading(true);
    try {
      const qr = await onGenerateBiliQr();
      setQrState({
        qrcodeKey: qr.qrcodeKey,
        qrDataUrl: qr.qrDataUrl,
        statusText: '请使用哔哩哔哩手机 App 扫描上方二维码',
        expired: false,
      });

      pollTimerRef.current = setInterval(async () => {
        try {
          const res = await onPollBiliQr(qr.qrcodeKey);
          setQrState((prev) =>
            prev
              ? {
                  ...prev,
                  statusText: res.message,
                  expired: res.status === 'expired',
                }
              : null,
          );
          if (res.status === 'confirmed') {
            stopPolling();
            setQrState(null);
            onNotify('B站账号扫码登录成功，已解锁高码率音视频与完整弹幕用户名');
          } else if (res.status === 'expired') {
            stopPolling();
          }
        } catch {
          // keep polling briefly
        }
      }, 2500);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '获取B站二维码失败');
    } finally {
      setQrLoading(false);
    }
  };

  const startNetEaseQr = async () => {
    stopNetEasePolling();
    setNeteaseQrLoading(true);
    try {
      const qr = await onGenerateNetEaseQr();
      setNeteaseQrState({
        unikey: qr.unikey,
        qrDataUrl: qr.qrDataUrl,
        statusText: '请使用网易云音乐手机 App 扫描上方二维码',
        expired: false,
      });

      neteasePollTimerRef.current = setInterval(async () => {
        try {
          const res = await onPollNetEaseQr(qr.unikey);
          setNeteaseQrState((prev) =>
            prev
              ? {
                  ...prev,
                  statusText: res.message,
                  expired: res.status === 'expired',
                }
              : null,
          );
          if (res.status === 'confirmed') {
            stopNetEasePolling();
            setNeteaseQrState(null);
            onNotify('网易云音乐账号扫码登录成功，已绑定至当前房间服务端会话');
          } else if (res.status === 'expired') {
            stopNetEasePolling();
          }
        } catch {
          // keep polling briefly
        }
      }, 2500);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '获取网易云二维码失败');
    } finally {
      setNeteaseQrLoading(false);
    }
  };

  const handleBiliCookieSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!biliCookieInput.trim()) return;
    setSubmitting('bili');
    try {
      await onLoginBiliCookie(biliCookieInput);
      setBiliCookieInput('');
      onNotify('B站 Cookie 验证通过，已绑定至当前房间服务端会话');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'B站 Cookie 验证失败');
    } finally {
      setSubmitting(null);
    }
  };

  const handleNetEaseCookieSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!neteaseCookieInput.trim()) return;
    setSubmitting('netease');
    try {
      await onLoginNetEaseCookie(neteaseCookieInput);
      setNeteaseCookieInput('');
      onNotify('网易云 MUSIC_U 验证通过，已绑定至当前房间服务端会话');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '网易云凭证验证失败');
    } finally {
      setSubmitting(null);
    }
  };

  const { bilibili, netease } = roomState.accounts;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-sm text-slate-600 dark:text-slate-300 space-y-1">
          <p className="font-medium text-slate-900 dark:text-slate-100">
            可选登录机制：游客模式可直接使用，登录后解锁更高音质与权限
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            支持零登录游客直连点歌；登录 B站账号后可解锁高清视频/高码率音频流及完整弹幕用户名显示；绑定网易云凭证后可改善曲库解析。所有登录凭证仅驻留在服务端房间内存中，绝不下发至观众端或包含在导出配置文件中。
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Bilibili Login Card */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                哔哩哔哩账号
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                支持官方扫码登录或手动填入 SESSDATA，解锁高清 BV 视频与直播弹幕鉴权
              </p>
            </div>
            {bilibili.loggedIn && (
              <button
                type="button"
                onClick={() => void onLogoutBili().then(() => onNotify('已退出 B站账号'))}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                退出登录
              </button>
            )}
          </div>

          {bilibili.loggedIn ? (
            <div className="flex items-center gap-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <CoverArt
                src={bilibili.avatarUrl}
                alt={bilibili.nickname || 'B站头像'}
                source="bilibili_video"
                className="w-12 h-12"
                roundedClass="rounded-full"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{bilibili.nickname}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                  UID {bilibili.uid} · {bilibili.vipLabel || '已登录'}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* QR Login Section */}
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col items-center text-center gap-3">
                {qrState ? (
                  <>
                    <img
                      src={qrState.qrDataUrl}
                      alt="B站扫码登录二维码"
                      className="w-44 h-44 rounded-lg border border-slate-200 bg-white p-1.5"
                    />
                    <p className="text-xs text-slate-600 dark:text-slate-300">{qrState.statusText}</p>
                    <button
                      type="button"
                      onClick={() => void startBiliQr()}
                      className="flex items-center gap-1.5 text-xs font-medium text-rose-600 hover:text-rose-700"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      刷新二维码
                    </button>
                  </>
                ) : (
                  <>
                    <QrCode className="w-8 h-8 text-slate-400" />
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                        哔哩哔哩 App 扫码登录
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        官方 Passport 扫码流程，安全无需输入密码
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void startBiliQr()}
                      disabled={qrLoading}
                      className="px-4 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors"
                    >
                      {qrLoading ? '正在生成二维码...' : '生成 B站登录二维码'}
                    </button>
                  </>
                )}
              </div>

              {/* Manual SESSDATA fallback */}
              <form onSubmit={handleBiliCookieSubmit} className="space-y-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  或粘贴 SESSDATA / Cookie 登录
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={biliCookieInput}
                    onChange={(e) => setBiliCookieInput(e.target.value)}
                    placeholder="SESSDATA=xxxx..."
                    className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-rose-500/30"
                  />
                  <button
                    type="submit"
                    disabled={submitting === 'bili'}
                    className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {submitting === 'bili' ? '验证中' : '验证绑定'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </section>

        {/* NetEase Cloud Music Account Card */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                网易云音乐账号
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                支持官方扫码登录或手动填入 MUSIC_U；免登录也可直搜，遇 VIP 曲目将自动匹配 B站替补音源
              </p>
            </div>
            {netease.loggedIn && (
              <button
                type="button"
                onClick={() => void onLogoutNetEase().then(() => onNotify('已解绑网易云账号'))}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                退出绑定
              </button>
            )}
          </div>

          {netease.loggedIn ? (
            <div className="flex items-center gap-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <CoverArt
                src={netease.avatarUrl}
                alt={netease.nickname || '网易云头像'}
                source="netease"
                className="w-12 h-12"
                roundedClass="rounded-full"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{netease.nickname}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                  ID {netease.uid} · {netease.vipLabel || '已验证'}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* NetEase QR Login Section */}
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col items-center text-center gap-3">
                {neteaseQrState ? (
                  <>
                    <img
                      src={neteaseQrState.qrDataUrl}
                      alt="网易云音乐扫码登录二维码"
                      className="w-44 h-44 rounded-lg border border-slate-200 bg-white p-1.5"
                    />
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {neteaseQrState.statusText}
                    </p>
                    <button
                      type="button"
                      onClick={() => void startNetEaseQr()}
                      className="flex items-center gap-1.5 text-xs font-medium text-rose-600 hover:text-rose-700"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      刷新二维码
                    </button>
                  </>
                ) : (
                  <>
                    <QrCode className="w-8 h-8 text-slate-400" />
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                        网易云音乐 App 扫码登录
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        使用手机网易云音乐扫一扫确认授权，无需手动提取 Cookie
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void startNetEaseQr()}
                      disabled={neteaseQrLoading}
                      className="px-4 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors"
                    >
                      {neteaseQrLoading ? '正在生成二维码...' : '生成网易云登录二维码'}
                    </button>
                  </>
                )}
              </div>

              {/* Manual MUSIC_U fallback */}
              <form onSubmit={handleNetEaseCookieSubmit} className="space-y-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  或粘贴 MUSIC_U / Cookie 登录
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={neteaseCookieInput}
                    onChange={(e) => setNeteaseCookieInput(e.target.value)}
                    placeholder="MUSIC_U=xxxx..."
                    className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-rose-500/30"
                  />
                  <button
                    type="submit"
                    disabled={submitting === 'netease'}
                    className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {submitting === 'netease' ? '验证中' : '验证绑定'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

interface PortabilityPanelProps {
  roomState: RoomState;
  desktopState: DesktopClientState;
  onSetAlwaysOnTop: (enabled: boolean) => Promise<void>;
  onSetCloseToTray: (enabled: boolean) => Promise<void>;
  onSetGlobalHotkeys: (enabled: boolean) => Promise<void>;
  onOpenDataFolder: () => Promise<boolean> | undefined;
  onSaveUpdaterConfig: (cfg: Partial<DesktopUpdaterConfig>) => Promise<void>;
  onCheckForUpdates: () => Promise<void>;
  onDownloadHotUpdate: () => Promise<void>;
  onApplyHotUpdate: () => Promise<boolean> | undefined;
  onOpenExternalUrl: (url: string) => Promise<boolean> | undefined;
  onSetPasscode: (passcode: string) => Promise<unknown>;
  onExportConfig: () => Promise<PortableRoomConfig>;
  onImportConfig: (cfg: Partial<PortableRoomConfig>) => Promise<unknown>;
  onSwitchRoom: (newCode: string) => void;
  onNotify: (msg: string) => void;
}

export function PortabilityPanel({
  roomState,
  desktopState,
  onSetAlwaysOnTop,
  onSetCloseToTray,
  onSetGlobalHotkeys,
  onOpenDataFolder,
  onSaveUpdaterConfig,
  onCheckForUpdates,
  onDownloadHotUpdate,
  onApplyHotUpdate,
  onOpenExternalUrl,
  onSetPasscode,
  onExportConfig,
  onImportConfig,
  onSwitchRoom,
  onNotify,
}: PortabilityPanelProps) {
  const [copiedKey, setCopiedKey] = useState('');
  const [selectedQrMode, setSelectedQrMode] = useState<'remote' | 'request' | 'console' | 'overlay'>('remote');
  const [qrImg, setQrImg] = useState('');
  const [passcodeDraft, setPasscodeDraft] = useState('');
  const [roomSwitchDraft, setRoomSwitchDraft] = useState(roomState.roomCode);
  const [repoDraft, setRepoDraft] = useState(desktopState.updaterConfig.githubRepo);
  const [mirrorDraft, setMirrorDraft] = useState(desktopState.updaterConfig.mirrorPrefix);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setRepoDraft(desktopState.updaterConfig.githubRepo);
    setMirrorDraft(desktopState.updaterConfig.mirrorPrefix);
  }, [desktopState.updaterConfig.githubRepo, desktopState.updaterConfig.mirrorPrefix]);

  const links = {
    console: buildModeUrl('console', roomState.roomCode),
    remote: buildModeUrl('remote', roomState.roomCode),
    request: buildModeUrl('request', roomState.roomCode),
    overlay: buildModeUrl('overlay', roomState.roomCode, roomState.overlay.skin),
  };

  useEffect(() => {
    const targetUrl = links[selectedQrMode];
    fetch(`/api/qrcode?text=${encodeURIComponent(targetUrl)}`)
      .then((r) => r.json())
      .then((d: { dataUrl?: string }) => {
        if (d.dataUrl) setQrImg(d.dataUrl);
      })
      .catch(() => {});
  }, [selectedQrMode, roomState.roomCode, roomState.overlay.skin]);

  const copyLink = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onNotify('链接已复制到剪贴板');
      setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      onNotify('复制失败，请手动选中链接复制');
    }
  };

  const handleExport = async () => {
    try {
      const data = await onExportConfig();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `syncbeat-${roomState.roomCode.toLowerCase()}-config.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('已导出便携配置快照（含点歌规则、OBS样式与空闲歌单）');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导出失败');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<PortableRoomConfig>;
      await onImportConfig(parsed);
      onNotify('配置快照导入成功，已同步至当前房间及所有已连接设备');
    } catch {
      onNotify('配置文件格式无效，请选择 SyncBeat 导出的 JSON 文件');
    } finally {
      e.target.value = '';
    }
  };

  const handleSavePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await onSetPasscode(passcodeDraft);
      setPasscodeDraft('');
      onNotify(passcodeDraft.trim() ? '已启用房间主控口令保护' : '已解除房间主控口令');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新口令失败');
    }
  };

  const roleLabels = {
    console: '主控台',
    remote: '副屏遥控',
    overlay: 'OBS组件',
    request: '观众点歌',
  };

  return (
    <div className="space-y-6">
      {/* Multi-Device URLs + Scannable QR Code */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div>
            <h3 className="text-base font-semibold">跨设备零安装分发链接</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              无需在每台电脑重装客户端，打开对应链接即可通过 WebSocket 实时同步同一房间队列与播放状态
            </p>
          </div>

          <div className="space-y-3">
            {(
              [
                {
                  key: 'remote' as const,
                  title: '副屏遥控器（平板 / 手机控制切歌、音量、插队）',
                  icon: Smartphone,
                  url: links.remote,
                },
                {
                  key: 'request' as const,
                  title: '观众自助点歌页（分享到群聊或直播简介，无需权限）',
                  icon: Laptop,
                  url: links.request,
                },
                {
                  key: 'overlay' as const,
                  title: 'OBS 透明浏览器源（粘贴到 OBS / B站直播姬）',
                  icon: Tv,
                  url: links.overlay,
                },
                {
                  key: 'console' as const,
                  title: '完整主控台（换电脑开播直接打开此房间）',
                  icon: ExternalLink,
                  url: links.console,
                },
              ]
            ).map((entry) => {
              const Icon = entry.icon;
              return (
                <div
                  key={entry.key}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                      <Icon className="w-4 h-4 text-slate-500" />
                      <span>{entry.title}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedQrMode(entry.key)}
                      className={`text-xs font-medium transition-colors whitespace-nowrap ${
                        selectedQrMode === entry.key
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      显示二维码
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={entry.url}
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                    />
                    <button
                      type="button"
                      onClick={() => void copyLink(entry.key, entry.url)}
                      className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      {copiedKey === entry.key ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" /> 已复制
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> 复制
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Live QR Code Card */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col items-center justify-between text-center gap-4">
          <div className="space-y-1">
            <h3 className="text-base font-semibold">扫码即连设备</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              当前二维码：{roleLabels[selectedQrMode]}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-white border border-slate-200">
            {qrImg ? (
              <img src={qrImg} alt="多端同步二维码" className="w-44 h-44" />
            ) : (
              <div className="w-44 h-44 flex items-center justify-center text-xs text-slate-400">
                生成二维码中...
              </div>
            )}
          </div>
          <div className="w-full pt-3 border-t border-slate-100 dark:border-slate-800 text-left space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">当前在线终端</span>
              <span className="font-mono tabular-nums text-slate-500">
                {roomState.devices.length} 台
              </span>
            </div>
            <div className="space-y-1 max-h-28 overflow-y-auto">
              {roomState.devices.map((dev) => (
                <div
                  key={dev.clientId}
                  className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400"
                >
                  <span className="truncate">{dev.label}</span>
                  <span className="font-mono tabular-nums shrink-0">{formatTimeClock(dev.connectedAt)}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Room Switcher + Host Passcode + Portable JSON Export/Import */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="text-sm font-semibold">切换或创建同步房间号</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            在多台设备输入相同的房间代码即可自动加入同一个实时点歌台。
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={roomSwitchDraft}
              onChange={(e) => setRoomSwitchDraft(e.target.value.toUpperCase())}
              placeholder="例如 STUDIO-01"
              className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <button
              type="button"
              onClick={() => onSwitchRoom(roomSwitchDraft)}
              className="px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 whitespace-nowrap"
            >
              进入房间
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-semibold">
              主控口令保护（{roomState.hasHostPasscode ? '已开启' : '未设置'}）
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            开启后，只有输入口令的主控台/副屏可切歌或修改规则，观众页不受影响。留空提交可解除。
          </p>
          <form onSubmit={handleSavePasscode} className="flex gap-2">
            <input
              type="password"
              value={passcodeDraft}
              onChange={(e) => setPasscodeDraft(e.target.value)}
              placeholder={roomState.hasHostPasscode ? '输入新口令或留空解除' : '设置主控口令'}
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <button
              type="submit"
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              保存口令
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="text-sm font-semibold">便携配置快照迁移（JSON）</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            一键导出当前房间的点歌规则、OBS 皮肤配置与空闲歌单，换设备或备份秒级恢复。
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleExport()}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              导出配置
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              导入恢复
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              onChange={(e) => void handleImportFile(e)}
              className="hidden"
            />
          </div>
        </section>
      </div>

      {/* Standalone Desktop Client Native Controls */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Monitor className="w-4 h-4 text-slate-500" />
              <h3 className="text-base font-semibold">独立桌面客户端控制</h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {desktopState.isDesktop
                ? `当前运行于 Electron 原生桌面客户端（本地服务端口 ${desktopState.serverPort}，后台音频防休眠已激活）`
                : '当前为浏览器预览态；运行 Electron 独立客户端（Windows .exe / macOS .dmg）时将自动激活系统托盘、全局快捷键与无边框置顶窗口'}
            </p>
          </div>
          {desktopState.isDesktop && (
            <button
              type="button"
              onClick={() => void onOpenDataFolder()}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              打开本地数据目录
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <label
            className={`flex items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 ${
              desktopState.isDesktop ? 'cursor-pointer' : 'opacity-65 cursor-not-allowed'
            }`}
          >
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-200">关闭时最小化到系统托盘</div>
              <div className="text-slate-500 dark:text-slate-400 mt-0.5">后台稳定播歌与监听弹幕</div>
            </div>
            <input
              type="checkbox"
              disabled={!desktopState.isDesktop}
              checked={desktopState.closeToTray}
              onChange={(e) => {
                void onSetCloseToTray(e.target.checked);
                onNotify(e.target.checked ? '已开启关闭缩入系统托盘' : '关闭窗口将直接退出客户端');
              }}
              className="accent-rose-600 shrink-0"
            />
          </label>

          <label
            className={`flex items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 ${
              desktopState.isDesktop ? 'cursor-pointer' : 'opacity-65 cursor-not-allowed'
            }`}
          >
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-200">窗口始终置顶</div>
              <div className="text-slate-500 dark:text-slate-400 mt-0.5">单屏直播时方便随时切歌</div>
            </div>
            <input
              type="checkbox"
              disabled={!desktopState.isDesktop}
              checked={desktopState.alwaysOnTop}
              onChange={(e) => {
                void onSetAlwaysOnTop(e.target.checked);
                onNotify(e.target.checked ? '已开启客户端窗口置顶' : '已取消客户端窗口置顶');
              }}
              className="accent-rose-600 shrink-0"
            />
          </label>

          <label
            className={`flex items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 ${
              desktopState.isDesktop ? 'cursor-pointer' : 'opacity-65 cursor-not-allowed'
            }`}
          >
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-200">全局游戏内快捷键</div>
              <div className="text-slate-500 dark:text-slate-400 mt-0.5">全屏游戏无需切窗控歌</div>
            </div>
            <input
              type="checkbox"
              disabled={!desktopState.isDesktop}
              checked={desktopState.globalHotkeysEnabled}
              onChange={(e) => {
                void onSetGlobalHotkeys(e.target.checked);
                onNotify(e.target.checked ? '已启用全局快捷键' : '已停用全局快捷键');
              }}
              className="accent-rose-600 shrink-0"
            />
          </label>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
            <Keyboard className="w-3.5 h-3.5" />
            <span>全局快捷键映射</span>
          </div>
          <span>
            切下一首 <span className="font-mono text-slate-800 dark:text-slate-200 ml-1">{desktopState.hotkeys.nextTrack}</span>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            播放 / 暂停 <span className="font-mono text-slate-800 dark:text-slate-200 ml-1">{desktopState.hotkeys.togglePlay}</span>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            静音切换 <span className="font-mono text-slate-800 dark:text-slate-200 ml-1">{desktopState.hotkeys.toggleMute}</span>
          </span>
        </div>

        {/* Desktop Lightweight Hot-Update (~2MB Bundle) */}
        <div className="pt-5 border-t border-slate-100 dark:border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ArrowUpCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  桌面端轻量热更新
                </h4>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  核心 v{desktopState.updateState.currentAppVersion} · 外壳 v{desktopState.updateState.shellVersion}
                  {desktopState.updateState.runtimeMode === 'hot-updated' ? '（热更新已生效）' : ''}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                自动从 GitHub Releases 拉取约 2MB 的应用热更包并执行 SHA-256 校验，便携版与安装版均无需重新下载完整安装包；若启动异常将自动回滚。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={
                  !desktopState.isDesktop ||
                  desktopState.updateState.status === 'checking' ||
                  desktopState.updateState.status === 'downloading'
                }
                onClick={() => void onCheckForUpdates()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${desktopState.updateState.status === 'checking' ? 'animate-spin' : ''}`}
                />
                {desktopState.updateState.status === 'checking' ? '检查中...' : '检查更新'}
              </button>

              {desktopState.updateState.status === 'available' && (
                <button
                  type="button"
                  onClick={() => void onDownloadHotUpdate()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  下载热更新 v{desktopState.updateState.latestVersion}
                  {desktopState.updateState.bundleSize > 0
                    ? `（${(desktopState.updateState.bundleSize / 1024 / 1024).toFixed(2)} MB）`
                    : ''}
                </button>
              )}

              {desktopState.updateState.status === 'ready-to-restart' && (
                <button
                  type="button"
                  onClick={() => void onApplyHotUpdate()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  立即重启生效
                </button>
              )}

              {desktopState.updateState.status === 'shell-update-required' &&
                desktopState.updateState.releasePageUrl && (
                  <button
                    type="button"
                    onClick={() => void onOpenExternalUrl(desktopState.updateState.releasePageUrl)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    前往下载新版安装包
                  </button>
                )}
            </div>
          </div>

          {/* Live status / progress banner */}
          {(desktopState.updateState.message || desktopState.updateState.status === 'downloading') && (
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={
                    desktopState.updateState.status === 'error'
                      ? 'text-rose-600 dark:text-rose-400 font-medium'
                      : desktopState.updateState.status === 'ready-to-restart' ||
                          desktopState.updateState.status === 'available'
                        ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                        : 'text-slate-700 dark:text-slate-300'
                  }
                >
                  {desktopState.updateState.message}
                </span>
                {desktopState.updateState.status === 'downloading' && (
                  <span className="font-mono tabular-nums text-slate-500">
                    {desktopState.updateState.downloadPercent}%
                  </span>
                )}
              </div>
              {desktopState.updateState.status === 'downloading' && (
                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 rounded-full transition-[width] duration-200"
                    style={{ width: `${desktopState.updateState.downloadPercent}%` }}
                  />
                </div>
              )}
              {desktopState.updateState.releaseNotes && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  更新说明：{desktopState.updateState.releaseNotes}
                </p>
              )}
            </div>
          )}

          {/* GitHub Repo + Optional China Mirror Source Settings */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void onSaveUpdaterConfig({
                githubRepo: repoDraft.trim(),
                mirrorPrefix: mirrorDraft.trim(),
              }).then(() => onNotify('热更新源配置已保存'));
            }}
            className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-xs items-end"
          >
            <div className="md:col-span-4 space-y-1">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                GitHub 仓库（CI 打包时自动写入）
              </label>
              <input
                type="text"
                disabled={!desktopState.isDesktop}
                value={repoDraft}
                onChange={(e) => setRepoDraft(e.target.value)}
                placeholder="例如 yourname/syncbeat-live"
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 disabled:opacity-60"
              />
            </div>
            <div className="md:col-span-5 space-y-1">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                国内下载加速镜像前缀（可选，留空直连 GitHub）
              </label>
              <input
                type="text"
                disabled={!desktopState.isDesktop}
                value={mirrorDraft}
                onChange={(e) => setMirrorDraft(e.target.value)}
                placeholder="例如 https://gh-proxy.com/"
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 disabled:opacity-60"
              />
            </div>
            <div className="md:col-span-3 flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  disabled={!desktopState.isDesktop}
                  checked={desktopState.updaterConfig.autoCheckUpdates}
                  onChange={(e) => {
                    void onSaveUpdaterConfig({ autoCheckUpdates: e.target.checked });
                    onNotify(e.target.checked ? '已开启启动时自动检查热更新' : '已关闭自动检查更新');
                  }}
                  className="accent-rose-600"
                />
                启动自动检测
              </label>
              <button
                type="submit"
                disabled={!desktopState.isDesktop}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                保存源
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}
