import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import type { AuthResponse } from '@poker/protocol';
import { api, errorMessage } from '../lib/api';
import { useAuthStore } from '../store/auth';
import { pushToast } from '../store/toast';
import { PlayingCard } from '../components/PlayingCard';

export function LoginPage() {
  const token = useAuthStore((s) => s.token);
  const setAuth = useAuthStore((s) => s.setAuth);
  const navigate = useNavigate();

  const [tab, setTab] = useState<'guest' | 'otp'>('guest');
  const [guestName, setGuestName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [otpSent, setOtpSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [agreed, setAgreed] = useState(false);

  if (token) return <Navigate to="/" replace />;

  const finish = (res: AuthResponse) => {
    setAuth(res.token, res.user);
    pushToast(`欢迎，${res.user.displayName}`, 'success');
    navigate('/', { replace: true });
  };

  const handleGuest = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!agreed) {
      setError('请先阅读并同意用户协议与隐私政策');
      return;
    }
    const name = guestName.trim();
    if (name.length < 1 || name.length > 20) {
      setError('昵称长度需为 1-20 个字符');
      return;
    }
    setBusy(true);
    try {
      const res = await api<AuthResponse>('/auth/guest', {
        method: 'POST',
        body: { displayName: name, acceptedTerms: agreed },
      });
      finish(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRequestOtp = async () => {
    setError(null);
    if (!agreed) {
      setError('请先阅读并同意用户协议与隐私政策');
      return;
    }
    const id = identifier.trim();
    if (!id) {
      setError('请输入手机号或邮箱');
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(id) && !/^\d{5,20}$/.test(id)) {
      setError('请输入正确的邮箱，或 5-20 位数字手机号');
      return;
    }
    setSending(true);
    try {
      const res = await api<{ ok: boolean; devCode?: string }>('/auth/request-otp', {
        method: 'POST',
        body: { identifier: id, acceptedTerms: agreed },
      });
      setOtpSent(true);
      if (res.devCode) {
        setDevCode(res.devCode);
        setCode(res.devCode);
        pushToast('开发模式：验证码已自动填入', 'info');
      } else {
        setDevCode(null);
        pushToast('验证码已发送，5 分钟内有效', 'success');
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!agreed) {
      setError('请先阅读并同意用户协议与隐私政策');
      return;
    }
    const id = identifier.trim();
    const c = code.trim();
    if (!otpSent) {
      setError('请先获取验证码');
      return;
    }
    if (!/^\d{6}$/.test(c)) {
      setError('请输入 6 位数字验证码');
      return;
    }
    setBusy(true);
    try {
      const res = await api<AuthResponse>('/auth/verify-otp', {
        method: 'POST',
        body: {
          identifier: id,
          code: c,
          displayName: displayName.trim() || undefined,
          acceptedTerms: agreed,
        },
      });
      finish(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.15fr_1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden p-12 lg:flex">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(700px_420px_at_30%_20%,rgba(212,168,83,0.13),transparent_65%)]" />
        <div className="relative">
          <div className="flex items-center gap-3">
            <span className="logo-mark !h-11 !w-11 !text-2xl">♠</span>
            <span className="text-xl font-bold tracking-[0.22em] text-[var(--gold)]">POKER HALL</span>
          </div>
          <h1 className="mt-16 text-5xl font-bold leading-tight tracking-[0.06em] text-[var(--text-0)]">
            私人牌室
            <br />
            <span className="text-[var(--gold)]">真人开局 · 即刻入座</span>
          </h1>
          <p className="mt-5 max-w-md text-[15px] leading-7 text-[var(--text-1)]">
            参照高级私人牌室质感打造的 2D 德州扑克平台。创建牌桌、分享房号或邀请链接，与好友随时开局。
          </p>
          <div className="mt-10 flex items-center gap-4">
            <div className="relative h-[132px] w-[200px]">
              <div className="absolute left-0 top-2 rotate-[-16deg]">
                <PlayingCard card="As" size="lg" />
              </div>
              <div className="absolute left-[63px] top-0 z-10">
                <PlayingCard card="Kh" size="lg" />
              </div>
              <div className="absolute left-[126px] top-2 z-20 rotate-[14deg]">
                <PlayingCard card="Qd" size="lg" />
              </div>
            </div>
            <div className="space-y-2.5 text-sm text-[var(--text-1)]">
              <div className="flex items-center gap-2">
                <span className="text-[var(--gold)]">◆</span> 服务端权威规则，杜绝外挂与卡死
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[var(--gold)]">◆</span> 2–10 人无限注德州，支持边池与摊牌回放
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[var(--gold)]">◆</span> 虚拟筹码娱乐，个人战绩与牌谱全程留痕
              </div>
            </div>
          </div>
        </div>
        <div className="relative text-xs leading-6 text-[var(--text-2)]">
          <p>本平台仅提供虚拟筹码娱乐体验，不支持任何形式的真钱充值、提现或兑换。</p>
          <p className="mt-1">
            <Link to="/legal/terms" className="hover:text-[var(--gold)]">用户协议</Link>
            <span className="mx-1.5">·</span>
            <Link to="/legal/privacy" className="hover:text-[var(--gold)]">隐私政策</Link>
            <span className="mx-1.5">·</span>
            <Link to="/legal/anti-addiction" className="hover:text-[var(--gold)]">防沉迷与理性娱乐</Link>
          </p>
        </div>
      </section>

      <section className="flex items-center justify-center p-5 sm:p-10">
        <div className="panel w-full max-w-[420px] p-6 sm:p-8">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <span className="logo-mark">♠</span>
            <span className="font-bold tracking-[0.18em] text-[var(--gold)]">POKER HALL</span>
          </div>
          <h2 className="text-2xl font-bold tracking-[0.06em]">进入牌室</h2>
          <p className="mt-1.5 text-sm text-[var(--text-1)]">
            游客可直接试玩；注册用户可使用验证码登录并保留昵称与头像。
          </p>

          <div className="mt-6 grid grid-cols-2 gap-1 rounded-xl border border-[var(--line)] bg-black/25 p-1">
            <button
              type="button"
              onClick={() => {
                setTab('guest');
                setError(null);
              }}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                tab === 'guest'
                  ? 'bg-[var(--gold-soft)] text-[var(--gold)]'
                  : 'text-[var(--text-1)] hover:text-[var(--text-0)]'
              }`}
            >
              游客试玩
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('otp');
                setError(null);
              }}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                tab === 'otp'
                  ? 'bg-[var(--gold-soft)] text-[var(--gold)]'
                  : 'text-[var(--text-1)] hover:text-[var(--text-0)]'
              }`}
            >
              验证码登录
            </button>
          </div>

          <label className="mt-4 flex cursor-pointer items-start gap-2 rounded-xl border border-[var(--line)] bg-black/20 px-3 py-2.5 text-xs leading-5 text-[var(--text-1)]">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#d4a853]"
              checked={agreed}
              onChange={(e) => {
                setAgreed(e.target.checked);
                if (e.target.checked) setError(null);
              }}
              data-testid="agree-terms"
            />
            <span>
              我已阅读并同意
              <Link to="/legal/terms" target="_blank" className="mx-0.5 text-[var(--gold)] underline underline-offset-2">
                《用户协议》
              </Link>
              与
              <Link to="/legal/privacy" target="_blank" className="mx-0.5 text-[var(--gold)] underline underline-offset-2">
                《隐私政策》
              </Link>
              ，理解本平台仅提供虚拟筹码娱乐，禁止未成年人使用。
            </span>
          </label>

          {tab === 'guest' ? (
            <form onSubmit={handleGuest} className="mt-4 space-y-4">
              <div>
                <label className="label" htmlFor="guest-name">
                  牌桌昵称
                </label>
                <input
                  id="guest-name"
                  className="input"
                  maxLength={20}
                  placeholder="例如：老王、RiverKing"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="text-xs text-[var(--text-2)]">
                每日首次进入赠送 2,000 虚拟筹码，当日输完不再补发，仅用于娱乐。
              </div>
              {error && <div className="field-error">{error}</div>}
              <button type="submit" className="btn btn-gold-fill btn-lg w-full" disabled={busy}>
                {busy ? '进入中…' : '以游客身份进入大厅'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerify} className="mt-4 space-y-4">
              <div>
                <label className="label" htmlFor="otp-identifier">
                  手机号或邮箱
                </label>
                <div className="flex gap-2">
                  <input
                    id="otp-identifier"
                    className="input flex-1"
                    placeholder="5-20 位手机号 或 邮箱"
                    value={identifier}
                    onChange={(e) => {
                      setIdentifier(e.target.value);
                      setOtpSent(false);
                      setDevCode(null);
                    }}
                  />
                  <button
                    type="button"
                    className="btn shrink-0"
                    onClick={handleRequestOtp}
                    disabled={sending}
                  >
                    {sending ? '发送中…' : otpSent ? '重新发送' : '获取验证码'}
                  </button>
                </div>
              </div>
              <div>
                <label className="label" htmlFor="otp-code">
                  6 位验证码
                </label>
                <input
                  id="otp-code"
                  className="input tracking-[0.35em]"
                  maxLength={6}
                  inputMode="numeric"
                  placeholder="••••••"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                />
                {devCode && (
                  <div className="mt-2 flex items-center justify-between rounded-lg border border-[var(--line)] bg-[var(--gold-soft)] px-3 py-2 text-xs text-[#f0d9a6]">
                    <span>开发模式验证码：{devCode}</span>
                    <button
                      type="button"
                      className="text-[var(--gold)] underline underline-offset-2"
                      onClick={() => setCode(devCode)}
                    >
                      填入
                    </button>
                  </div>
                )}
              </div>
              <div>
                <label className="label" htmlFor="otp-name">
                  昵称（首次注册可选）
                </label>
                <input
                  id="otp-name"
                  className="input"
                  maxLength={20}
                  placeholder="不填则自动生成"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
              {error && <div className="field-error">{error}</div>}
              <button type="submit" className="btn btn-gold-fill btn-lg w-full" disabled={busy}>
                {busy ? '登录中…' : '登录 / 注册'}
              </button>
              <p className="text-xs leading-5 text-[var(--text-2)]">
                验证码 5 分钟内有效，同账号 60 秒内仅可发送一次。管理员邮箱命中白名单后自动获得后台权限。
              </p>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
