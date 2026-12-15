import { ArrowUpCircle, Copy, Minus, Pin, Square, X } from 'lucide-react';
import type { DesktopClientState } from '../hooks/useDesktopBridge';

interface DesktopTitleBarProps {
  desktopState: DesktopClientState;
  roomCode: string;
  onToggleAlwaysOnTop: () => void;
  onOpenUpdater?: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
}

export function DesktopTitleBar({
  desktopState,
  roomCode,
  onToggleAlwaysOnTop,
  onOpenUpdater,
  onMinimize,
  onToggleMaximize,
  onClose,
}: DesktopTitleBarProps) {
  const upd = desktopState.updateState;
  const hasUpdateBadge =
    upd.status === 'available' ||
    upd.status === 'ready-to-restart' ||
    upd.status === 'shell-update-required';

  return (
    <div className="h-9 px-3 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between select-none desktop-drag shrink-0">
      <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 min-w-0">
        <img
          src="/app-icon.png"
          alt="Vespertide"
          referrerPolicy="no-referrer"
          className="w-4 h-4 rounded shrink-0 object-cover"
        />
        <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
          Vespertide
        </span>
        <span className="font-mono tabular-nums text-[11px] text-slate-400 whitespace-nowrap">
          v{upd.currentAppVersion}
        </span>
        <span className="text-slate-400" aria-hidden="true">
          ·
        </span>
        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
          {roomCode}
        </span>
        <span className="text-slate-400 hidden sm:inline" aria-hidden="true">
          ·
        </span>
        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 hidden sm:inline whitespace-nowrap">
          127.0.0.1:{desktopState.serverPort}
        </span>
      </div>

      <div className="flex items-center gap-0.5 desktop-no-drag shrink-0">
        {hasUpdateBadge && onOpenUpdater && (
          <button
            type="button"
            onClick={onOpenUpdater}
            className="mr-1.5 inline-flex items-center gap-1 px-2 h-6 rounded text-[11px] font-medium bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
          >
            <ArrowUpCircle className="w-3 h-3" />
            {upd.status === 'ready-to-restart'
              ? `重启升级 v${upd.latestVersion}`
              : `新版本 v${upd.latestVersion}`}
          </button>
        )}
        <button
          type="button"
          onClick={onToggleAlwaysOnTop}
          title={desktopState.alwaysOnTop ? '取消窗口置顶' : '窗口置顶'}
          aria-label={desktopState.alwaysOnTop ? '取消窗口置顶' : '窗口置顶'}
          className={`w-8 h-7 rounded flex items-center justify-center transition-colors ${
            desktopState.alwaysOnTop
              ? 'text-rose-600 bg-rose-500/10'
              : 'text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          <Pin className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onMinimize}
          title="最小化"
          aria-label="最小化"
          className="w-8 h-7 rounded flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onToggleMaximize}
          title={desktopState.isMaximized ? '还原窗口' : '最大化窗口'}
          aria-label={desktopState.isMaximized ? '还原窗口' : '最大化窗口'}
          className="w-8 h-7 rounded flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
        >
          {desktopState.isMaximized ? (
            <Copy className="w-3 h-3" />
          ) : (
            <Square className="w-3 h-3" />
          )}
        </button>
        <button
          type="button"
          onClick={onClose}
          title={desktopState.closeToTray ? '最小化到系统托盘' : '关闭应用'}
          aria-label={desktopState.closeToTray ? '最小化到系统托盘' : '关闭应用'}
          className="w-8 h-7 rounded flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-rose-600 hover:text-white transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
