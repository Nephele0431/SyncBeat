import { type CSSProperties, useEffect, useState } from 'react';
import { useRoomSync } from '../hooks/useRoomSync';
import { useSkinMods } from '../hooks/useSkinMods';
import type {
  BuiltinOverlaySkin,
  OverlayConfig,
  OverlayLayoutMode,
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
  layoutOverride?: OverlayLayoutMode;
  previewMode?: boolean;
}

const BUILTIN_SKINS = new Set<BuiltinOverlaySkin>(['glass', 'minimal', 'vinyl', 'video']);
const SUPPORTED_SOURCES_HINT = '支持网易云 · QQ音乐 · 酷狗 · B站 · Folia';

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
  layoutOverride,
  previewMode = false,
}: ObsOverlayRendererProps) {
  const { playback, queue, overlay, rules } = roomState;
  const track = playback.currentTrack;
  const requestCommand = (rules?.commandPrefix || '点歌').trim() || '点歌';
  const rawSkin: OverlaySkin = skinOverride || overlay.skin || 'glass';
  const layoutMode: OverlayLayoutMode =
    layoutOverride || (overlay.layoutMode === 'horizontal' ? 'horizontal' : 'vertical');
  const isHorizontal = layoutMode === 'horizontal';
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
  const maxUpcoming = isHorizontal
    ? Math.min(4, Math.max(1, overlay.upcomingCount || 3))
    : Math.max(1, overlay.upcomingCount || 3);
  const upcoming = queue.slice(0, maxUpcoming);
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
        data-overlay-layout={layoutMode}
        className={`w-full ${isHorizontal ? 'max-w-[568px]' : 'max-w-[680px]'} rounded-xl bg-slate-950/82 backdrop-blur-md border border-white/12 text-white px-4 py-3 shadow-lg`}
        style={containerStyle}
      >
        <div className={isHorizontal && overlay.showUpcoming ? 'flex items-stretch gap-4' : ''}>
          <div className="flex-1 min-w-0 flex items-center gap-3.5">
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
                  {track ? track.title : `发送「${requestCommand} 歌名」加入点歌单`}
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
                  {track ? `${track.artist} · ${formatSourceLabel(track.source)}` : SUPPORTED_SOURCES_HINT}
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

          {isHorizontal && overlay.showUpcoming && (
            <div
              data-skin-role="queue"
              className="w-[204px] shrink-0 pl-3.5 border-l border-white/10 flex flex-col justify-center"
              style={dividerStyle}
            >
              <div
                className="flex items-center justify-between text-[10px] text-slate-400 mb-1"
                style={mutedStyle}
              >
                <span>待播队列</span>
                <span className="font-mono tabular-nums">共 {queue.length} 首</span>
              </div>
              {upcoming.length === 0 ? (
                <p className="text-[11px] text-slate-400 truncate" style={mutedStyle}>
                  发送「{requestCommand} 歌名」点播
                </p>
              ) : (
                <div className="space-y-1">
                  {upcoming.slice(0, 2).map((item, idx) => (
                    <div
                      key={item.id}
                      data-skin-role="queue-item"
                      className="flex items-center justify-between gap-1.5 text-[11px]"
                    >
                      <span className="truncate text-slate-100" style={primaryTextStyle}>
                        <span className="font-mono tabular-nums text-slate-400 mr-1.5" style={mutedStyle}>
                          {idx + 1}.
                        </span>
                        {item.title}
                      </span>
                      <span
                        className="text-[10px] text-slate-400 shrink-0 max-w-[64px] truncate"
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
      </div>
    );
  }

  if (layout === 'vinyl') {
    return (
      <div
        data-skin-mod={activeMod?.id}
        data-overlay-layout={layoutMode}
        className={`w-full ${isHorizontal ? 'max-w-[568px]' : 'max-w-[440px]'} rounded-2xl bg-slate-950/85 backdrop-blur-md border border-white/12 text-white p-4 shadow-xl`}
        style={containerStyle}
      >
        <div className={isHorizontal && overlay.showUpcoming ? 'flex items-stretch gap-4' : ''}>
          <div className={isHorizontal ? 'flex-1 min-w-0 flex items-center gap-3.5' : 'flex items-center gap-4'}>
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
                <span className="truncate">{track ? formatSourceLabel(track.source) : '待播电台'}</span>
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
                {track ? track.title : `发送「${requestCommand} 歌名」加入队列`}
              </h3>
              <p
                data-skin-role="artist"
                className="text-xs text-slate-300 truncate"
                style={secondaryStyle}
              >
                {track ? track.artist : SUPPORTED_SOURCES_HINT}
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

          {overlay.showUpcoming && (isHorizontal || upcoming.length > 0) && (
            <div
              data-skin-role="queue"
              className={
                isHorizontal
                  ? 'w-[220px] shrink-0 pl-4 border-l border-white/10 flex flex-col justify-center space-y-1.5'
                  : 'mt-3.5 pt-3 border-t border-white/10 space-y-1.5'
              }
              style={dividerStyle}
            >
              <div
                className="flex items-center justify-between text-[11px] text-slate-400"
                style={mutedStyle}
              >
                <span>即将播放</span>
                <span className="font-mono tabular-nums">共 {queue.length} 首</span>
              </div>
              {upcoming.length === 0 ? (
                <p className="text-xs text-slate-400 leading-relaxed" style={mutedStyle}>
                  队列空闲中 · 发送「{requestCommand} 歌名」点播
                </p>
              ) : (
                upcoming.map((item, idx) => (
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
                      className="text-[11px] text-slate-400 shrink-0 truncate max-w-[78px]"
                      style={mutedStyle}
                    >
                      {item.requesterName}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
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
        data-overlay-layout={layoutMode}
        className={`w-full ${isHorizontal ? 'max-w-[568px] flex items-stretch' : 'max-w-[460px]'} rounded-xl overflow-hidden bg-slate-950/88 backdrop-blur-md border border-white/12 text-white shadow-xl`}
        style={containerStyle}
      >
        <div
          className={
            isHorizontal
              ? 'w-[320px] shrink-0 aspect-video bg-slate-900 relative overflow-hidden'
              : 'aspect-video w-full bg-slate-900 relative overflow-hidden'
          }
        >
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
              <span className="truncate">
                {track ? formatSourceLabel(track.source) : SUPPORTED_SOURCES_HINT}
              </span>
              {overlay.showRequester && track && (
                <>
                  <span>·</span>
                  <span className="shrink-0">点歌：{track.requesterName}</span>
                </>
              )}
            </div>
            <h3 data-skin-role="title" className="text-sm font-semibold truncate mt-0.5">
              {track ? track.title : `发送「${requestCommand} 歌名 / BV号」点播`}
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
              <span className="text-[11px] font-mono tabular-nums text-slate-200 shrink-0">
                {formatDuration(displayPos)} / {formatDuration(totalDur)}
              </span>
            </div>
          </div>
        </div>
        {overlay.showUpcoming && (isHorizontal || upcoming.length > 0) && (
          <div
            data-skin-role="queue"
            className={
              isHorizontal
                ? 'flex-1 min-w-0 px-3.5 py-3 border-l border-white/10 flex flex-col justify-between'
                : 'px-3.5 py-2.5 space-y-1 border-t border-white/10'
            }
            style={dividerStyle}
          >
            {isHorizontal && (
              <div
                className="flex items-center justify-between text-[11px] text-slate-400 mb-2"
                style={mutedStyle}
              >
                <span>待播队列</span>
                <span className="font-mono tabular-nums">共 {queue.length} 首</span>
              </div>
            )}
            {upcoming.length === 0 ? (
              <p className="text-xs text-slate-400 leading-relaxed" style={mutedStyle}>
                队列空闲中 · 发送「{requestCommand} 歌名 / BV号」点播
              </p>
            ) : (
              <div className="space-y-1.5 flex-1">
                {upcoming.map((item, idx) => (
                  <div
                    key={item.id}
                    data-skin-role="queue-item"
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="truncate text-slate-200" style={primaryTextStyle}>
                      <span className="font-mono tabular-nums text-slate-400 mr-1.5" style={mutedStyle}>
                        {idx + 1}.
                      </span>
                      {item.title}
                    </span>
                    <span
                      className="text-[11px] text-slate-400 shrink-0 max-w-[72px] truncate"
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

  // Default: 'glass' (clean HUD + custom mod token support; supports 480x320 vertical & 600x240 horizontal)
  if (isHorizontal) {
    return (
      <div
        data-skin-mod={activeMod?.id}
        data-overlay-layout="horizontal"
        className="w-full max-w-[568px] rounded-xl bg-slate-950/84 backdrop-blur-md border border-white/14 text-white p-4 shadow-xl"
        style={containerStyle}
      >
        <div className="flex items-stretch gap-4">
          {/* Left: Current Track + Progress Bar */}
          <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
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
                </div>
                <h3
                  data-skin-role="title"
                  className="text-base font-semibold truncate mt-0.5"
                  style={primaryTextStyle}
                >
                  {track ? track.title : `发送「${requestCommand} 歌名」加入点歌单`}
                </h3>
                <p
                  data-skin-role="artist"
                  className="text-xs text-slate-300 truncate mt-0.5"
                  style={secondaryStyle}
                >
                  {track ? track.artist : SUPPORTED_SOURCES_HINT}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div
                data-skin-role="progress-track"
                className="w-full h-1.5 bg-white/12 rounded-full overflow-hidden"
                style={trackBgStyle}
              >
                <div
                  data-skin-role="progress-fill"
                  className="h-full rounded-full transition-[width] duration-500"
                  style={{ width: `${pct}%`, backgroundColor: accent }}
                />
              </div>
              <div
                className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300/85"
                style={mutedStyle}
              >
                <span>{formatDuration(displayPos)}</span>
                <span>{formatDuration(totalDur)}</span>
              </div>
            </div>
          </div>

          {/* Right: Upcoming Queue beside the progress bar */}
          {overlay.showUpcoming && (
            <div
              data-skin-role="queue"
              className="w-[228px] shrink-0 pl-4 border-l border-white/10 flex flex-col justify-between"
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
                <p className="text-xs text-slate-400 leading-relaxed my-auto" style={mutedStyle}>
                  队列空闲中 · 发送「{requestCommand} 歌名 / BV号」点播
                </p>
              ) : (
                <div className="space-y-1.5 flex-1">
                  {upcoming.map((item, idx) => (
                    <div
                      key={item.id}
                      data-skin-role="queue-item"
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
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
                        className="text-[11px] text-slate-400 shrink-0 max-w-[74px] truncate"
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
      </div>
    );
  }

  return (
    <div
      data-skin-mod={activeMod?.id}
      data-overlay-layout="vertical"
      className="w-full max-w-[448px] rounded-xl bg-slate-950/84 backdrop-blur-md border border-white/14 text-white p-4 shadow-xl"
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
            {track ? track.title : `发送「${requestCommand} 歌名」加入点歌单`}
          </h3>
          <p
            data-skin-role="artist"
            className="text-xs text-slate-300 truncate"
            style={secondaryStyle}
          >
            {track ? track.artist : SUPPORTED_SOURCES_HINT}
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
              队列空闲中 · 发送「{requestCommand} 歌名 / BV号」点播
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
  layoutParam?: OverlayLayoutMode;
}

export function ObsOverlayView({ roomCode, skinParam, layoutParam }: ObsOverlayViewProps) {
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

  const effectiveOverlay: OverlayConfig = {
    ...roomState.overlay,
    ...(skinParam ? { skin: skinParam } : {}),
    ...(layoutParam ? { layoutMode: layoutParam } : {}),
  };

  return (
    <div className="min-h-screen w-full p-4 bg-transparent flex items-start justify-start">
      <ObsOverlayRenderer
        roomState={{ ...roomState, overlay: effectiveOverlay }}
        skinMods={mods}
        skinOverride={skinParam}
        layoutOverride={layoutParam}
      />
    </div>
  );
}
