import { CheckCircle2, Music2, Plus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useRoomSync } from '../hooks/useRoomSync';
import type { SearchResultItem, SearchSourceFilter } from '../types';
import { formatDuration, formatPlayCount, formatSourceLabel } from '../utils/format';
import { CoverArt } from './CoverArt';

interface AudienceRequestViewProps {
  roomCode: string;
}

export function AudienceRequestView({ roomCode }: AudienceRequestViewProps) {
  const sync = useRoomSync(roomCode, 'request', '观众点歌页');
  const [nickname, setNickname] = useState('直播间观众');
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<SearchSourceFilter>('auto');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const state = sync.roomState;
  const current = state?.playback.currentTrack;

  useEffect(() => {
    const enabled = state?.rules.enabledSources;
    if (source !== 'auto' && enabled?.length && !enabled.includes(source)) {
      setSource('auto');
    }
  }, [source, state?.rules.enabledSources]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setNotice(null);
    try {
      const list = await sync.searchTracks(query, source);
      setResults(list);
      if (list.length === 0) {
        setNotice({ ok: false, text: '没有找到匹配的曲目，可尝试更换关键词或粘贴 BV 号 / 网易云链接' });
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : '搜索服务暂时不可用' });
    } finally {
      setSearching(false);
    }
  };

  const handleRequest = async (item: SearchResultItem) => {
    if (!nickname.trim()) {
      setNotice({ ok: false, text: '请先填写你的点歌昵称' });
      return;
    }
    try {
      const res = await sync.enqueueTrack(item, {
        requesterName: nickname.trim(),
        bypassRules: false,
      });
      setNotice({ ok: true, text: res.message });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : '点歌未能通过规则校验' });
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-12">
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-4">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/app-icon.png"
              alt="Vespertide"
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-xl shadow-sm shrink-0 object-cover"
            />
            <div className="min-w-0">
              <h1 className="text-base font-semibold truncate">
                {state?.roomName || `直播间 ${roomCode}`} · 观众自助点歌
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                支持网易云、QQ音乐、酷狗、B站音视频 · 房间号 {roomCode}
              </p>
            </div>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
            队列 {state?.queue.length || 0}/{state?.rules.maxQueueSize || 40}
          </span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 pt-6 space-y-6">
        {/* Now Playing Strip */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center gap-4">
          <CoverArt
            src={current?.coverUrl}
            alt={current?.title || '正在播放'}
            source={current?.source}
            className="w-14 h-14"
          />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              正在播放{current ? ` · 点歌人 ${current.requesterName}` : ''}
            </div>
            <h2 className="text-sm sm:text-base font-semibold truncate mt-0.5">
              {current ? current.title : '当前暂无播放曲目'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {current ? `${current.artist} · ${formatSourceLabel(current.source)}` : '快来点播今天的第一首歌吧'}
            </p>
          </div>
        </section>

        {/* Search & Submit Form */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                你的昵称（将显示在直播画面）
              </label>
              <input
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                maxLength={24}
                placeholder="输入你的昵称"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-rose-500/30"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                选择音源平台
              </label>
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    ['auto', '智能聚合'],
                    ['netease', '网易云'],
                    ['qqmusic', 'QQ音乐'],
                    ['kugou', '酷狗'],
                    ['bilibili_video', 'B站 / BV号'],
                  ] as Array<[SearchSourceFilter, string]>
                )
                  .filter(
                    ([key]) =>
                      key === 'auto' ||
                      !state?.rules.enabledSources?.length ||
                      state.rules.enabledSources.includes(key),
                  )
                  .map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSource(key)}
                      className={`flex-1 min-w-[68px] py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        source === key
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
              </div>
            </div>
          </div>

          <form onSubmit={handleSearch} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="输入歌名、歌手、B站 BV 号或网易云分享链接..."
                className="w-full pl-10 pr-4 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-rose-500/30"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="px-5 py-2.5 text-sm font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {searching ? '检索中...' : '搜索曲目'}
            </button>
          </form>

          {state && (
            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
              <span>每人待播上限 {state.rules.maxPerUser} 首</span>
              <span aria-hidden="true">·</span>
              <span>冷却 {state.rules.userCooldownSec} 秒</span>
              <span aria-hidden="true">·</span>
              <span>单曲最长 {Math.round(state.rules.maxDurationSec / 60)} 分钟</span>
            </div>
          )}

          {notice && (
            <div
              className={`flex items-center gap-2 text-xs px-3.5 py-2.5 rounded-lg border ${
                notice.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900'
                  : 'bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-900'
              }`}
            >
              {notice.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />}
              <span>{notice.text}</span>
            </div>
          )}

          {results.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 pt-2">
              {results.map((item) => (
                <div
                  key={`${item.source}-${item.sourceId}`}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <CoverArt src={item.coverUrl} alt={item.title} source={item.source} className="w-11 h-11" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{item.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {item.artist} · {formatSourceLabel(item.source)} · {formatDuration(item.durationSec)}
                        {item.playCount ? ` · ${formatPlayCount(item.playCount)}` : ''}
                        {item.isVip
                          ? state?.rules.autoVipFallback === false
                            ? ' · VIP（未启用B站替补）'
                            : ' · VIP（自动匹配B站源）'
                          : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRequest(item)}
                    className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    点歌
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Live Queue */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold">当前待播歌单</h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {state?.queue.length || 0} 首排队中
            </span>
          </div>
          {!state?.queue.length ? (
            <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400 flex flex-col items-center gap-2">
              <Music2 className="w-6 h-6 opacity-40" />
              <span>当前待播列表为空，搜索歌曲即可点播</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {state.queue.map((item, idx) => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-xs font-mono tabular-nums text-slate-400 w-5 shrink-0">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">
                        {item.pinned ? '【置顶】' : ''}
                        {item.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {item.artist} · {formatSourceLabel(item.source)}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0 max-w-[100px] truncate">
                    {item.requesterName}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
