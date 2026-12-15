import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  Keyboard,
  Laptop,
  LogOut,
  Monitor,
  QrCode,
  Radio,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tv,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DesktopClientState, DesktopUpdaterConfig } from '../hooks/useDesktopBridge';
import type {
  ConfigurableMediaSource,
  PortableRoomConfig,
  RequestRuleConfig,
  RoomState,
} from '../types';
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
  onLoginQQCookie: (cookie: string) => Promise<unknown>;
  onLogoutQQ: () => Promise<unknown>;
  onLoginKugouCookie: (cookie: string) => Promise<unknown>;
  onLogoutKugou: () => Promise<unknown>;
  onSaveFoliaConfig: (cfg: {
    enabled?: boolean;
    baseUrl?: string;
    token?: string;
    clearToken?: boolean;
    syncPlaybackToFolia?: boolean;
  }) => Promise<unknown>;
  onTestFolia: () => Promise<unknown>;
  onUpdateRules: (patch: Partial<RequestRuleConfig>) => Promise<unknown>;
  onNotify: (msg: string) => void;
}

const SOURCE_OPTIONS: Array<{
  id: ConfigurableMediaSource;
  label: string;
  desc: string;
}> = [
  { id: 'netease', label: '网易云音乐', desc: '免登录检索 / VIP 凭证解锁' },
  { id: 'qqmusic', label: 'QQ 音乐', desc: '免登录检索 / 绿钻 Cookie 解锁' },
  { id: 'kugou', label: '酷狗音乐', desc: '免登录检索 / 酷狗 Cookie 解锁' },
  { id: 'bilibili_video', label: 'B站视频 / BV', desc: 'BV/av 视频与纯音频提取' },
  { id: 'bilibili_audio', label: 'B站音频区', desc: 'au 音频号直连解析' },
  { id: 'folia', label: 'Folia 舞台曲库', desc: '本机 Folia Stage 本地联动' },
];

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
  onLoginQQCookie,
  onLogoutQQ,
  onLoginKugouCookie,
  onLogoutKugou,
  onSaveFoliaConfig,
  onTestFolia,
  onUpdateRules,
  onNotify,
}: AccountsPanelProps) {
  const [sourceSettingsOpen, setSourceSettingsOpen] = useState(false);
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
  const [qqCookieInput, setQqCookieInput] = useState('');
  const [kugouCookieInput, setKugouCookieInput] = useState('');
  const [foliaUrlDraft, setFoliaUrlDraft] = useState(roomState.foliaBridge.baseUrl);
  const [foliaTokenDraft, setFoliaTokenDraft] = useState('');
  const [foliaBusy, setFoliaBusy] = useState(false);
  const [submitting, setSubmitting] = useState<'bili' | 'netease' | 'qq' | 'kugou' | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const neteasePollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setFoliaUrlDraft(roomState.foliaBridge.baseUrl);
  }, [roomState.foliaBridge.baseUrl]);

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

  const handleQQCookieSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qqCookieInput.trim()) return;
    setSubmitting('qq');
    try {
      await onLoginQQCookie(qqCookieInput);
      setQqCookieInput('');
      onNotify('QQ音乐 Cookie 验证通过，已绑定至当前房间服务端会话');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'QQ音乐凭证验证失败');
    } finally {
      setSubmitting(null);
    }
  };

  const handleKugouCookieSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kugouCookieInput.trim()) return;
    setSubmitting('kugou');
    try {
      await onLoginKugouCookie(kugouCookieInput);
      setKugouCookieInput('');
      onNotify('酷狗音乐 Cookie 验证通过，已绑定至当前房间服务端会话');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '酷狗音乐凭证验证失败');
    } finally {
      setSubmitting(null);
    }
  };

  const handleSaveFolia = async (e: React.FormEvent) => {
    e.preventDefault();
    setFoliaBusy(true);
    try {
      await onSaveFoliaConfig({
        enabled: true,
        baseUrl: foliaUrlDraft.trim(),
        ...(foliaTokenDraft.trim() ? { token: foliaTokenDraft.trim() } : {}),
      });
      setFoliaTokenDraft('');
      onNotify('Folia Stage 配置已保存并完成连接检测');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存 Folia 配置失败');
    } finally {
      setFoliaBusy(false);
    }
  };

  const { bilibili, netease, qqmusic, kugou } = roomState.accounts;
  const folia = roomState.foliaBridge;
  const enabledSources: ConfigurableMediaSource[] =
    roomState.rules.enabledSources && roomState.rules.enabledSources.length > 0
      ? roomState.rules.enabledSources
      : SOURCE_OPTIONS.map((s) => s.id);
  const biliFallbackEnabled = Boolean(roomState.rules.autoVipFallback);

  const handleToggleSource = (sourceId: ConfigurableMediaSource) => {
    const exists = enabledSources.includes(sourceId);
    if (exists && enabledSources.length <= 1) {
      onNotify('至少需要保留一个启用的点歌音源');
      return;
    }
    const next = exists
      ? enabledSources.filter((s) => s !== sourceId)
      : [...enabledSources, sourceId];
    void onUpdateRules({ enabledSources: next }).catch((err) =>
      onNotify(err instanceof Error ? err.message : '更新音源配置失败'),
    );
  };

  const handleEnableAllSources = () => {
    void onUpdateRules({ enabledSources: SOURCE_OPTIONS.map((s) => s.id) })
      .then(() => onNotify('已启用全部音源'))
      .catch((err) => onNotify(err instanceof Error ? err.message : '更新音源配置失败'));
  };

  const handleToggleBiliFallback = (checked: boolean) => {
    void onUpdateRules({ autoVipFallback: checked })
      .then(() => {
        if (!checked) {
          onNotify('已关闭 B站替补音源：部分 VIP / 版权受限曲目可能出现无可用音源的问题');
        } else {
          onNotify('已开启 B站替补音源自动匹配');
        }
      })
      .catch((err) => onNotify(err instanceof Error ? err.message : '更新替补音源开关失败'));
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-sm text-slate-600 dark:text-slate-300 space-y-1 min-w-0">
              <p className="font-medium text-slate-900 dark:text-slate-100">
                多音源可选登录与本地联动：免登录即搜即播，绑定账号或联动 Folia 进一步解锁曲库
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                支持零登录直连搜索网易云、QQ音乐、酷狗与 B站，VIP 曲目自动匹配 B站替补音源；可选绑定各平台凭证或接入本机 Folia Stage API。所有已登录账号凭证与令牌均经本机加密保存（桌面端由系统密钥环保护），重启软件自动恢复登录状态，绝不下发至观众端或写入导出文件。
              </p>
              <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  当前已启用音源：
                  <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                    {enabledSources.length} / {SOURCE_OPTIONS.length}
                  </span>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  B站替补音源：
                  <span
                    className={
                      biliFallbackEnabled
                        ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                        : 'text-amber-600 dark:text-amber-400 font-medium'
                    }
                  >
                    {biliFallbackEnabled ? '已开启' : '未勾选'}
                  </span>
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSourceSettingsOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 self-start ${
              sourceSettingsOpen
                ? 'border-rose-600 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            {sourceSettingsOpen ? '收起音源设置' : '音源设置'}
          </button>
        </div>

        {/* Warning strip shown whenever Bilibili fallback is unchecked */}
        {!biliFallbackEnabled && (
          <div className="rounded-lg border border-amber-300 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/35 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <span>
              提醒：当前未勾选「B站替补音源」，当网易云、QQ音乐、酷狗等音源遇到 VIP、版权或地区限制时，可能会出现无可用音源而无法播放的问题。
            </span>
          </div>
        )}

        {/* Expandable Source Selection & Fallback Settings */}
        {sourceSettingsOpen && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  可选启用音源（同步生效于搜索、弹幕点歌与观众点歌页）
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  仅勾选你希望开放的平台，未勾选的音源不会参与智能聚合与检索（至少保留 1 个）
                </p>
              </div>
              {enabledSources.length < SOURCE_OPTIONS.length && (
                <button
                  type="button"
                  onClick={handleEnableAllSources}
                  className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline whitespace-nowrap"
                >
                  全部启用
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {SOURCE_OPTIONS.map((opt) => {
                const checked = enabledSources.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'border-rose-500/60 bg-rose-50/40 dark:bg-rose-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleSource(opt.id)}
                      className="accent-rose-600 mt-0.5 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        {opt.label}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {opt.desc}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-2">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={biliFallbackEnabled}
                  onChange={(e) => handleToggleBiliFallback(e.target.checked)}
                  className="accent-rose-600 mt-0.5 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    启用 B站替补音源（推荐保持勾选）
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    当网易云、QQ音乐、酷狗、Folia 等音源不可用或受 VIP/版权/地区限制时，自动检索并切换至 B站匹配音源。
                    <span className="text-amber-700 dark:text-amber-300 font-medium">
                      {' '}
                      注意：当不勾选 B站替补音源时，可能会出现无可用音源的问题。
                    </span>
                  </p>
                </div>
              </label>
            </div>
          </div>
        )}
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

      {/* QQ Music & Kugou Music Optional Cookie Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* QQ Music Card */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                QQ 音乐音源
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                免登录即可搜索 QQ 音乐曲库并支持链接直解；可选填入网页端 Cookie 提升直连播放成功率，VIP 曲目自动匹配 B站替补源
              </p>
            </div>
            {qqmusic.loggedIn && (
              <button
                type="button"
                onClick={() => void onLogoutQQ().then(() => onNotify('已解绑 QQ音乐凭证'))}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                解绑
              </button>
            )}
          </div>

          {qqmusic.loggedIn ? (
            <div className="flex items-center gap-3.5 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <CoverArt
                src={qqmusic.avatarUrl}
                alt={qqmusic.nickname || 'QQ音乐'}
                source="qqmusic"
                className="w-10 h-10"
                roundedClass="rounded-full"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{qqmusic.nickname}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                  {qqmusic.uid ? `UIN ${qqmusic.uid} · ` : ''}
                  {qqmusic.vipLabel || 'Cookie 已绑定'}
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleQQCookieSubmit} className="space-y-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                粘贴 QQ 音乐 Cookie（含 uin 与 qm_keyst / qqmusic_key）
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={qqCookieInput}
                  onChange={(e) => setQqCookieInput(e.target.value)}
                  placeholder="uin=123456; qm_keyst=Q_H_L_..."
                  className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                />
                <button
                  type="submit"
                  disabled={submitting === 'qq'}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  {submitting === 'qq' ? '验证中' : '验证绑定'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Kugou Music Card */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                酷狗音乐音源
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                免登录即可检索酷狗全网曲库；可选绑定网页端 Cookie（含 kg_mid / token）以解锁更高直连解析率，受限曲目自动回退 B站源
              </p>
            </div>
            {kugou.loggedIn && (
              <button
                type="button"
                onClick={() => void onLogoutKugou().then(() => onNotify('已解绑酷狗音乐凭证'))}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                解绑
              </button>
            )}
          </div>

          {kugou.loggedIn ? (
            <div className="flex items-center gap-3.5 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <CoverArt
                src={kugou.avatarUrl}
                alt={kugou.nickname || '酷狗音乐'}
                source="kugou"
                className="w-10 h-10"
                roundedClass="rounded-full"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{kugou.nickname}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                  {kugou.uid ? `ID ${kugou.uid} · ` : ''}
                  {kugou.vipLabel || 'Cookie 已绑定'}
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleKugouCookieSubmit} className="space-y-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                粘贴酷狗音乐 Cookie（含 kg_mid / KugooID / token）
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={kugouCookieInput}
                  onChange={(e) => setKugouCookieInput(e.target.value)}
                  placeholder="kg_mid=...; token=..."
                  className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
                <button
                  type="submit"
                  disabled={submitting === 'kugou'}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  {submitting === 'kugou' ? '验证中' : '验证绑定'}
                </button>
              </div>
            </form>
          )}
        </section>
      </div>

      {/* Folia Stage Local API Integration Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Folia 舞台联动（Stage Mode API）
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              对接本机运行的开源播放器 Folia（默认 <span className="font-mono">http://127.0.0.1:32107</span>），支持直接在聚合库中检索 Folia 多平台音源，或把本台正在播放的曲目同步推送至 Folia 舞台展示沉浸式动态歌词。仅允许本机回环地址连接。
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              <Radio
                className={`w-3.5 h-3.5 ${
                  folia.connected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                }`}
              />
              <span className={folia.connected ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}>
                {folia.connected ? 'Folia 已连通' : folia.enabled ? '等待连接' : '未启用'}
              </span>
            </span>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={folia.enabled}
                onChange={(e) => {
                  void onSaveFoliaConfig({ enabled: e.target.checked })
                    .then(() => onNotify(e.target.checked ? '已开启 Folia 舞台联动' : '已停用 Folia 舞台联动'))
                    .catch((err) => onNotify(err instanceof Error ? err.message : '切换失败'));
                }}
                className="accent-violet-600"
              />
              启用联动
            </label>
          </div>
        </div>

        <form onSubmit={handleSaveFolia} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
          <div className="md:col-span-4 space-y-1">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              本机 Stage API 地址（仅支持 127.0.0.1 / localhost）
            </label>
            <input
              type="text"
              value={foliaUrlDraft}
              onChange={(e) => setFoliaUrlDraft(e.target.value)}
              placeholder="http://127.0.0.1:32107"
              className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>
          <div className="md:col-span-5 space-y-1">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Bearer Token（在 Folia Stage 设置中复制{folia.hasToken ? ' · 已配置' : ''}）
            </label>
            <input
              type="password"
              value={foliaTokenDraft}
              onChange={(e) => setFoliaTokenDraft(e.target.value)}
              placeholder={folia.hasToken ? '留空保持已保存令牌，或输入新令牌覆盖' : '若 Folia 开启鉴权请粘贴 Token'}
              className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>
          <div className="md:col-span-3 flex items-center gap-2">
            <button
              type="submit"
              disabled={foliaBusy}
              className="flex-1 px-3 py-2 text-xs font-medium rounded-lg bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {foliaBusy ? '连接中...' : '保存并连通'}
            </button>
            <button
              type="button"
              disabled={foliaBusy}
              onClick={() => {
                setFoliaBusy(true);
                void onTestFolia()
                  .then(() => onNotify('已完成 Folia Stage 健康检查'))
                  .catch((err) => onNotify(err instanceof Error ? err.message : '检测失败'))
                  .finally(() => setFoliaBusy(false));
              }}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              测试
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={folia.syncPlaybackToFolia}
              onChange={(e) => {
                void onSaveFoliaConfig({ syncPlaybackToFolia: e.target.checked })
                  .then(() =>
                    onNotify(
                      e.target.checked
                        ? '已开启播歌同步至 Folia 舞台（自动联动歌词与播控）'
                        : '已关闭自动同步推送到 Folia',
                    ),
                  )
                  .catch((err) => onNotify(err instanceof Error ? err.message : '更新失败'));
              }}
              className="accent-violet-600"
            />
            <span>切歌/播放暂停时自动同步推送到 Folia 舞台（可用于联动歌词展示与远程播放）</span>
          </label>
          {folia.hasToken && (
            <button
              type="button"
              onClick={() =>
                void onSaveFoliaConfig({ clearToken: true }).then(() => onNotify('已清除 Folia Token'))
              }
              className="text-slate-500 hover:text-rose-600 underline underline-offset-2"
            >
              清除已存 Token
            </button>
          )}
        </div>

        {folia.statusMessage && (
          <div className="px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-300">
            {folia.statusMessage}
          </div>
        )}
      </section>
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
  onSetPasscode: (passcode: string) => Promise<unknown>;
  onLogoutHost?: () => Promise<void>;
  onBindIdentityCode: (identityCode: string) => Promise<{
    roomCode: string;
    token: string;
    isNewRoom: boolean;
    migrated: boolean;
  }>;
  onExportConfig: () => Promise<PortableRoomConfig>;
  onImportConfig: (cfg: Partial<PortableRoomConfig>) => Promise<unknown>;
  onSwitchRoom: (newCode: string, hostToken?: string) => void;
  onNotify: (msg: string) => void;
}

export function PortabilityPanel({
  roomState,
  desktopState,
  onSetAlwaysOnTop,
  onSetCloseToTray,
  onSetGlobalHotkeys,
  onOpenDataFolder,
  onSetPasscode,
  onLogoutHost,
  onBindIdentityCode,
  onExportConfig,
  onImportConfig,
  onSwitchRoom,
  onNotify,
}: PortabilityPanelProps) {
  const [copiedKey, setCopiedKey] = useState('');
  const [selectedQrMode, setSelectedQrMode] = useState<'remote' | 'request' | 'console' | 'overlay'>('remote');
  const [qrImg, setQrImg] = useState('');
  const [passcodeDraft, setPasscodeDraft] = useState('');
  const [identityCodeDraft, setIdentityCodeDraft] = useState('');
  const [showIdentityCode, setShowIdentityCode] = useState(false);
  const [bindingIdentity, setBindingIdentity] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const overlayCustomSize =
    roomState.overlay.customSizeEnabled &&
    typeof roomState.overlay.customWidth === 'number' &&
    typeof roomState.overlay.customHeight === 'number'
      ? { width: roomState.overlay.customWidth, height: roomState.overlay.customHeight }
      : null;

  const links = {
    console: buildModeUrl('console', roomState.roomCode),
    remote: buildModeUrl('remote', roomState.roomCode),
    request: buildModeUrl('request', roomState.roomCode),
    overlay: buildModeUrl(
      'overlay',
      roomState.roomCode,
      roomState.overlay.skin,
      roomState.overlay.layoutMode || 'vertical',
      overlayCustomSize,
    ),
  };

  useEffect(() => {
    const targetUrl = links[selectedQrMode];
    fetch(`/api/qrcode?text=${encodeURIComponent(targetUrl)}`)
      .then((r) => r.json())
      .then((d: { dataUrl?: string }) => {
        if (d.dataUrl) setQrImg(d.dataUrl);
      })
      .catch(() => {});
  }, [
    selectedQrMode,
    roomState.roomCode,
    roomState.overlay.skin,
    roomState.overlay.layoutMode,
    roomState.overlay.customSizeEnabled,
    roomState.overlay.customWidth,
    roomState.overlay.customHeight,
  ]);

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
      onNotify('配置文件格式无效，请选择 Vespertide 导出的 JSON 文件');
    } finally {
      e.target.value = '';
    }
  };

  const handleSavePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await onSetPasscode(passcodeDraft);
      setPasscodeDraft('');
      onNotify(
        passcodeDraft.trim()
          ? '已保存自定义主控口令'
          : roomState.identityBound
            ? '已清除额外口令，当前仍由 B站身份码保护主控权限'
            : '已解除房间主控口令',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新口令失败');
    }
  };

  const handleBindIdentityCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = identityCodeDraft.trim();
    if (!raw) {
      onNotify('请先粘贴你的哔哩哔哩直播间身份码');
      return;
    }
    setBindingIdentity(true);
    try {
      const res = await onBindIdentityCode(raw);
      setIdentityCodeDraft('');
      setShowIdentityCode(false);
      onSwitchRoom(res.roomCode, res.token);
      if (res.isNewRoom) {
        onNotify(
          res.migrated
            ? `已通过 B站身份码创建专属私密房间（${res.roomCode}）并同步当前配置`
            : `已通过 B站身份码创建专属私密房间（${res.roomCode}），并自动开启主控保护`,
        );
      } else {
        onNotify(`身份码验证成功，已进入专属私密房间（${res.roomCode}）`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '身份码绑定失败');
    } finally {
      setBindingIdentity(false);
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

      {/* Bilibili Identity Code Room Binding + Host Passcode + Portable JSON Export/Import */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <h3 className="text-sm font-semibold truncate">连接哔哩哔哩直播间身份码</h3>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
              {roomState.identityBound ? '已加密绑定' : '临时私密'}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            粘贴你在 B站主播中心获取的直播间身份码，系统将在服务端单向加密派生专属房间号（
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
              {roomState.roomCode}
            </span>
            ）并自动开启主控保护，原始身份码绝不写入链接或二维码。
          </p>
          <form onSubmit={(e) => void handleBindIdentityCode(e)} className="space-y-2">
            <div className="flex gap-2">
              <div className="relative flex-1 min-w-0">
                <input
                  type={showIdentityCode ? 'text' : 'password'}
                  value={identityCodeDraft}
                  onChange={(e) => setIdentityCodeDraft(e.target.value)}
                  placeholder="粘贴 B站直播间身份码（仅服务端单向加密）"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full pl-3 pr-9 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => setShowIdentityCode((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label={showIdentityCode ? '隐藏身份码' : '显示身份码'}
                >
                  {showIdentityCode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                type="submit"
                disabled={bindingIdentity}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {bindingIdentity ? '校验中...' : roomState.identityBound ? '验证 / 切换' : '绑定进入'}
              </button>
            </div>
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              {roomState.identityBound
                ? '换电脑或使用副屏时再次输入同一身份码即可安全同步并解锁主控权限。'
                : '未绑定前每次独立生成随机临时房间，不会与其他用户共用默认房间。'}
            </p>
          </form>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-slate-500" />
              <h3 className="text-sm font-semibold">
                主控口令保护（{roomState.hasHostPasscode ? '已开启' : '未设置'}）
              </h3>
            </div>
            {roomState.hasHostPasscode && onLogoutHost && (
              <button
                type="button"
                onClick={() =>
                  void onLogoutHost()
                    .then(() => onNotify('已锁定本机主控会话，下次操作需重新验证口令'))
                    .catch((err) => onNotify(err instanceof Error ? err.message : '锁定会话失败'))
                }
                className="text-[11px] text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 transition-colors whitespace-nowrap"
              >
                立即锁定本机
              </button>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {roomState.identityBound
              ? '已默认使用你的 B站身份码保护主控权限；本机验证后会自动保持 30 天免重复登录，也可设置独立主控口令供副屏快捷解锁。'
              : '开启后，只有输入口令的主控台/副屏可切歌或修改规则（本机验证后自动保持 30 天免重复登录），观众页不受影响。留空提交可解除。'}
          </p>
          <form onSubmit={handleSavePasscode} className="flex gap-2">
            <input
              type="password"
              value={passcodeDraft}
              onChange={(e) => setPasscodeDraft(e.target.value)}
              placeholder={roomState.hasHostPasscode ? '输入新口令或留空清除额外口令' : '设置主控口令'}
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
          <h3 className="text-sm font-semibold">房间配置快照迁移（JSON）</h3>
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
      </section>
    </div>
  );
}

interface UpdaterPanelProps {
  desktopState: DesktopClientState;
  onSaveUpdaterConfig: (cfg: Partial<DesktopUpdaterConfig>) => Promise<void>;
  onCheckForUpdates: () => Promise<void>;
  onDownloadHotUpdate: () => Promise<void>;
  onApplyHotUpdate: () => Promise<boolean> | undefined;
  onOpenExternalUrl: (url: string) => Promise<boolean> | undefined;
  onNotify: (msg: string) => void;
}

export function UpdaterPanel({
  desktopState,
  onSaveUpdaterConfig,
  onCheckForUpdates,
  onDownloadHotUpdate,
  onApplyHotUpdate,
  onOpenExternalUrl,
  onNotify,
}: UpdaterPanelProps) {
  const [repoDraft, setRepoDraft] = useState(desktopState.updaterConfig.githubRepo);
  const [mirrorDraft, setMirrorDraft] = useState(desktopState.updaterConfig.mirrorPrefix);

  useEffect(() => {
    setRepoDraft(desktopState.updaterConfig.githubRepo);
    setMirrorDraft(desktopState.updaterConfig.mirrorPrefix);
  }, [desktopState.updaterConfig.githubRepo, desktopState.updaterConfig.mirrorPrefix]);

  const upd = desktopState.updateState;

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <ArrowUpCircle className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                桌面端轻量热更新中心
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              从 GitHub Releases 自动拉取约 2MB 的核心热更包并执行 SHA-256 完整性校验，Windows 标准安装版（NSIS）与 macOS 安装版均无需手动重下完整安装包；若新版异常将自动回滚至上一可用版本。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={
                !desktopState.isDesktop ||
                upd.status === 'checking' ||
                upd.status === 'downloading'
              }
              onClick={() => void onCheckForUpdates()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${upd.status === 'checking' ? 'animate-spin' : ''}`} />
              {upd.status === 'checking' ? '检查更新中...' : '立即检查更新'}
            </button>

            {upd.status === 'available' && (
              <button
                type="button"
                onClick={() => void onDownloadHotUpdate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                下载热更新 v{upd.latestVersion}
                {upd.bundleSize > 0
                  ? `（${(upd.bundleSize / 1024 / 1024).toFixed(2)} MB）`
                  : ''}
              </button>
            )}

            {upd.status === 'ready-to-restart' && (
              <button
                type="button"
                onClick={() => void onApplyHotUpdate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                立即重启生效
              </button>
            )}

            {upd.status === 'shell-update-required' && upd.releasePageUrl && (
              <button
                type="button"
                onClick={() => void onOpenExternalUrl(upd.releasePageUrl)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                前往下载新版安装包
              </button>
            )}
          </div>
        </div>

        {/* Version Overview Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
            <div className="text-slate-500 dark:text-slate-400">当前核心版本</div>
            <div className="text-base font-semibold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
              v{upd.currentAppVersion}
            </div>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
            <div className="text-slate-500 dark:text-slate-400">桌面外壳版本</div>
            <div className="text-base font-semibold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
              v{upd.shellVersion}
            </div>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
            <div className="text-slate-500 dark:text-slate-400">运行模式</div>
            <div className="text-sm font-semibold mt-1.5 text-slate-900 dark:text-slate-100">
              {!desktopState.isDesktop
                ? '浏览器预览态（热更新仅桌面端可用）'
                : upd.runtimeMode === 'hot-updated'
                  ? '热更新核心运行中'
                  : '安装包内置核心'}
            </div>
          </div>
        </div>

        {/* Live Status & Download Progress */}
        {(upd.message || upd.status === 'downloading') && (
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span
                className={
                  upd.status === 'error'
                    ? 'text-rose-600 dark:text-rose-400 font-medium'
                    : upd.status === 'ready-to-restart' || upd.status === 'available'
                      ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                      : 'text-slate-700 dark:text-slate-300'
                }
              >
                {upd.message}
              </span>
              {upd.status === 'downloading' && (
                <span className="font-mono tabular-nums text-slate-500">{upd.downloadPercent}%</span>
              )}
            </div>
            {upd.status === 'downloading' && (
              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full transition-[width] duration-200"
                  style={{ width: `${upd.downloadPercent}%` }}
                />
              </div>
            )}
            {upd.releaseNotes && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed whitespace-pre-line">
                更新说明：{upd.releaseNotes}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Update Source Settings */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">更新源与加速镜像设置</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            通过 GitHub Actions 发布版本时会自动注入仓库路径；国内网络可填写 HTTPS 镜像前缀以加速下载。
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSaveUpdaterConfig({
              githubRepo: repoDraft.trim(),
              mirrorPrefix: mirrorDraft.trim(),
            }).then(() => onNotify('热更新源配置已保存'));
          }}
          className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs items-end"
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
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              保存源
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
