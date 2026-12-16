import type { RankingEntry, RankingPeriod } from '@poker/protocol';
import { formatChips } from '../lib/format';
import { findItem, itemColor, useCatalogStore } from '../store/catalog';
import { Avatar } from './Avatar';

export const RANKING_PERIOD_TABS: Array<{ key: RankingPeriod; label: string; scoreLabel: string; hint: string }> = [
  { key: 'overall', label: '总榜', scoreLabel: '总积分', hint: '按当前积分排名' },
  { key: 'daily', label: '日榜', scoreLabel: '今日积分', hint: '按今日积分变动排名' },
  { key: 'weekly', label: '周榜', scoreLabel: '本周积分', hint: '按本周积分变动排名' },
];

const MEDAL: Record<number, string> = {
  1: 'bg-[linear-gradient(135deg,#f6d47c,#b8862f)] text-[#2b1d05]',
  2: 'bg-[linear-gradient(135deg,#e4e7ec,#9aa3ae)] text-[#1e242b]',
  3: 'bg-[linear-gradient(135deg,#e0a074,#9c5f36)] text-[#2a1608]',
};

export function RankingBoard({
  entries,
  me,
  scoreLabel,
  currentUserId,
}: {
  entries: RankingEntry[];
  me: RankingEntry | null;
  scoreLabel: string;
  currentUserId?: string;
}) {
  const catalog = useCatalogStore((s) => s.items);

  if (entries.length === 0) {
    return (
      <div className="panel px-4 py-10 text-center text-sm text-[var(--text-2)]">暂无排行数据</div>
    );
  }

  return (
    <div className="space-y-3">
      {me && (
        <div className="panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="text-sm text-[var(--text-1)]">
            我的名次：<span className="font-bold text-[var(--gold)]">第 {me.rank} 名</span>
          </div>
          <div className="text-sm text-[var(--text-1)]">
            {scoreLabel}：<span className="font-bold tabular-nums text-[var(--text-0)]">{formatChips(me.score)}</span>
          </div>
        </div>
      )}

      <div className="panel overflow-hidden">
        <div className="divide-y divide-white/5">
          {entries.map((entry) => {
            const frameItem = findItem(catalog, entry.frame);
            const titleItem = findItem(catalog, entry.title);
            const titleColor = titleItem ? itemColor(titleItem, 'color', '#d4a853') : '#d4a853';
            const isMe = entry.userId === currentUserId || me?.userId === entry.userId;
            const medalCls = MEDAL[entry.rank];
            return (
              <div
                key={entry.userId}
                className={`flex items-center gap-3 px-4 py-3 transition-colors ${
                  isMe ? 'bg-[var(--gold-soft)]' : 'hover:bg-white/[0.03]'
                }`}
              >
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${
                    medalCls ?? 'border border-white/10 bg-black/25 text-[var(--text-1)]'
                  }`}
                >
                  {entry.rank}
                </div>
                <Avatar avatar={entry.avatar} size="md" frame={frameItem} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-[var(--text-0)]">
                      {entry.displayName}
                      {isMe ? '（我）' : ''}
                    </span>
                    <span className="badge badge-gold !px-1.5 !py-0 !text-[10px]">{entry.levelName}</span>
                    {titleItem && (
                      <span
                        className="rounded-full border px-1.5 py-[1px] text-[10px] font-semibold leading-4"
                        style={{
                          color: titleColor,
                          borderColor: `${titleColor}66`,
                          backgroundColor: `${titleColor}1f`,
                        }}
                      >
                        {titleItem.name}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-2)]">Lv{entry.level}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-base font-bold tabular-nums text-[var(--gold)]">
                    {formatChips(entry.score)}
                  </div>
                  <div className="text-[10px] text-[var(--text-2)]">{scoreLabel}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
