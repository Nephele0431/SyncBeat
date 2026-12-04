import { type CSSProperties, useEffect, useState } from 'react';
import { useRoomSync } from '../hooks/useRoomSync';
import { useSkinMods } from '../hooks/useSkinMods';
import type {
  BuiltinOverlaySkin,
  OverlayConfig,
  OverlaySkin,
  OverlaySkinMod,
  RoomState,
} from '../types';
import { formatDuration, formatSourceLabel, isSafeMediaHref } from '../utils/format';
import { CoverArt } from './CoverArt';

interface ObsOverlayRendererProps {
  roomState: RoomState;
  skinMods?: OverlaySkinMod[];
  skinOverride?: OverlaySkin;
  previewMode?: boolean;
}

const BUILTIN_SKINS = new Set<BuiltinOverlaySkin>(['glass', 'minimal', 'vinyl', 'video']);

function buildModContainerStyle(
  mod: OverlaySkinMod | undefined,
  fontScale: number,
): CSSProperties {
  const base: CSSProperties = {
    fontSize: `${Math.round((fontScale || 1) * 100)}%`,
  };
  if (!mod) return base;

  const t = mod.tokens;
  if (t.surfaceBg) base.background = t.surfaceBg;
  if (t.borderColor) base.borderColor = t.borderColor;
  if (t.textPrimary) base.color = t.textPrimary;
  if (typeof t.borderRadiusPx === 'number') base.borderRadius = `${t.borderRadiusPx}px`;
  if (t.boxShadow) base.boxShadow = t.boxShadow;
  if (typeof t.blurPx === 'number') {
    base.backdropFilter = `blur(${t.blurPx}px) saturate(150%)`;
    base.WebkitBackdropFilter = `blur(${t.blurPx}px) saturate(150%)`;
  }
  return base;
}

export function ObsOverlayRenderer({
  roomState,
  skinMods = [],
  skinOverride,
  previewMode = false,
}: ObsOverlayRendererProps) {
  const { playback, queue, overlay } = roomState;
  const track = playback.currentTrack;
  const rawSkin: OverlaySkin = skinOverride || overlay.skin || 'glass';
  const activeMod = skinMods.find((m) => m.id === rawSkin);
  const layout: BuiltinOverlaySkin = activeMod
    ? activeMod.baseLayout
    : BUILTIN_SKINS.has(rawSkin as BuiltinOverlaySkin)
      ? (rawSkin as BuiltinOverlaySkin)
      : 'glass';

  // Smooth local progress interpolation between server updates
  const [displayPos, setDisplayPos] = useState(playback.positionSec);

  useEffect(() => {
    setDisplayPos(playback.positionSec);
  }, [playback.positionSec, track?.id, playback.updatedAt]);

  useEffect(() => {
    if (!playback.isPlaying || !track) return;
    const timer = setInterval(() => {
      setDisplayPos((prev) => {
        if (track.durationSec > 0 && prev >= track.durationSec) return track.durationSec;
        return prev + 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [playback.isPlaying, track]);

  const totalDur = track?.durationSec || 0;
  const pct = totalDur > 0 ? Math.min(100, (displayPos / totalDur) * 100) : 0;
  const upcoming = queue.slice(0, Math.max(1, overlay.upcomingCount || 3));
  const accent = overlay.accentColor || activeMod?.tokens.accentColor || '#e11d48';

  const containerStyle = buildModContainerStyle(activeMod, overlay.fontScale || 1);
  const secondaryStyle: CSSProperties | undefined = activeMod?.tokens.textSecondary
    ? { color: activeMod.tokens.textSecondary }
    : undefined;
  const mutedStyle: CSSProperties | undefined = activeMod?.tokens.textMuted
    ? { color: activeMod.tokens.textMuted }
    : undefined;
  const dividerStyle: CSSProperties | undefined = activeMod?.tokens.dividerColor
    ? { borderColor: activeMod.tokens.dividerColor }
    : undefined;
  const trackBgStyle: CSSProperties | undefined = activeMod?.tokens.progressTrackBg
    ? { backgroundColor: activeMod.tokens.progressTrackBg }
    : undefined;
  const primaryTextStyle: CSSProperties | undefined = activeMod?.tokens.textPrimary
    ? { color: activeMod.tokens.textPrimary }
    : undefined;

  if (layout === 'minimal') {
    return (
      <div
        data-skin-mod={activeMod?.id}
        className="w-full max-w-[680px] rounded-xl bg-slate-950/82 backdrop-blur-md border border-white/12 text-white px-4 py-3 shadow-lg"
        style={containerStyle}
      >
        <div className="flex items-center gap-3.5">
          {overlay.showCover && (
            <div data-skin-role="cover" className="rounded-md shrink-0 overflow-hidden">
              <CoverArt
                src={track?.coverUrl}
                alt={track?.title || '待播'}
                source={track?.source}
                className="w-11 h-11"
                roundedClass="rounded-md"
              />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-baseline justify-between gap-3">
              <p
                data-skin-role="title"
                className="text-sm font-semibold truncate"
                style={primaryTextStyle}
              >
                {track ? track.title : '等待观众发送「点歌」指令'}
              </p>
              <span
                data-skin-role="meta"
                className="text-xs font-mono tabular-nums text-slate-300 shrink-0"
                style={mutedStyle}
              >
                {formatDuration(displayPos)} / {formatDuration(totalDur)}
              </span>
            </div>
            <div
              data-skin-role="artist"
              className="flex items-center justify-between gap-2 text-xs text-slate-300/85 mt-0.5"
              style={secondaryStyle}
            >
              <span className="truncate">
                {track ? `${track.artist} · ${formatSourceLabel(track.source)}` : '音律直播台 · 多音源点歌'}
              </span>
              {overlay.showRequester && track && (
                <span className="shrink-0 text-slate-200" style={secondaryStyle}>
                  点歌：{track.requesterName}
                </span>
              )}
            </div>
            <div
              data-skin-role="progress-track"
              className="w-full h-1 bg-white/15 rounded-full overflow-hidden mt-2"
              style={trackBgStyle}
            >
              <div
                data-skin-role="progress-fill"
                className="h-full rounded-full transition-[width] duration-500"
                style={{ width: `${pct}%`, backgroundColor: accent }}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (layout === 'vinyl') {
    return (
      <div
        data-skin-mod={activeMod?.id}
        className="w-full max-w-[440px] rounded-2xl bg-slate-950/85 backdrop-blur-md border border-white/12 text-white p-4 shadow-xl"
        style={containerStyle}
      >
        <div className="flex items-center gap-4">
          <div className="relative shrink-0">
            <div
              data-skin-role="cover"
              className="w-16 h-16 rounded-full bg-slate-900 p-1.5 border border-white/15 flex items-center justify-center"
            >
              <CoverArt
                src={track?.coverUrl}
                alt={track?.title || '黑胶唱片'}
                source={track?.source}
                className="w-full h-full"
                roundedClass="rounded-full"
                spinning={playback.isPlaying}
              />
            </div>
            <div className="w-3 h-3 rounded-full bg-slate-950 border border-white/30 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
          </div>
          <div className="flex-1 min-w-0">
            <div
              data-skin-role="meta"
              className="text-xs text-slate-300/80 flex items-center gap-1.5"
              style={mutedStyle}
            >
              <span>{track ? formatSourceLabel(track.source) : '待播电台'}</span>
              {overlay.showRequester && track && (
                <>
                  <span>·</span>
                  <span className="truncate">点歌 {track.requesterName}</span>
                </>
              )}
            </div>
            <h3
              data-skin-role="title"
              className="text-base font-semibold truncate mt-0.5"
              style={primaryTextStyle}
            >
              {track ? track.title : '暂无播放曲目'}
            </h3>
            <p
              data-skin-role="artist"
              className="text-xs text-slate-300 truncate"
              style={secondaryStyle}
            >
              {track ? track.artist : '发送点歌指令加入队列'}
            </p>
            <div className="flex items-center gap-2 mt-2">
              <div
                data-skin-role="progress-track"
                className="flex-1 h-1 bg-white/15 rounded-full overflow-hidden"
                style={trackBgStyle}
              >
                <div
                  data-skin-role="progress-fill"
                  className="h-full rounded-full transition-[width] duration-500"
                  style={{ width: `${pct}%`, backgroundColor: accent }}
                />
              </div>
              <span
                className="text-[11px] font-mono tabular-nums text-slate-300 shrink-0"
                style={mutedStyle}
              >
                {formatDuration(displayPos)}
              </span>
            </div>
          </div>
        </div>

        {overlay.showUpcoming && upcoming.length > 0 && (
          <div
            data-skin-role="queue"
            className="mt-3.5 pt-3 border-t border-white/10 space-y-1.5"
            style={dividerStyle}
          >
            <div className="text-[11px] text-slate-400" style={mutedStyle}>
              即将播放 · 队列共 {queue.length} 首
            </div>
            {upcoming.map((item, idx) => (
              <div
                key={item.id}
                data-skin-role="queue-item"
                className="flex items-center justify-between gap-2 text-xs"
              >
                <span className="truncate text-slate-200" style={primaryTextStyle}>
                  <span className="font-mono tabular-nums text-slate-400 mr-2" style={mutedStyle}>
                    0{idx + 1}
                  </span>
                  {item.title}
                </span>
                <span
                  className="text-[11px] text-slate-400 shrink-0 truncate max-w-[90px]"
                  style={mutedStyle}
                >
                  {item.requesterName}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (layout === 'video') {
    const canShowVideo =
      !previewMode &&
      track &&
      overlay.showVideoInOverlay &&
      playback.resolvedStreamUrl &&
      playback.resolvedMediaKind === 'video' &&
      isSafeMediaHref(playback.resolvedStreamUrl);

    return (
      <div
        data-skin-mod={activeMod?.id}
        className="w-full max-w-[460px] rounded-xl overflow-hidden bg-slate-950/88 backdrop-blur-md border border-white/12 text-white shadow-xl"
        style={containerStyle}
      >
        <div className="aspect-video w-full bg-slate-900 relative overflow-hidden">
          {canShowVideo ? (
            <video
              src={playback.resolvedStreamUrl}
              autoPlay
              muted
              playsInline
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full relative">
              <CoverArt
                src={track?.coverUrl}
                alt={track?.title || 'MV 视窗'}
                source={track?.source}
                className="w-full h-full"
                roundedClass="rounded-none"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent" />
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 p-3.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white">
            <div data-skin-role="meta" className="text-[11px] text-slate-300 flex items-center gap-1.5">
              <span>{track ? formatSourceLabel(track.source) : 'MV 直播视窗'}</span>
              {overlay.showRequester && track && (
                <>
                  <span>·</span>
                  <span>点歌：{track.requesterName}</span>
                </>
              )}
            </div>
            <h3 data-skin-role="title" className="text-sm font-semibold truncate mt-0.5">
              {track ? track.title : '等待点播 B站视频 / 网易云歌曲'}
            </h3>
            <div className="flex items-center gap-2 mt-2">
              <div
                data-skin-role="progress-track"
                className="flex-1 h-1 bg-white/20 rounded-full overflow-hidden"
              >
                <div
                  data-skin-role="progress-fill"
                  className="h-full rounded-full transition-[width] duration-500"
                  style={{ width: `${pct}%`, backgroundColor: accent }}
                />
              </div>
              <span className="text-[11px] font-mono tabular-nums text-slate-200">
                {formatDuration(displayPos)} / {formatDuration(totalDur)}
              </span>
            </div>
          </div>
        </div>
        {overlay.showUpcoming && upcoming.length > 0 && (
          <div
            data-skin-role="queue"
            className="px-3.5 py-2.5 space-y-1 border-t border-white/10"
            style={dividerStyle}
          >
            {upcoming.map((item, idx) => (
              <div
                key={item.id}
                data-skin-role="queue-item"
                className="flex items-center justify-between gap-2 text-xs"
              >
                <span className="truncate text-slate-200" style={primaryTextStyle}>
                  <span className="font-mono text-slate-400 mr-1.5" style={mutedStyle}>
                    {idx + 1}.
                  </span>
                  {item.title}
                </span>
                <span className="text-[11px] text-slate-400 shrink-0" style={mutedStyle}>
                  {item.requesterName}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Default: 'glass' (AwooMusicBot inspired clean HUD + custom mod token support)
  return (
    <div
      data-skin-mod={activeMod?.id}
      className="w-full max-w-[420px] rounded-xl bg-slate-950/84 backdrop-blur-md border border-white/14 text-white p-4 shadow-xl"
      style={containerStyle}
    >
      <div className="flex items-center gap-3.5">
        {overlay.showCover && (
          <div data-skin-role="cover" className="rounded-lg shrink-0 overflow-hidden">
            <CoverArt
              src={track?.coverUrl}
              alt={track?.title || '正在播放'}
              source={track?.source}
              className="w-14 h-14"
              roundedClass="rounded-lg"
            />
          </div>
        )}
        <div className="flex-1 min-w-0">
          <div
            data-skin-role="meta"
            className="flex items-center justify-between gap-2 text-[11px] text-slate-300/85"
            style={mutedStyle}
          >
            <span className="truncate">
              {track ? formatSourceLabel(track.source) : '待播中'}
              {overlay.showRequester && track ? ` · 点歌 ${track.requesterName}` : ''}
            </span>
            <span className="font-mono tabular-nums shrink-0">
              {formatDuration(displayPos)} / {formatDuration(totalDur)}
            </span>
          </div>
          <h3
            data-skin-role="title"
            className="text-base font-semibold truncate mt-0.5"
            style={primaryTextStyle}
          >
            {track ? track.title : '发送「点歌 歌名」加入点歌单'}
          </h3>
          <p
            data-skin-role="artist"
            className="text-xs text-slate-300 truncate"
            style={secondaryStyle}
          >
            {track ? track.artist : '支持网易云与 B站音视频'}
          </p>
        </div>
      </div>

      <div
        data-skin-role="progress-track"
        className="w-full h-1.5 bg-white/12 rounded-full overflow-hidden mt-3"
        style={trackBgStyle}
      >
        <div
          data-skin-role="progress-fill"
          className="h-full rounded-full transition-[width] duration-500"
          style={{ width: `${pct}%`, backgroundColor: accent }}
        />
      </div>

      {overlay.showUpcoming && (
        <div
          data-skin-role="queue"
          className="mt-3.5 pt-3 border-t border-white/10"
          style={dividerStyle}
        >
          <div
            className="flex items-center justify-between text-[11px] text-slate-400 mb-2"
            style={mutedStyle}
          >
            <span>待播队列</span>
            <span className="font-mono tabular-nums">共 {queue.length} 首</span>
          </div>
          {upcoming.length === 0 ? (
            <p className="text-xs text-slate-400" style={mutedStyle}>
              队列空闲中 · 发送「点歌 歌名 / BV号」点播
            </p>
          ) : (
            <div className="space-y-1.5">
              {upcoming.map((item, idx) => (
                <div
                  key={item.id}
                  data-skin-role="queue-item"
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="font-mono tabular-nums text-[11px] text-slate-400 w-4 shrink-0"
                      style={mutedStyle}
                    >
                      {idx + 1}.
                    </span>
                    <span className="truncate text-slate-100" style={primaryTextStyle}>
                      {item.title}
                    </span>
                  </div>
                  <span
                    className="text-[11px] text-slate-400 shrink-0 max-w-[96px] truncate"
                    style={mutedStyle}
                  >
                    {item.requesterName}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface ObsOverlayViewProps {
  roomCode: string;
  skinParam?: OverlaySkin;
}

export function ObsOverlayView({ roomCode, skinParam }: ObsOverlayViewProps) {
  const { roomState } = useRoomSync(roomCode, 'overlay', 'OBS 浏览器源');
  const { mods } = useSkinMods();

  useEffect(() => {
    document.documentElement.classList.add('obs-transparent');
    return () => {
      document.documentElement.classList.remove('obs-transparent');
    };
  }, []);

  if (!roomState) {
    return null;
  }

  const effectiveOverlay: OverlayConfig = skinParam
    ? { ...roomState.overlay, skin: skinParam }
    : roomState.overlay;

  return (
    <div className="min-h-screen w-full p-4 bg-transparent flex items-start justify-start">
      <ObsOverlayRenderer
        roomState={{ ...roomState, overlay: effectiveOverlay }}
        skinMods={mods}
        skinOverride={skinParam}
      />
    </div>
  );
}
