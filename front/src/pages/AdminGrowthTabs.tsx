import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type {
  AdminUserRow,
  ItemDefinition,
  ItemType,
  PointsEntry,
  PointsRules,
  RankingPeriod,
  RankingResponse,
  UserLevel,
} from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { ITEM_TYPE_LABEL, useCatalogStore } from '../store/catalog';
import { formatChips, formatDateTime, formatSigned, pointsReasonLabel } from '../lib/format';
import { pushToast } from '../store/toast';
import { Modal } from '../components/Modal';
import { RankingBoard, RANKING_PERIOD_TABS } from '../components/RankingBoard';

function FieldLabel({ htmlFor, children }: { htmlFor?: string; children: ReactNode }) {
  return (
    <label className="label" htmlFor={htmlFor}>
      {children}
    </label>
  );
}

export function AdminPointsTab() {
  const [rules, setRules] = useState<PointsRules | null>(null);
  const [rulesSaving, setRulesSaving] = useState(false);
  const [levels, setLevels] = useState<Array<{ name: string; minPoints: number }>>([]);
  const [levelsSaving, setLevelsSaving] = useState(false);
  const [ledger, setLedger] = useState<PointsEntry[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [search, setSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<AdminUserRow | null>(null);
  const [delta, setDelta] = useState('');
  const [note, setNote] = useState('');
  const [adjusting, setAdjusting] = useState(false);
  const [rechargeAmount, setRechargeAmount] = useState('');
  const [rechargeNote, setRechargeNote] = useState('');
  const [recharging, setRecharging] = useState(false);

  const loadLedger = async () => {
    setLedgerLoading(true);
    try {
      const res = await api<{ entries: PointsEntry[] }>('/admin/points/ledger?limit=100');
      setLedger(res.entries);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLedgerLoading(false);
    }
  };

  const loadUsers = async (q = '') => {
    try {
      const res = await api<{ users: AdminUserRow[] }>(
        `/admin/users${q ? `?search=${encodeURIComponent(q)}` : ''}`,
      );
      setUsers(res.users);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    }
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api<{ rules: PointsRules }>('/admin/points/rules'),
      api<{ levels: UserLevel[] }>('/admin/levels'),
    ])
      .then(([rulesRes, levelsRes]) => {
        if (cancelled) return;
        setRules(rulesRes.rules);
        setLevels(levelsRes.levels.map((l) => ({ name: l.name, minPoints: l.minPoints })));
      })
      .catch((err) => {
        if (!cancelled) pushToast(errorMessage(err), 'error');
      });
    void loadLedger();
    void loadUsers();
    return () => {
      cancelled = true;
    };
  }, []);

  const saveRules = async (e: FormEvent) => {
    e.preventDefault();
    if (!rules) return;
    setRulesSaving(true);
    try {
      const res = await api<{ rules: PointsRules }>('/admin/points/rules', { method: 'PUT', body: rules });
      setRules(res.rules);
      pushToast('积分规则已保存，新的牌局与在线时长将按新规则结算', 'success');
      void loadUsers(search.trim());
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setRulesSaving(false);
    }
  };

  const saveLevels = async (e: FormEvent) => {
    e.preventDefault();
    setLevelsSaving(true);
    try {
      const res = await api<{ levels: UserLevel[] }>('/admin/levels', {
        method: 'PUT',
        body: { levels: levels.map((l) => ({ name: l.name.trim(), minPoints: Math.floor(l.minPoints) })) },
      });
      setLevels(res.levels.map((l) => ({ name: l.name, minPoints: l.minPoints })));
      pushToast('等级配置已保存，并已重算所有用户等级', 'success');
      void loadUsers(search.trim());
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLevelsSaving(false);
    }
  };

  const submitAdjust = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedUser) {
      pushToast('请先选择要调整积分的用户', 'error');
      return;
    }
    const value = Number(delta);
    if (!Number.isInteger(value) || value === 0) {
      pushToast('调整积分必须为非零整数', 'error');
      return;
    }
    if (!note.trim()) {
      pushToast('请填写调整备注', 'error');
      return;
    }
    setAdjusting(true);
    try {
      const res = await api<{ user: AdminUserRow; points: number; applied: number }>('/admin/points/adjust', {
        method: 'POST',
        body: { userId: selectedUser.id, delta: value, note: note.trim() },
      });
      pushToast(
        `已为「${res.user.displayName}」调整 ${formatSigned(res.applied)} 积分，当前 ${res.points} 积分`,
        'success',
      );
      setSelectedUser({ ...selectedUser, ...res.user });
      setDelta('');
      setNote('');
      await Promise.all([loadLedger(), loadUsers(search.trim())]);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setAdjusting(false);
    }
  };

  const submitRecharge = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedUser) {
      pushToast('请先选择要充值的用户', 'error');
      return;
    }
    const amount = Number(rechargeAmount);
    if (!Number.isInteger(amount) || amount <= 0) {
      pushToast('充值积分必须为正整数', 'error');
      return;
    }
    if (!rechargeNote.trim()) {
      pushToast('请填写充值备注', 'error');
      return;
    }
    setRecharging(true);
    try {
      const res = await api<{ user: AdminUserRow; points: number; applied: number }>('/admin/points/recharge', {
        method: 'POST',
        body: { userId: selectedUser.id, amount, note: rechargeNote.trim() },
      });
      pushToast(
        `已为「${res.user.displayName}」充值 ${formatSigned(res.applied)} 积分，当前 ${res.points} 积分`,
        'success',
      );
      setSelectedUser({ ...selectedUser, ...res.user });
      setRechargeAmount('');
      setRechargeNote('');
      await Promise.all([loadLedger(), loadUsers(search.trim())]);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setRecharging(false);
    }
  };

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    void loadUsers(search.trim());
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <form onSubmit={saveRules} className="panel space-y-4 p-5">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-0)]">积分规则</h2>
            <p className="mt-1 text-xs text-[var(--text-2)]">
              牌局结算按净筹码折算，在线时长仅在已入座且连接在线时累计，按自然日封顶。
            </p>
          </div>
          {!rules ? (
            <div className="py-6 text-sm text-[var(--text-2)]">加载中…</div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <FieldLabel htmlFor="rule-win">净赢每 100 筹码奖励积分</FieldLabel>
                  <input
                    id="rule-win"
                    type="number"
                    min={0}
                    max={10000}
                    step="any"
                    className="input"
                    value={rules.handWinPointsPer100}
                    onChange={(e) => setRules({ ...rules, handWinPointsPer100: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="rule-loss">净输每 100 筹码扣减积分</FieldLabel>
                  <input
                    id="rule-loss"
                    type="number"
                    min={0}
                    max={10000}
                    step="any"
                    className="input"
                    value={rules.handLossPointsPer100}
                    onChange={(e) => setRules({ ...rules, handLossPointsPer100: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="rule-online">在线每分钟奖励积分</FieldLabel>
                  <input
                    id="rule-online"
                    type="number"
                    min={0}
                    max={10000}
                    step="any"
                    className="input"
                    value={rules.onlinePointsPerMinute}
                    onChange={(e) => setRules({ ...rules, onlinePointsPerMinute: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="rule-cap">每日最多计入在线分钟数</FieldLabel>
                  <input
                    id="rule-cap"
                    type="number"
                    min={0}
                    max={1440}
                    step="any"
                    className="input"
                    value={rules.onlineDailyCapMinutes}
                    onChange={(e) => setRules({ ...rules, onlineDailyCapMinutes: Number(e.target.value) })}
                  />
                </div>
              </div>
              <button type="submit" className="btn btn-gold-fill" disabled={rulesSaving}>
                {rulesSaving ? '保存中…' : '保存积分规则'}
              </button>
            </>
          )}
        </form>

        <form onSubmit={saveLevels} className="panel space-y-3 p-5">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-0)]">等级配置</h2>
            <p className="mt-1 text-xs text-[var(--text-2)]">
              按最低积分阈值自动定级，阈值需严格递增且第一级为 0；保存后立即重算全部用户等级。
            </p>
          </div>
          <div className="space-y-2">
            {levels.map((lv, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <span className="w-12 shrink-0 text-xs font-semibold text-[var(--gold)]">Lv{idx + 1}</span>
                <input
                  className="input flex-1"
                  placeholder="等级名称"
                  maxLength={20}
                  value={lv.name}
                  onChange={(e) =>
                    setLevels(levels.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                  }
                />
                <input
                  type="number"
                  min={idx === 0 ? 0 : 1}
                  max={1000000000}
                  step={1}
                  className="input w-32"
                  placeholder="最低积分"
                  disabled={idx === 0}
                  value={lv.minPoints}
                  onChange={(e) =>
                    setLevels(
                      levels.map((x, i) => (i === idx ? { ...x, minPoints: Number(e.target.value) } : x)),
                    )
                  }
                />
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={levels.length <= 1}
                  onClick={() => setLevels(levels.filter((_, i) => i !== idx))}
                >
                  删除
                </button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-sm"
              disabled={levels.length >= 20}
              onClick={() => {
                const last = levels[levels.length - 1];
                setLevels([...levels, { name: `等级${levels.length + 1}`, minPoints: (last?.minPoints ?? 0) + 500 }]);
              }}
            >
              + 添加等级
            </button>
            <button type="submit" className="btn btn-gold-fill btn-sm" disabled={levelsSaving}>
              {levelsSaving ? '保存中…' : '保存等级配置'}
            </button>
          </div>
        </form>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <div className="panel space-y-4 p-5">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-0)]">用户积分充值 / 调整</h2>
            <p className="mt-1 text-xs text-[var(--text-2)]">
              充值仅增加积分，用于后台虚拟积分充值；调整支持加分或扣分。两者都会写入积分流水并保留操作人与备注，不涉及真实支付。
            </p>
          </div>
          <div className="flex gap-2">
            <input
              className="input flex-1"
              placeholder="搜索昵称 / 邮箱 / 手机号 / ID"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submitSearch(e);
                }
              }}
            />
            <button type="button" className="btn btn-sm" onClick={() => void loadUsers(search.trim())}>
              搜索
            </button>
          </div>
          <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-white/10 bg-black/20 p-1.5">
            {users.length === 0 && <div className="px-2 py-4 text-center text-xs text-[var(--text-2)]">无匹配用户</div>}
            {users.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => setSelectedUser(u)}
                className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                  selectedUser?.id === u.id
                    ? 'bg-[var(--gold-soft)] text-[var(--gold)]'
                    : 'text-[var(--text-1)] hover:bg-white/5'
                }`}
              >
                <span className="min-w-0 truncate">
                  <span className="font-medium">{u.displayName}</span>
                  <span className="ml-1.5 text-[10px] text-[var(--text-2)]">{u.identifier ?? u.id.slice(0, 8)}</span>
                </span>
                <span className="shrink-0 tabular-nums">
                  ★ {formatChips(u.points)} · {u.levelName}
                </span>
              </button>
            ))}
          </div>
          {selectedUser && (
            <div className="rounded-lg border border-[rgba(212,168,83,0.3)] bg-[var(--gold-soft)] px-3 py-2 text-xs text-[#f0d9a6]">
              已选择：{selectedUser.displayName}（当前 {selectedUser.points} 积分 / {selectedUser.levelName}）
            </div>
          )}

          <form onSubmit={submitRecharge} className="space-y-3 rounded-lg border border-[rgba(44,184,123,0.25)] bg-[rgba(44,184,123,0.06)] p-3">
            <div className="text-sm font-semibold text-[var(--text-0)]">积分充值（仅增加）</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="recharge-amount">充值积分</FieldLabel>
                <input
                  id="recharge-amount"
                  type="number"
                  min={1}
                  max={1000000}
                  step={1}
                  className="input"
                  placeholder="例如 100"
                  value={rechargeAmount}
                  onChange={(e) => setRechargeAmount(e.target.value)}
                />
              </div>
              <div>
                <FieldLabel htmlFor="recharge-note">充值备注（必填）</FieldLabel>
                <input
                  id="recharge-note"
                  className="input"
                  maxLength={200}
                  placeholder="例如：后台充值"
                  value={rechargeNote}
                  onChange={(e) => setRechargeNote(e.target.value)}
                />
              </div>
            </div>
            <button type="submit" className="btn btn-gold-fill" disabled={recharging}>
              {recharging ? '充值中…' : '确认充值积分'}
            </button>
          </form>

          <form onSubmit={submitAdjust} className="space-y-3 rounded-lg border border-white/10 bg-black/15 p-3">
            <div className="text-sm font-semibold text-[var(--text-0)]">手动调整积分</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="adjust-delta">调整积分（正数加分，负数扣分）</FieldLabel>
                <input
                  id="adjust-delta"
                  type="number"
                  step={1}
                  className="input"
                  placeholder="例如 100 或 -50"
                  value={delta}
                  onChange={(e) => setDelta(e.target.value)}
                />
              </div>
              <div>
                <FieldLabel htmlFor="adjust-note">调整备注（必填）</FieldLabel>
                <input
                  id="adjust-note"
                  className="input"
                  maxLength={200}
                  placeholder="例如：周末活动奖励"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>
            <button type="submit" className="btn btn-gold-fill" disabled={adjusting}>
              {adjusting ? '提交中…' : '确认调整积分'}
            </button>
          </form>
        </div>

        <div className="panel overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
            <div className="text-sm font-semibold text-[var(--text-0)]">积分流水审计</div>
            <button type="button" className="btn btn-sm" onClick={() => void loadLedger()} disabled={ledgerLoading}>
              {ledgerLoading ? '刷新中…' : '刷新'}
            </button>
          </div>
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full min-w-[680px] text-xs">
              <thead className="sticky top-0 bg-[#0c1c16]">
                <tr className="border-b border-white/5 text-left text-[11px] text-[var(--text-2)]">
                  <th className="px-3 py-2 font-normal">时间</th>
                  <th className="px-3 py-2 font-normal">用户</th>
                  <th className="px-3 py-2 text-right font-normal">变动</th>
                  <th className="px-3 py-2 text-right font-normal">变动后</th>
                  <th className="px-3 py-2 font-normal">来源 / 备注</th>
                  <th className="px-3 py-2 font-normal">操作人</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((entry) => (
                  <tr key={entry.id} className="table-row-hover border-b border-white/5 last:border-b-0">
                    <td className="whitespace-nowrap px-3 py-2 text-[var(--text-2)]">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-[var(--text-0)]">{entry.userName ?? entry.userId}</div>
                      <div className="font-mono text-[10px] text-[var(--text-2)]">{entry.userId?.slice(0, 8) ?? '—'}</div>
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold tabular-nums ${
                        entry.delta > 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                      }`}
                    >
                      {formatSigned(entry.delta)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--text-1)]">
                      {formatChips(entry.pointsAfter)}
                    </td>
                    <td className="max-w-[220px] px-3 py-2">
                      <div className="text-[var(--text-1)]">{pointsReasonLabel(entry.reason)}</div>
                      <div className="truncate text-[10px] text-[var(--text-2)]" title={entry.note ?? entry.refId ?? ''}>
                        {entry.note ?? entry.refId ?? '—'}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-[var(--text-2)]">{entry.operatorName ?? '系统'}</td>
                  </tr>
                ))}
                {!ledgerLoading && ledger.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-[var(--text-2)]">
                      暂无积分流水
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

const EMPTY_ITEM_FORM = {
  id: '',
  name: '',
  description: '',
  type: 'frame' as ItemType,
  price: 500,
  pointsPrice: 0,
  pointsAward: 50,
  sortOrder: 100,
  active: true,
  color: '#e8b84a',
  glow: '#ffd978',
  felt: '#0f5132',
  feltDark: '#093a24',
  accent: '#5fe0b0',
};

type ItemFormState = typeof EMPTY_ITEM_FORM;

function itemToForm(item: ItemDefinition): ItemFormState {
  const p = item.payload ?? {};
  const str = (key: string, fallback: string) => (typeof p[key] === 'string' ? String(p[key]) : fallback);
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    type: item.type,
    price: item.price,
    pointsPrice: item.pointsPrice ?? 0,
    pointsAward: item.pointsAward,
    sortOrder: item.sortOrder ?? 100,
    active: item.active,
    color: str('color', '#e8b84a'),
    glow: str('glow', '#ffd978'),
    felt: str('felt', '#0f5132'),
    feltDark: str('feltDark', '#093a24'),
    accent: str('accent', '#5fe0b0'),
  };
}

function formToPayload(form: ItemFormState): Record<string, string> {
  if (form.type === 'frame') return { color: form.color, glow: form.glow };
  if (form.type === 'title') return { color: form.color };
  return { felt: form.felt, feltDark: form.feltDark, accent: form.accent };
}

export function AdminItemsTab() {
  const [items, setItems] = useState<ItemDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<ItemFormState>({ ...EMPTY_ITEM_FORM });
  const [saving, setSaving] = useState(false);
  const setCatalog = useCatalogStore((s) => s.setItems);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api<{ items: ItemDefinition[] }>('/admin/items');
      setItems(res.items);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const openNew = () => {
    setForm({ ...EMPTY_ITEM_FORM });
    setEditingId('new');
  };

  const openEdit = (item: ItemDefinition) => {
    setForm(itemToForm(item));
    setEditingId(item.id);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      pushToast('请填写道具名称', 'error');
      return;
    }
    if (editingId === 'new' && !/^[a-z0-9_]{2,32}$/.test(form.id.trim())) {
      pushToast('道具 ID 需为 2-32 位小写字母、数字或下划线', 'error');
      return;
    }
    const body = {
      ...(editingId === 'new' ? { id: form.id.trim() } : {}),
      name: form.name.trim(),
      description: form.description.trim(),
      type: form.type,
      price: Math.floor(Number(form.price) || 0),
      pointsPrice: Math.floor(Number(form.pointsPrice) || 0),
      pointsAward: Math.floor(Number(form.pointsAward) || 0),
      sortOrder: Math.floor(Number(form.sortOrder) || 0),
      active: form.active,
      payload: formToPayload(form),
    };
    if (body.price < 0 || body.pointsPrice < 0 || body.pointsAward < 0) {
      pushToast('筹码价格、积分价格与奖励积分不能为负', 'error');
      return;
    }
    setSaving(true);
    try {
      if (editingId === 'new') {
        await api('/admin/items', { method: 'POST', body });
        pushToast('道具已创建', 'success');
      } else {
        await api(`/admin/items/${editingId}`, { method: 'PUT', body });
        pushToast('道具已更新', 'success');
      }
      setEditingId(null);
      await load();
      setCatalog((await api<{ items: ItemDefinition[] }>('/items')).items);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (item: ItemDefinition) => {
    try {
      await api(`/admin/items/${item.id}`, {
        method: 'PUT',
        body: {
          name: item.name,
          description: item.description,
          type: item.type,
          price: item.price,
          pointsPrice: item.pointsPrice ?? 0,
          pointsAward: item.pointsAward,
          active: !item.active,
          payload: item.payload,
          sortOrder: item.sortOrder ?? 100,
        },
      });
      pushToast(item.active ? '道具已下架' : '道具已上架', 'success');
      await load();
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-[var(--text-2)]">共 {items.length} 件道具（含已下架）</div>
        <button type="button" className="btn btn-gold-fill btn-sm" onClick={openNew}>
          + 新增道具
        </button>
      </div>

      <div className="panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-sm">
            <thead>
              <tr className="border-b border-white/5 text-left text-[11px] tracking-wider text-[var(--text-2)]">
                <th className="px-4 py-2.5 font-normal">道具</th>
                <th className="px-4 py-2.5 font-normal">类型</th>
                <th className="px-4 py-2.5 text-right font-normal">价格（虚拟筹码）</th>
                <th className="px-4 py-2.5 text-right font-normal">积分价格</th>
                <th className="px-4 py-2.5 text-right font-normal">奖励积分</th>
                <th className="px-4 py-2.5 font-normal">排序</th>
                <th className="px-4 py-2.5 font-normal">状态</th>
                <th className="px-4 py-2.5 text-right font-normal">操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="table-row-hover border-b border-white/5 last:border-b-0">
                  <td className="px-4 py-3">
                    <div className="font-medium text-[var(--text-0)]">{item.name}</div>
                    <div className="mt-0.5 font-mono text-[10px] text-[var(--text-2)]">{item.id}</div>
                    <div className="mt-0.5 max-w-[260px] truncate text-xs text-[var(--text-2)]">
                      {item.description || '—'}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--text-1)]">
                    {ITEM_TYPE_LABEL[item.type] ?? item.type}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-[var(--text-1)]">
                    {formatChips(item.price)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-[#8fd3ff]">
                    {item.pointsPrice > 0 ? `★ ${formatChips(item.pointsPrice)}` : '—'}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-[#8fd3ff]">
                    +{formatChips(item.pointsAward)}
                  </td>
                  <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-2)]">{item.sortOrder ?? 100}</td>
                  <td className="px-4 py-3">
                    {item.active ? (
                      <span className="badge badge-green">上架中</span>
                    ) : (
                      <span className="badge badge-red">已下架</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-1.5">
                      <button type="button" className="btn btn-sm" onClick={() => openEdit(item)}>
                        编辑
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${item.active ? 'btn-danger' : 'btn-success'}`}
                        onClick={() => void toggleActive(item)}
                      >
                        {item.active ? '下架' : '上架'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && items.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-[var(--text-2)]">
                    暂无道具
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editingId && (
        <Modal
          title={editingId === 'new' ? '新增道具' : `编辑道具：${editingId}`}
          onClose={() => setEditingId(null)}
          widthClass="max-w-2xl"
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEditingId(null)} disabled={saving}>
                取消
              </button>
              <button type="submit" form="item-editor-form" className="btn btn-gold-fill" disabled={saving}>
                {saving ? '保存中…' : '保存道具'}
              </button>
            </>
          }
        >
          <form id="item-editor-form" onSubmit={save} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="item-id">道具 ID（小写字母/数字/下划线，创建后不可改）</FieldLabel>
                <input
                  id="item-id"
                  className="input"
                  disabled={editingId !== 'new'}
                  value={form.id}
                  placeholder="例如 theme_royal"
                  onChange={(e) => setForm({ ...form, id: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel htmlFor="item-name">名称</FieldLabel>
                <input
                  id="item-name"
                  className="input"
                  maxLength={30}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel htmlFor="item-type">类型</FieldLabel>
                <select
                  id="item-type"
                  className="input"
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value as ItemType })}
                >
                  <option value="frame">头像边框</option>
                  <option value="title">称号</option>
                  <option value="theme">牌桌主题</option>
                </select>
              </div>
              <div>
                <FieldLabel htmlFor="item-sort">排序（越小越靠前）</FieldLabel>
                <input
                  id="item-sort"
                  type="number"
                  min={0}
                  step={1}
                  className="input"
                  value={form.sortOrder}
                  onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })}
                />
              </div>
              <div>
                <FieldLabel htmlFor="item-price">价格（虚拟筹码）</FieldLabel>
                <input
                  id="item-price"
                  type="number"
                  min={0}
                  step={1}
                  className="input"
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: Number(e.target.value) })}
                />
              </div>
              <div>
                <FieldLabel htmlFor="item-points-price">积分价格（0 表示不开放积分购买）</FieldLabel>
                <input
                  id="item-points-price"
                  type="number"
                  min={0}
                  step={1}
                  className="input"
                  value={form.pointsPrice}
                  onChange={(e) => setForm({ ...form, pointsPrice: Number(e.target.value) })}
                />
              </div>
              <div>
                <FieldLabel htmlFor="item-points">筹码购买奖励积分</FieldLabel>
                <input
                  id="item-points"
                  type="number"
                  min={0}
                  step={1}
                  className="input"
                  value={form.pointsAward}
                  onChange={(e) => setForm({ ...form, pointsAward: Number(e.target.value) })}
                />
              </div>
            </div>
            <div>
              <FieldLabel htmlFor="item-desc">描述</FieldLabel>
              <textarea
                id="item-desc"
                className="textarea min-h-[68px]"
                maxLength={200}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
            <div className="rounded-lg border border-white/10 bg-black/20 p-3">
              <div className="mb-2 text-xs font-semibold text-[var(--text-1)]">样式配置</div>
              {form.type === 'frame' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <FieldLabel htmlFor="item-color">边框颜色</FieldLabel>
                    <div className="flex gap-2">
                      <input
                        id="item-color"
                        type="color"
                        className="h-9 w-12 cursor-pointer rounded border border-white/10 bg-transparent"
                        value={form.color}
                        onChange={(e) => setForm({ ...form, color: e.target.value })}
                      />
                      <input
                        className="input flex-1"
                        value={form.color}
                        onChange={(e) => setForm({ ...form, color: e.target.value })}
                      />
                    </div>
                  </div>
                  <div>
                    <FieldLabel htmlFor="item-glow">光晕颜色</FieldLabel>
                    <div className="flex gap-2">
                      <input
                        id="item-glow"
                        type="color"
                        className="h-9 w-12 cursor-pointer rounded border border-white/10 bg-transparent"
                        value={form.glow}
                        onChange={(e) => setForm({ ...form, glow: e.target.value })}
                      />
                      <input
                        className="input flex-1"
                        value={form.glow}
                        onChange={(e) => setForm({ ...form, glow: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              )}
              {form.type === 'title' && (
                <div>
                  <FieldLabel htmlFor="item-title-color">称号颜色</FieldLabel>
                  <div className="flex gap-2">
                    <input
                      id="item-title-color"
                      type="color"
                      className="h-9 w-12 cursor-pointer rounded border border-white/10 bg-transparent"
                      value={form.color}
                      onChange={(e) => setForm({ ...form, color: e.target.value })}
                    />
                    <input
                      className="input flex-1"
                      value={form.color}
                      onChange={(e) => setForm({ ...form, color: e.target.value })}
                    />
                  </div>
                </div>
              )}
              {form.type === 'theme' && (
                <div className="grid gap-3 sm:grid-cols-3">
                  {(
                    [
                      ['felt', '牌桌主色', form.felt],
                      ['feltDark', '牌桌暗色', form.feltDark],
                      ['accent', '强调色', form.accent],
                    ] as const
                  ).map(([key, label, value]) => (
                    <div key={key}>
                      <FieldLabel htmlFor={`item-${key}`}>{label}</FieldLabel>
                      <div className="flex gap-2">
                        <input
                          id={`item-${key}`}
                          type="color"
                          className="h-9 w-12 cursor-pointer rounded border border-white/10 bg-transparent"
                          value={value}
                          onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                        />
                        <input
                          className="input flex-1"
                          value={value}
                          onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-1)]">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[#d4a853]"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
              />
              上架（玩家可在道具商店看到并购买）
            </label>
          </form>
        </Modal>
      )}
    </div>
  );
}

export function AdminRankingsTab() {
  const [period, setPeriod] = useState<RankingPeriod>('overall');
  const [data, setData] = useState<RankingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const catalogLoaded = useCatalogStore((s) => s.loaded);
  const loadCatalog = useCatalogStore((s) => s.load);

  useEffect(() => {
    if (!catalogLoaded) void loadCatalog(true);
  }, [catalogLoaded, loadCatalog]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<RankingResponse>(`/rankings?period=${period}&limit=100`)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) pushToast(errorMessage(err), 'error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [period]);

  const activeTab = RANKING_PERIOD_TABS.find((t) => t.key === period) ?? RANKING_PERIOD_TABS[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-xl border border-[var(--line)] bg-black/25 p-1">
          {RANKING_PERIOD_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setPeriod(t.key)}
              className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
                period === t.key
                  ? 'bg-[var(--gold-soft)] text-[var(--gold)]'
                  : 'text-[var(--text-1)] hover:text-[var(--text-0)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="text-xs text-[var(--text-2)]">{activeTab.hint}（不含管理员）</div>
      </div>
      {loading && !data ? (
        <div className="panel px-4 py-10 text-center text-sm text-[var(--text-2)]">加载中…</div>
      ) : (
        <RankingBoard entries={data?.entries ?? []} me={null} scoreLabel={activeTab.scoreLabel} />
      )}
    </div>
  );
}
