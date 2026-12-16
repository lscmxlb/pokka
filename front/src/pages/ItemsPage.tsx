import { useEffect, useMemo, useState } from 'react';
import type { ItemDefinition, ItemsState, ItemType, PublicUser } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { formatChips } from '../lib/format';
import { useAuthStore } from '../store/auth';
import { ITEM_TYPE_LABEL, itemColor, useCatalogStore } from '../store/catalog';
import { pushToast } from '../store/toast';
import { Modal } from '../components/Modal';

const FILTERS: Array<{ key: 'all' | ItemType | 'owned'; label: string }> = [
  { key: 'all', label: '全部道具' },
  { key: 'frame', label: '头像边框' },
  { key: 'title', label: '称号' },
  { key: 'theme', label: '牌桌主题' },
  { key: 'owned', label: '我的道具' },
];

const EQUIP_TYPE_BY_ITEM: Record<ItemType, 'frame' | 'title' | 'theme'> = {
  frame: 'frame',
  title: 'title',
  theme: 'theme',
};

function ItemPreview({ item }: { item: ItemDefinition }) {
  if (item.type === 'frame') {
    const color = itemColor(item, 'color', '#d4a853');
    const glow = itemColor(item, 'glow', color);
    return (
      <div className="flex h-20 w-20 items-center justify-center rounded-full border-2 bg-black/25 text-2xl font-bold text-[var(--gold)]"
        style={{ borderColor: color, boxShadow: `0 0 0 2px ${color}55, 0 0 18px ${glow}88` }}
      >
        ♠
      </div>
    );
  }
  if (item.type === 'title') {
    const color = itemColor(item, 'color', '#d4a853');
    return (
      <div
        className="rounded-full border px-4 py-1.5 text-base font-semibold"
        style={{ color, borderColor: `${color}66`, backgroundColor: `${color}1f` }}
      >
        {item.name}
      </div>
    );
  }
  const felt = itemColor(item, 'felt', '#0f5132');
  const feltDark = itemColor(item, 'feltDark', '#093a24');
  return (
    <div
      className="h-20 w-32 rounded-[50%] border-4 border-[#5b4421] shadow-inner"
      style={{ background: `radial-gradient(ellipse at 50% 40%, ${felt}, ${feltDark})` }}
    />
  );
}

export function ItemsPage() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const setCatalog = useCatalogStore((s) => s.setItems);
  const [state, setState] = useState<ItemsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const [buyTarget, setBuyTarget] = useState<ItemDefinition | null>(null);
  const [buyMethod, setBuyMethod] = useState<'chips' | 'points'>('chips');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api<ItemsState>('/items');
      setState(res);
      setCatalog(res.items);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const ownedSet = useMemo(() => new Set(state?.owned ?? []), [state?.owned]);
  const visibleItems = useMemo(() => {
    const items = state?.items ?? [];
    if (filter === 'all') return items;
    if (filter === 'owned') return items.filter((it) => ownedSet.has(it.id));
    return items.filter((it) => it.type === filter);
  }, [state?.items, filter, ownedSet]);

  const handleBuy = async () => {
    if (!buyTarget) return;
    setBusy(true);
    try {
      const res = await api<{
        item: ItemDefinition;
        awarded: number;
        spent: number;
        points: number;
        balance: number;
        user: PublicUser;
      }>(`/items/${buyTarget.id}/purchase`, {
        method: 'POST',
        body: { method: buyMethod },
      });
      setUser(res.user);
      pushToast(
        buyMethod === 'points'
          ? `消耗 ${res.spent} 积分购买「${res.item.name}」成功`
          : `购买「${res.item.name}」成功${res.awarded > 0 ? `，奖励 ${res.awarded} 积分` : ''}`,
        'success',
      );
      setBuyTarget(null);
      await load();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const openBuy = (item: ItemDefinition) => {
    const canChips = (user?.balance ?? 0) >= item.price;
    const canPoints = item.pointsPrice > 0 && (user?.points ?? 0) >= item.pointsPrice;
    setBuyMethod(!canChips && canPoints ? 'points' : 'chips');
    setBuyTarget(item);
  };

  const handleEquip = async (item: ItemDefinition) => {
    const equippedKey = EQUIP_TYPE_BY_ITEM[item.type];
    const isEquipped = state?.equipped[equippedKey] === item.id;
    setBusy(true);
    try {
      const res = await api<ItemsState & { user: PublicUser }>('/items/equip', {
        method: 'POST',
        body: { type: equippedKey, itemId: isEquipped ? null : item.id },
      });
      setState({ items: res.items, owned: res.owned, equipped: res.equipped });
      setCatalog(res.items);
      setUser(res.user);
      pushToast(isEquipped ? `已卸下「${item.name}」` : `已佩戴「${item.name}」`, 'success');
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-[0.04em]">道具商店</h1>
          <p className="mt-1 text-sm text-[var(--text-1)]">
            使用虚拟筹码或积分购买头像边框、称号与牌桌主题；虚拟筹码可通过牌局赢取，积分可通过牌局结算、在线时长或后台充值获得。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-full border border-[var(--line)] bg-black/25 px-3 py-1.5 text-sm">
            <span className="text-[var(--gold)]">◉</span>
            <span className="font-semibold tabular-nums">{formatChips(user?.balance ?? 0)}</span>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-[var(--line)] bg-black/25 px-3 py-1.5 text-sm">
            <span className="text-[#8fd3ff]">★</span>
            <span className="font-semibold tabular-nums">{formatChips(user?.points ?? 0)}</span>
            <span className="text-xs text-[var(--text-2)]">积分</span>
          </div>
        </div>
      </div>

      <div className="scroll-thin mb-4 flex gap-1 overflow-x-auto rounded-xl border border-[var(--line)] bg-black/25 p-1">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              filter === f.key
                ? 'bg-[var(--gold-soft)] text-[var(--gold)]'
                : 'text-[var(--text-1)] hover:text-[var(--text-0)]'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading && !state ? (
        <div className="panel px-4 py-10 text-center text-sm text-[var(--text-2)]">加载中…</div>
      ) : visibleItems.length === 0 ? (
        <div className="panel px-4 py-10 text-center text-sm text-[var(--text-2)]">
          {filter === 'owned' ? '你还没有道具，去商店选购吧' : '暂无道具'}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleItems.map((item) => {
            const owned = ownedSet.has(item.id);
            const equippedKey = EQUIP_TYPE_BY_ITEM[item.type];
            const equipped = state?.equipped[equippedKey] === item.id;
            return (
              <div key={item.id} className="panel flex flex-col p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="badge badge-gold">{ITEM_TYPE_LABEL[item.type] ?? item.type}</span>
                  {equipped && <span className="badge badge-green">佩戴中</span>}
                  {!equipped && owned && <span className="badge">已拥有</span>}
                </div>
                <div className="flex min-h-[104px] items-center justify-center py-3">
                  <ItemPreview item={item} />
                </div>
                <div className="text-base font-semibold text-[var(--text-0)]">{item.name}</div>
                <p className="mt-1 min-h-[40px] text-xs leading-5 text-[var(--text-2)]">{item.description}</p>
                <div className="mt-3 flex items-end justify-between gap-2 border-t border-white/5 pt-3">
                  <div>
                    {owned ? (
                      <div className="text-xs text-[var(--text-2)]">已收入我的道具</div>
                    ) : (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--gold)]">
                          <span>◉</span>
                          <span className="tabular-nums">{formatChips(item.price)}</span>
                          <span className="text-[11px] font-normal text-[var(--text-2)]">虚拟筹码</span>
                        </div>
                        {item.pointsPrice > 0 && (
                          <div className="flex items-center gap-1.5 text-sm font-semibold text-[#8fd3ff]">
                            <span>★</span>
                            <span className="tabular-nums">{formatChips(item.pointsPrice)}</span>
                            <span className="text-[11px] font-normal text-[var(--text-2)]">积分</span>
                          </div>
                        )}
                      </div>
                    )}
                    {item.pointsAward > 0 && (
                      <div className="mt-0.5 text-[11px] text-[#8fd3ff]">
                        筹码购买奖励 +{formatChips(item.pointsAward)} 积分
                      </div>
                    )}
                  </div>
                  {owned ? (
                    <button
                      type="button"
                      className={`btn btn-sm ${equipped ? '' : 'btn-gold-fill'}`}
                      disabled={busy}
                      onClick={() => void handleEquip(item)}
                    >
                      {equipped ? '卸下' : '佩戴'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-gold-fill btn-sm"
                      disabled={busy}
                      onClick={() => openBuy(item)}
                    >
                      购买
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {buyTarget && (
        <Modal
          title="确认购买道具"
          onClose={() => setBuyTarget(null)}
          widthClass="max-w-sm"
          footer={
            <>
              <button type="button" className="btn" onClick={() => setBuyTarget(null)} disabled={busy}>
                取消
              </button>
              <button type="button" className="btn btn-gold-fill" onClick={() => void handleBuy()} disabled={busy}>
                {busy ? '购买中…' : buyMethod === 'points' ? '确认使用积分购买' : '确认使用筹码购买'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-6 text-[var(--text-1)]">
            购买道具「<span className="font-semibold text-[var(--text-0)]">{buyTarget.name}</span>」
          </p>
          {buyTarget.pointsPrice > 0 && (
            <div className="mt-3 grid gap-2">
              <button
                type="button"
                onClick={() => setBuyMethod('chips')}
                className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                  buyMethod === 'chips'
                    ? 'border-[var(--gold)] bg-[var(--gold-soft)] text-[var(--gold)]'
                    : 'border-white/10 text-[var(--text-1)] hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span>使用虚拟筹码</span>
                  <span className="font-semibold tabular-nums">◉ {formatChips(buyTarget.price)}</span>
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-2)]">
                  当前余额 {formatChips(user?.balance ?? 0)}
                  {buyTarget.pointsAward > 0 ? `，购买奖励 +${formatChips(buyTarget.pointsAward)} 积分` : ''}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setBuyMethod('points')}
                className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                  buyMethod === 'points'
                    ? 'border-[#8fd3ff] bg-[rgba(143,211,255,0.12)] text-[#8fd3ff]'
                    : 'border-white/10 text-[var(--text-1)] hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span>使用积分</span>
                  <span className="font-semibold tabular-nums">★ {formatChips(buyTarget.pointsPrice)}</span>
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-2)]">
                  当前积分 {formatChips(user?.points ?? 0)}，积分购买不额外奖励积分
                </div>
              </button>
            </div>
          )}
          <p className="mt-3 text-xs leading-5 text-[var(--text-2)]">
            {buyMethod === 'points'
              ? `确认消耗 ${formatChips(buyTarget.pointsPrice)} 积分购买？购买后道具永久归你所有，积分扣减会同步写入积分流水。`
              : `确认花费 ${formatChips(buyTarget.price)} 虚拟筹码购买？购买后道具永久归你所有${
                  buyTarget.pointsAward > 0 ? `，并奖励 ${formatChips(buyTarget.pointsAward)} 积分` : ''
                }。`}
          </p>
        </Modal>
      )}
    </main>
  );
}
