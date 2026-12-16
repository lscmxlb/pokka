import { useEffect } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import type { PublicUser } from '@poker/protocol';
import { api } from '../lib/api';
import { formatChips } from '../lib/format';
import { useAuthStore } from '../store/auth';
import { Avatar } from './Avatar';

const NAV_ITEMS = [
  { to: '/', label: '大厅', end: true },
  { to: '/tournaments', label: '锦标赛' },
  { to: '/clubs', label: '俱乐部' },
  { to: '/rankings', label: '排行榜' },
  { to: '/items', label: '道具' },
  { to: '/wallet', label: '钱包' },
  { to: '/history', label: '牌局记录' },
  { to: '/profile', label: '个人中心' },
];

export function TopNav() {
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const setUser = useAuthStore((s) => s.setUser);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    let cancelled = false;
    api<{ user: PublicUser }>('/me')
      .then((res) => {
        if (!cancelled) setUser(res.user);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [location.pathname, token, setUser]);

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <header className="sticky top-0 z-40 h-[60px] border-b border-[var(--line)] bg-[rgba(8,19,15,0.88)] backdrop-blur">
      <div className="mx-auto flex h-full max-w-6xl items-center gap-3 px-4">
        <Link to="/" className="flex shrink-0 items-center gap-2">
          <span className="logo-mark">♠</span>
          <span className="hidden text-[15px] font-bold tracking-[0.12em] text-[var(--gold)] sm:inline">
            POKER HALL
          </span>
        </Link>

        <nav className="scroll-thin flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `rounded-lg px-2.5 py-1.5 text-[13px] whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-[var(--gold-soft)] text-[var(--gold)]'
                    : 'text-[var(--text-1)] hover:bg-white/5 hover:text-[var(--text-0)]'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
          {user?.role === 'admin' && (
            <NavLink
              to="/admin"
              className={({ isActive }) =>
                `rounded-lg px-2.5 py-1.5 text-[13px] whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-[var(--gold-soft)] text-[var(--gold)]'
                    : 'text-[#b9a2f2] hover:bg-white/5'
                }`
              }
            >
              管理后台
            </NavLink>
          )}
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <div
            className="flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-black/25 px-2.5 py-1 text-[13px]"
            title="我的筹码"
          >
            <span className="text-[var(--gold)]">◉</span>
            <span className="font-semibold tabular-nums text-[var(--text-0)]">
              {formatChips(user?.balance ?? 0)}
            </span>
          </div>
          <Link
            to="/profile"
            className="hidden items-center gap-1.5 rounded-full border border-[rgba(143,211,255,0.25)] bg-[rgba(143,211,255,0.08)] px-2.5 py-1 text-[12px] sm:flex"
            title="我的积分与等级"
          >
            <span className="text-[#8fd3ff]">★</span>
            <span className="font-semibold tabular-nums text-[var(--text-0)]">
              {formatChips(user?.points ?? 0)}
            </span>
            <span className="text-[var(--text-2)]">Lv{user?.level ?? 1}</span>
          </Link>
          {user && (
            <div className="hidden items-center gap-2 md:flex">
              <Avatar avatar={user.avatar} size="sm" />
              <span className="max-w-[96px] truncate text-[13px] text-[var(--text-1)]">
                {user.displayName}
              </span>
            </div>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout}>
            退出
          </button>
        </div>
      </div>
    </header>
  );
}
