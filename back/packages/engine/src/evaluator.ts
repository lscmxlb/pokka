import type { Card } from './types';

const RANK_CHARS = '23456789TJQKA';

export interface EvaluatedHand {
  category: number; // 0 high card .. 8 straight flush
  tiebreak: number[];
  label: string;
}

export function cardRank(card: Card): number {
  return RANK_CHARS.indexOf(card[0]) + 2;
}

export function cardSuit(card: Card): string {
  return card[1];
}

export function rankChar(rank: number): string {
  return RANK_CHARS[rank - 2] ?? '?';
}

const CATEGORY_LABELS = [
  '高牌',
  '一对',
  '两对',
  '三条',
  '顺子',
  '同花',
  '葫芦',
  '四条',
  '同花顺',
];

function evaluate5(cards: Card[]): EvaluatedHand {
  const ranks = cards.map(cardRank).sort((a, b) => b - a);
  const suits = cards.map(cardSuit);
  const isFlush = suits.every((s) => s === suits[0]);

  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return b[0] - a[0];
  });

  const uniqueDesc = [...new Set(ranks)].sort((a, b) => b - a);
  let straightHigh = 0;
  if (uniqueDesc.length === 5) {
    if (uniqueDesc[0] - uniqueDesc[4] === 4) {
      straightHigh = uniqueDesc[0];
    } else if (uniqueDesc[0] === 14 && uniqueDesc[1] === 5 && uniqueDesc[4] === 2) {
      straightHigh = 5; // wheel A-2-3-4-5
    }
  }

  if (isFlush && straightHigh) {
    return {
      category: 8,
      tiebreak: [straightHigh],
      label: straightHigh === 14 ? '皇家同花顺' : `同花顺 ${rankChar(straightHigh)} 高`,
    };
  }
  if (groups[0][1] === 4) {
    const quad = groups[0][0];
    const kicker = groups[1][0];
    return { category: 7, tiebreak: [quad, kicker], label: `四条 ${rankChar(quad)}` };
  }
  if (groups[0][1] === 3 && groups[1][1] === 2) {
    return {
      category: 6,
      tiebreak: [groups[0][0], groups[1][0]],
      label: `葫芦 ${rankChar(groups[0][0])} 带 ${rankChar(groups[1][0])}`,
    };
  }
  if (isFlush) {
    return {
      category: 5,
      tiebreak: ranks,
      label: `同花 ${rankChar(ranks[0])} 高`,
    };
  }
  if (straightHigh) {
    return { category: 4, tiebreak: [straightHigh], label: `顺子 ${rankChar(straightHigh)} 高` };
  }
  if (groups[0][1] === 3) {
    const trip = groups[0][0];
    const kickers = groups
      .slice(1)
      .map((g) => g[0])
      .sort((a, b) => b - a);
    return { category: 3, tiebreak: [trip, ...kickers], label: `三条 ${rankChar(trip)}` };
  }
  if (groups[0][1] === 2 && groups[1][1] === 2) {
    const pairs = [groups[0][0], groups[1][0]].sort((a, b) => b - a);
    const kicker = groups[2][0];
    return {
      category: 2,
      tiebreak: [pairs[0], pairs[1], kicker],
      label: `两对 ${rankChar(pairs[0])}/${rankChar(pairs[1])}`,
    };
  }
  if (groups[0][1] === 2) {
    const pair = groups[0][0];
    const kickers = groups
      .slice(1)
      .map((g) => g[0])
      .sort((a, b) => b - a);
    return { category: 1, tiebreak: [pair, ...kickers], label: `一对 ${rankChar(pair)}` };
  }
  return { category: 0, tiebreak: ranks, label: `高牌 ${rankChar(ranks[0])}` };
}

export function compareEvaluated(a: EvaluatedHand, b: EvaluatedHand): number {
  if (a.category !== b.category) return a.category - b.category;
  const len = Math.max(a.tiebreak.length, b.tiebreak.length);
  for (let i = 0; i < len; i++) {
    const av = a.tiebreak[i] ?? 0;
    const bv = b.tiebreak[i] ?? 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

export function evaluateBestHand(cards: Card[]): EvaluatedHand {
  if (cards.length < 5) {
    return { category: -1, tiebreak: [], label: '未成牌' };
  }
  if (cards.length === 5) return evaluate5(cards);
  let best: EvaluatedHand | null = null;
  // choose 5 of n (n <= 7 in Hold'em)
  const n = cards.length;
  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const hand = evaluate5([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || compareEvaluated(hand, best) > 0) best = hand;
          }
        }
      }
    }
  }
  return best!;
}

export function categoryLabel(category: number): string {
  return CATEGORY_LABELS[category] ?? '未知';
}
