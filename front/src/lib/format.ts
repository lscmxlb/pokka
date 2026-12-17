export const SUIT_SYMBOL: Record<string, string> = {
  s: '♠',
  h: '♥',
  d: '♦',
  c: '♣',
};

export function cardRank(card: string): string {
  return card[0] === 'T' ? '10' : card[0];
}

export function cardSuit(card: string): string {
  return SUIT_SYMBOL[card[1]] ?? '?';
}

export function isRedCard(card: string): boolean {
  return card[1] === 'h' || card[1] === 'd';
}

export function formatChips(n: number): string {
  return Number(n || 0).toLocaleString('zh-CN');
}

export function formatSigned(n: number): string {
  const v = Number(n || 0);
  return (v > 0 ? '+' : '') + formatChips(v);
}

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes(),
  )}:${pad(d.getSeconds())}`;
}

export const PHASE_LABEL: Record<string, string> = {
  waiting: '等待中',
  preflop: '翻前',
  flop: '翻牌',
  turn: '转牌',
  river: '河牌',
  showdown: '摊牌',
  betting: '下注中',
  dealing: '发牌中',
  player_turns: '玩家行动',
  dealer_turn: '荷官行动',
  settled: '本局结算',
};

export const BLACKJACK_OUTCOME_LABEL: Record<string, string> = {
  blackjack: '黑杰克',
  win: '获胜',
  push: '和局',
  lose: '落败',
  bust: '爆牌',
};

export const BLACKJACK_PHASE_LABEL: Record<string, string> = {
  waiting: '等待开局',
  betting: '下注阶段',
  dealing: '荷官发牌',
  player_turns: '玩家行动',
  dealer_turn: '荷官补牌',
  settled: '本局结算',
};

export const REASON_LABEL: Record<string, string> = {
  daily_grant: '每日赠送',
  buy_in: '买入筹码',
  rebuy: '补码',
  cash_out: '离桌结算',
  refund: '退款',
  admin_adjust: '管理调整',
  tournament_buyin: '赛事报名',
  tournament_refund: '赛事退款',
  tournament_prize: '赛事奖励',
};

export function reasonLabel(reason: string): string {
  return REASON_LABEL[reason] ?? reason;
}

export const POINTS_REASON_LABEL: Record<string, string> = {
  hand_result: '牌局结算',
  online_duration: '在线时长',
  item_purchase: '购买道具',
  admin_adjust: '管理员调整',
  recharge: '管理员充值',
};

export function pointsReasonLabel(reason: string): string {
  return POINTS_REASON_LABEL[reason] ?? reason;
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h > 0) return `${h} 小时 ${m} 分钟`;
  if (m > 0) return `${m} 分钟`;
  return `${total} 秒`;
}

export const AVATARS = ['spade', 'heart', 'club', 'diamond', 'crown', 'star', 'ace'] as const;

export const AVATAR_ICON: Record<string, string> = {
  spade: '♠',
  heart: '♥',
  club: '♣',
  diamond: '♦',
  crown: '♛',
  star: '★',
  ace: 'A',
};

export const STREET_LABEL: Record<string, string> = {
  preflop: '翻前',
  flop: '翻牌',
  turn: '转牌',
  river: '河牌',
  showdown: '摊牌',
  waiting: '等待',
};

export function phaseBadge(phase: string): { label: string; cls: string } {
  if (phase === 'waiting') return { label: '等待开局', cls: 'badge badge-green' };
  if (phase === 'showdown' || phase === 'settled') return { label: '结算', cls: 'badge badge-purple' };
  return { label: `进行中 · ${PHASE_LABEL[phase] ?? phase}`, cls: 'badge badge-gold' };
}
