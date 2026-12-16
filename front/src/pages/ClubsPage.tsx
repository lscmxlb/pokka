import { useEffect, useState, type FormEvent } from 'react';
import type { ClubDetail, ClubRole, ClubSummary, PublicUser } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { formatChips, formatDateTime } from '../lib/format';
import { useAuthStore } from '../store/auth';
import { pushToast } from '../store/toast';
import { Avatar } from '../components/Avatar';
import { Modal } from '../components/Modal';

const ROLE_LABEL: Record<ClubRole, string> = {
  owner: '所有者',
  admin: '管理员',
  member: '成员',
};

const ROLE_BADGE: Record<ClubRole, string> = {
  owner: 'badge badge-gold',
  admin: 'badge badge-purple',
  member: 'badge',
};

export function ClubsPage() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const [clubs, setClubs] = useState<ClubSummary[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ClubDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createDesc, setCreateDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDisband, setConfirmDisband] = useState(false);

  const loadClubs = async (preferId?: string | null) => {
    setListLoading(true);
    try {
      const res = await api<{ clubs: ClubSummary[] }>('/clubs');
      setClubs(res.clubs);
      const nextId = preferId ?? selectedId ?? res.clubs[0]?.id ?? null;
      if (nextId && res.clubs.some((c) => c.id === nextId)) {
        setSelectedId(nextId);
        await loadDetail(nextId);
      } else {
        setSelectedId(null);
        setDetail(null);
      }
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setListLoading(false);
    }
  };

  const loadDetail = async (clubId: string) => {
    setDetailLoading(true);
    try {
      const res = await api<ClubDetail>(`/clubs/${clubId}`);
      setDetail(res);
      setEditName(res.club.name);
      setEditDesc(res.club.description);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    api<{ user: PublicUser }>('/me')
      .then((res) => {
        if (!cancelled) setUser(res.user);
      })
      .catch(() => {});
    void loadClubs(null);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectClub = (clubId: string) => {
    setSelectedId(clubId);
    setEditOpen(false);
    setConfirmDisband(false);
    void loadDetail(clubId);
  };

  const createClub = async (e: FormEvent) => {
    e.preventDefault();
    const name = createName.trim();
    if (!name) {
      pushToast('请填写俱乐部名称', 'error');
      return;
    }
    setCreating(true);
    try {
      const res = await api<{ club: ClubSummary }>('/clubs', {
        method: 'POST',
        body: { name, description: createDesc.trim() },
      });
      pushToast(`俱乐部「${res.club.name}」已创建`, 'success');
      setCreateName('');
      setCreateDesc('');
      await loadClubs(res.club.id);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setCreating(false);
    }
  };

  const joinClub = async (e: FormEvent) => {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      pushToast('请输入邀请码', 'error');
      return;
    }
    setJoining(true);
    try {
      const res = await api<{ club: ClubSummary }>('/clubs/join', {
        method: 'POST',
        body: { code },
      });
      pushToast(`已加入俱乐部「${res.club.name}」`, 'success');
      setJoinCode('');
      await loadClubs(res.club.id);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setJoining(false);
    }
  };

  const copyInviteCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      pushToast(`邀请码 ${code} 已复制`, 'success');
    } catch {
      pushToast(`邀请码：${code}`, 'info');
    }
  };

  const renameOrDescribe = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    const name = editName.trim();
    if (!name) {
      pushToast('俱乐部名称不能为空', 'error');
      return;
    }
    setActionBusy('edit');
    try {
      await api(`/clubs/${detail.club.id}`, {
        method: 'PATCH',
        body: { name, description: editDesc.trim() },
      });
      pushToast('俱乐部资料已更新', 'success');
      setEditOpen(false);
      await loadClubs(detail.club.id);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setActionBusy(null);
    }
  };

  const disbandClub = async () => {
    if (!detail) return;
    setActionBusy('disband');
    try {
      await api(`/clubs/${detail.club.id}`, { method: 'DELETE' });
      pushToast('俱乐部已解散', 'success');
      setConfirmDisband(false);
      setDetail(null);
      setSelectedId(null);
      await loadClubs(null);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setActionBusy(null);
    }
  };

  const setMemberRole = async (userId: string, role: 'admin' | 'member') => {
    if (!detail) return;
    setActionBusy(`role-${userId}`);
    try {
      await api(`/clubs/${detail.club.id}/members/${userId}`, {
        method: 'PATCH',
        body: { role },
      });
      pushToast(role === 'admin' ? '已设为管理员' : '已取消管理员权限', 'success');
      await loadClubs(detail.club.id);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setActionBusy(null);
    }
  };

  const removeMember = async (userId: string, name: string) => {
    if (!detail) return;
    setActionBusy(`remove-${userId}`);
    try {
      await api(`/clubs/${detail.club.id}/members/${userId}`, { method: 'DELETE' });
      pushToast(`已移除成员 ${name}`, 'success');
      await loadClubs(detail.club.id);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setActionBusy(null);
    }
  };

  const leaveClub = async () => {
    if (!detail) return;
    setActionBusy('leave');
    try {
      await api(`/clubs/${detail.club.id}/leave`, { method: 'POST' });
      pushToast('已退出俱乐部', 'success');
      setDetail(null);
      setSelectedId(null);
      await loadClubs(null);
    } catch (err) {
      pushToast(errorMessage(err), 'error');
    } finally {
      setActionBusy(null);
    }
  };

  const myRole = detail?.club.myRole ?? null;
  const isOwner = myRole === 'owner';
  const isOwnerOrAdmin = myRole === 'owner' || myRole === 'admin';

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
      <div className="mb-5">
        <h1 className="text-2xl font-bold tracking-[0.04em]">俱乐部</h1>
        <p className="mt-1 text-sm text-[var(--text-1)]">
          创建或加入俱乐部，邀请好友使用邀请码入会，查看成员与俱乐部内部积分排行榜。
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <div className="space-y-4">
          <form onSubmit={createClub} className="panel space-y-3 p-4">
            <div className="text-sm font-semibold text-[var(--text-0)]">创建俱乐部</div>
            <div>
              <label className="label" htmlFor="club-create-name">
                名称
              </label>
              <input
                id="club-create-name"
                className="input"
                maxLength={30}
                placeholder="例如：周末牌友会"
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
              />
            </div>
            <div>
              <label className="label" htmlFor="club-create-desc">
                简介（可选）
              </label>
              <input
                id="club-create-desc"
                className="input"
                maxLength={200}
                placeholder="一句话介绍你的俱乐部"
                value={createDesc}
                onChange={(e) => setCreateDesc(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-gold-fill w-full" disabled={creating}>
              {creating ? '创建中…' : '创建俱乐部'}
            </button>
          </form>

          <form onSubmit={joinClub} className="panel space-y-3 p-4">
            <div className="text-sm font-semibold text-[var(--text-0)]">加入俱乐部</div>
            <div className="flex gap-2">
              <input
                id="club-join-code"
                className="input flex-1 font-mono uppercase tracking-widest"
                maxLength={20}
                placeholder="输入邀请码"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              />
              <button type="submit" className="btn btn-primary" disabled={joining}>
                {joining ? '加入中…' : '加入'}
              </button>
            </div>
          </form>

          <div className="panel p-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-[var(--text-0)]">我的俱乐部</div>
              <span className="text-xs text-[var(--text-2)]">{clubs.length} 个</span>
            </div>
            <div className="mt-3 space-y-2">
              {listLoading ? (
                <div className="py-4 text-center text-sm text-[var(--text-2)]">加载中…</div>
              ) : clubs.length === 0 ? (
                <div className="rounded-lg border border-dashed border-white/10 px-3 py-4 text-center text-xs leading-5 text-[var(--text-2)]">
                  还没有加入任何俱乐部，创建一个或用邀请码加入吧。
                </div>
              ) : (
                clubs.map((club) => (
                  <button
                    key={club.id}
                    type="button"
                    onClick={() => selectClub(club.id)}
                    className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      selectedId === club.id
                        ? 'border-[var(--gold)] bg-[var(--gold-soft)]'
                        : 'border-white/[0.06] bg-black/20 hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-[var(--text-0)]">
                        {club.name}
                      </span>
                      {club.myRole && (
                        <span className={`${ROLE_BADGE[club.myRole]} shrink-0 !px-1.5 !py-0 !text-[10px]`}>
                          {ROLE_LABEL[club.myRole]}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-[var(--text-2)]">
                      {club.memberCount} 名成员 · 所有者 {club.ownerName}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="min-w-0">
          {!selectedId ? (
            <div className="panel flex flex-col items-center justify-center gap-3 px-6 py-20 text-center">
              <span className="logo-mark">♣</span>
              <div className="text-base font-semibold text-[var(--text-0)]">选择一个俱乐部查看详情</div>
              <p className="max-w-sm text-sm leading-6 text-[var(--text-1)]">
                俱乐部所有者和管理员可以分享邀请码、调整管理员和移除成员；内部排行榜按成员积分排序。
              </p>
            </div>
          ) : detailLoading && !detail ? (
            <div className="panel h-[360px] animate-pulse opacity-60" />
          ) : detail ? (
            <div className="space-y-4">
              <div className="panel p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xl font-bold text-[var(--text-0)]">{detail.club.name}</h2>
                      {myRole && <span className={ROLE_BADGE[myRole]}>{ROLE_LABEL[myRole]}</span>}
                    </div>
                    <p className="mt-1 text-sm leading-6 text-[var(--text-1)]">
                      {detail.club.description || '这个俱乐部还没有填写简介。'}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-2)]">
                      <span>所有者：{detail.club.ownerName}</span>
                      <span>成员：{detail.club.memberCount} / 200</span>
                      <span>创建于 {formatDateTime(detail.club.createdAt)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {isOwner && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setEditOpen((v) => !v)}
                      >
                        {editOpen ? '收起编辑' : '编辑资料'}
                      </button>
                    )}
                    {isOwner ? (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setConfirmDisband(true)}
                      >
                        解散俱乐部
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={actionBusy === 'leave'}
                        onClick={() => void leaveClub()}
                      >
                        {actionBusy === 'leave' ? '退出中…' : '退出俱乐部'}
                      </button>
                    )}
                  </div>
                </div>

                {isOwnerOrAdmin && detail.club.inviteCode && (
                  <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-[rgba(212,168,83,0.3)] bg-[var(--gold-soft)] px-3.5 py-2.5">
                    <span className="text-xs text-[var(--text-2)]">俱乐部邀请码</span>
                    <span className="font-mono text-base font-bold tracking-[0.25em] text-[var(--gold)]">
                      {detail.club.inviteCode}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm ml-auto"
                      onClick={() => void copyInviteCode(detail.club.inviteCode!)}
                    >
                      复制邀请码
                    </button>
                  </div>
                )}

                {editOpen && isOwner && (
                  <form onSubmit={renameOrDescribe} className="mt-4 space-y-3 border-t border-white/5 pt-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="label" htmlFor="club-edit-name">
                          名称
                        </label>
                        <input
                          id="club-edit-name"
                          className="input"
                          maxLength={30}
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor="club-edit-desc">
                          简介
                        </label>
                        <input
                          id="club-edit-desc"
                          className="input"
                          maxLength={200}
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                        />
                      </div>
                    </div>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={actionBusy === 'edit'}>
                      {actionBusy === 'edit' ? '保存中…' : '保存修改'}
                    </button>
                  </form>
                )}
              </div>

              <div className="grid gap-4 xl:grid-cols-[1.15fr_1fr]">
                <div className="panel p-4">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold text-[var(--text-0)]">成员管理</div>
                    <span className="text-xs text-[var(--text-2)]">{detail.members.length} 人</span>
                  </div>
                  <div className="mt-3 divide-y divide-white/5">
                    {detail.members.map((member) => {
                      const isSelf = member.userId === user?.id;
                      const canToggleRole = isOwner && member.role !== 'owner';
                      const canRemove =
                        member.role !== 'owner' &&
                        ((isOwner && member.userId !== user?.id) ||
                          (myRole === 'admin' && member.role === 'member' && member.userId !== user?.id));
                      return (
                        <div key={member.userId} className="flex flex-wrap items-center gap-2.5 py-2.5">
                          <Avatar avatar={member.avatar} size="sm" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-sm text-[var(--text-0)]">
                              <span className="truncate font-medium">{member.displayName}</span>
                              {isSelf && <span className="badge !px-1.5 !py-0 !text-[10px]">我</span>}
                              <span className={ROLE_BADGE[member.role]}>{ROLE_LABEL[member.role]}</span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-[var(--text-2)]">
                              Lv{member.level} {member.levelName} · {formatChips(member.points)} 积分 · 加入于{' '}
                              {formatDateTime(member.joinedAt)}
                            </div>
                          </div>
                          {(canToggleRole || canRemove) && (
                            <div className="flex items-center gap-1.5">
                              {canToggleRole && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={actionBusy === `role-${member.userId}`}
                                  onClick={() =>
                                    void setMemberRole(
                                      member.userId,
                                      member.role === 'admin' ? 'member' : 'admin',
                                    )
                                  }
                                >
                                  {member.role === 'admin' ? '取消管理员' : '设为管理员'}
                                </button>
                              )}
                              {canRemove && (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  disabled={actionBusy === `remove-${member.userId}`}
                                  onClick={() => void removeMember(member.userId, member.displayName)}
                                >
                                  移除
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="panel p-4">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold text-[var(--text-0)]">俱乐部排行榜</div>
                    <span className="text-xs text-[var(--text-2)]">按积分排序</span>
                  </div>
                  <div className="mt-3 space-y-1.5">
                    {detail.rankings.map((entry) => (
                      <div
                        key={entry.userId}
                        className="flex items-center gap-2.5 rounded-lg border border-white/[0.05] bg-black/20 px-2.5 py-2"
                      >
                        <span
                          className={`w-5 text-center text-xs font-bold tabular-nums ${
                            entry.rank <= 3 ? 'text-[var(--gold)]' : 'text-[var(--text-2)]'
                          }`}
                        >
                          {entry.rank}
                        </span>
                        <Avatar avatar={entry.avatar} size="xs" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm text-[var(--text-0)]">{entry.displayName}</div>
                          <div className="text-[10px] text-[var(--text-2)]">
                            Lv{entry.level} {entry.levelName}
                          </div>
                        </div>
                        <span className="text-sm font-semibold tabular-nums text-[#8fd3ff]">
                          {formatChips(entry.points)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="panel px-6 py-16 text-center text-sm text-[var(--text-2)]">
              加载俱乐部详情失败，请重新选择。
            </div>
          )}
        </div>
      </div>

      {confirmDisband && detail && (
        <Modal
          title="解散俱乐部"
          onClose={() => setConfirmDisband(false)}
          widthClass="max-w-sm"
          footer={
            <>
              <button type="button" className="btn" onClick={() => setConfirmDisband(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={actionBusy === 'disband'}
                onClick={() => void disbandClub()}
              >
                {actionBusy === 'disband' ? '解散中…' : '确认解散'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-6 text-[var(--text-1)]">
            确认解散俱乐部「{detail.club.name}」？所有成员将自动退出，且无法恢复。
          </p>
        </Modal>
      )}
    </main>
  );
}
