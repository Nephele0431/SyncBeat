import {
  ArrowUpToLine,
  Headphones,
  Lock,
  Pause,
  Play,
  Plus,
  Search,
  SkipForward,
  Trash2,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useState } from 'react';
import { useRoomSync } from '../hooks/useRoomSync';
import type { SearchResultItem, SearchSourceFilter } from '../types';
import { formatDuration, formatSourceLabel } from '../utils/format';
import { CoverArt } from './CoverArt';

interface RemoteControllerViewProps {
  roomCode: string;
}

export function RemoteControllerView({ roomCode }: RemoteControllerViewProps) {
  const sync = useRoomSync(roomCode, 'remote', '移动端副屏遥控');
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<SearchSourceFilter>('auto');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [feedback, setFeedback] = useState('');

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setFeedback('');
    try {
      const items = await sync.searchTracks(query, source);
      setResults(items);
      if (items.length === 0) setFeedback('未找到相关歌曲或视频');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : '搜索失败');
    } finally {
      setSearching(false);
    }
  };

  const handleAdd = async (item: SearchResultItem, pin = false) => {
    try {
      const res = await sync.enqueueTrack(item, {
        requesterName: '副屏主控',
        bypassRules: true,
        pin,
      });
      setFeedback(res.message);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : '点歌失败');
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await sync.verifyPasscode(passcodeInput);
      setPasscodeInput('');
      setFeedback('主控口令验证成功');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : '口令验证失败');
    }
  };

  const state = sync.roomState;
  const track = state?.playback.currentTrack;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-10">
      <header className="sticky top-0 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/app-icon.png"
              alt="Vespertide"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg shadow-sm shrink-0 object-cover"
            />
            <div className="min-w-0">
              <h1 className="text-sm font-semibold truncate">
                {state?.roomName || 'Vespertide'} · 副屏遥控
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                房间 {roomCode} · {sync.wsConnected ? '实时已同步' : '重连中'}
              </p>
            </div>
          </div>
          <a
            href={`/?room=${encodeURIComponent(roomCode)}`}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            打开主控台
          </a>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 pt-4 space-y-4">
        {sync.authRequired && (
          <form
            onSubmit={handleUnlock}
            className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-medium text-amber-900 dark:text-amber-200">
              <Lock className="w-4 h-4" />
              {state?.identityBound
                ? '此房间已通过 B站身份码保护'
                : '此房间已启用主控口令保护'}
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder={
                  state?.identityBound
                    ? '输入 B站直播间身份码或主控口令'
                    : '输入房间主控口令以控制播放'
                }
                className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 whitespace-nowrap"
              >
                解锁控制
              </button>
            </div>
          </form>
        )}

        {feedback && (
          <div className="text-xs px-3.5 py-2.5 rounded-lg bg-slate-900 text-white dark:bg-slate-800">
            {feedback}
          </div>
        )}

        {/* Current Playback Remote Card */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
          <div className="flex items-center gap-3.5">
            <CoverArt
              src={track?.coverUrl}
              alt={track?.title || '待播'}
              source={track?.source}
              className="w-16 h-16"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {track ? `${formatSourceLabel(track.source)} · 点歌人 ${track.requesterName}` : '待播状态'}
              </div>
              <h2 className="text-base font-semibold truncate mt-0.5">
                {track ? track.title : '当前暂无播放'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {track ? track.artist : '点击下方切歌或搜索点歌'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() =>
                void sync
                  .updatePlayback({ isPlaying: !state?.playback.isPlaying })
                  .catch((e) => setFeedback(e.message))
              }
              className="flex items-center justify-center gap-1.5 h-12 rounded-lg bg-rose-600 text-white font-medium text-sm hover:bg-rose-700 transition-colors"
            >
              {state?.playback.isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {state?.playback.isPlaying ? '暂停' : '播放'}
            </button>
            <button
              type="button"
              onClick={() => void sync.queueAction('next').catch((e) => setFeedback(e.message))}
              className="flex items-center justify-center gap-1.5 h-12 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
            >
              <SkipForward className="w-4 h-4" />
              切下一首
            </button>
            <button
              type="button"
              onClick={() =>
                void sync
                  .updatePlayback({ preferVideoMode: !state?.playback.preferVideoMode })
                  .catch((e) => setFeedback(e.message))
              }
              className="flex items-center justify-center gap-1.5 h-12 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
            >
              {state?.playback.preferVideoMode ? (
                <>
                  <Video className="w-4 h-4" /> MV模式
                </>
              ) : (
                <>
                  <Headphones className="w-4 h-4" /> 纯音频
                </>
              )}
            </button>
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() =>
                void sync
                  .updatePlayback({ muted: !state?.playback.muted })
                  .catch((e) => setFeedback(e.message))
              }
              className="p-2 text-slate-600 dark:text-slate-300"
              aria-label="静音切换"
            >
              {state?.playback.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={state?.playback.muted ? 0 : state?.playback.volume ?? 0.8}
              onChange={(e) =>
                void sync
                  .updatePlayback({ volume: Number(e.target.value), muted: false })
                  .catch((err) => setFeedback(err.message))
              }
              aria-label="远程音量控制"
              className="flex-1 accent-rose-600"
            />
            <span className="text-xs font-mono tabular-nums text-slate-500 w-9 text-right">
              {Math.round((state?.playback.muted ? 0 : state?.playback.volume ?? 0.8) * 100)}%
            </span>
          </div>
        </section>

        {/* Quick Search & Insert */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <form onSubmit={handleSearch} className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {(
                [
                  ['auto', '聚合'],
                  ['netease', '网易云'],
                  ['qqmusic', 'QQ音乐'],
                  ['kugou', '酷狗'],
                  ['bilibili_video', 'B站'],
                ] as Array<[SearchSourceFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSource(key)}
                  className={`flex-1 min-w-[54px] py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    source === key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索歌名、粘贴 BV号 或网易云链接..."
                  className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-rose-500/30"
                />
              </div>
              <button
                type="submit"
                disabled={searching}
                className="px-4 py-2.5 text-sm font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                {searching ? '搜索中' : '搜索'}
              </button>
            </div>
          </form>

          {results.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
              {results.map((item) => (
                <div
                  key={`${item.source}-${item.sourceId}`}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CoverArt src={item.coverUrl} alt={item.title} source={item.source} className="w-10 h-10" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{item.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {item.artist} · {formatSourceLabel(item.source)} · {formatDuration(item.durationSec)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleAdd(item, true)}
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="插队置顶"
                    >
                      <ArrowUpToLine className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAdd(item, false)}
                      className="p-2 rounded-lg bg-rose-600 text-white hover:bg-rose-700"
                      title="加入队列"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Queue Management */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold">待播队列</h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {state?.queue.length || 0} 首
            </span>
          </div>
          {!state?.queue.length ? (
            <p className="text-sm text-slate-500 py-6 text-center">待播队列为空</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {state.queue.map((item, idx) => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex items-center gap-2.5">
                    <span className="text-xs font-mono tabular-nums text-slate-400 w-5 shrink-0">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{item.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {item.artist} · 点歌 {item.requesterName}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void sync.queueAction('playNow', item.id).catch((e) => setFeedback(e.message))
                      }
                      className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                      title="立即播放"
                    >
                      <Play className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void sync.queueAction('pin', item.id).catch((e) => setFeedback(e.message))
                      }
                      className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                      title="置顶"
                    >
                      <ArrowUpToLine className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void sync.queueAction('remove', item.id).catch((e) => setFeedback(e.message))
                      }
                      className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600"
                      title="移除"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
