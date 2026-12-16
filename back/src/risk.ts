import type { RiskCollusionRow } from '@poker/protocol';

export interface CollusionHandInput {
  roomId: string;
  playedAt: number;
  players: Array<{ userId: string; name?: string; delta: number }>;
}

export interface CollusionCriteria {
  days: number;
  minHands: number;
  minScore: number;
  weights: { overlap: number; opposite: number; transfer: number; direction: number };
  modelVersion: string;
}

interface PairAccumulator {
  userA: string;
  userB: string;
  sharedHands: number;
  rooms: Set<string>;
  oppositeHands: number;
  winALossB: number;
  winBLossA: number;
  offsetChips: number;
  sharedAbsChips: number;
  lastPlayedAt: number;
}

const WEIGHTS = { overlap: 30, opposite: 20, transfer: 25, direction: 15 };

/**
 * Heuristic collusion model based on hand-history pair interactions:
 * same-table overlap, opposite-direction outcomes, net chip transfer share and direction consistency.
 */
export function computeCollusionRisk(
  hands: CollusionHandInput[],
  options: { minHands: number; minScore: number; days: number },
): { rows: RiskCollusionRow[]; criteria: CollusionCriteria } {
  const userHands = new Map<string, number>();
  const pairMap = new Map<string, PairAccumulator>();
  const names = new Map<string, string>();

  const sortedHands = [...hands].sort((a, b) => a.playedAt - b.playedAt);
  for (const hand of sortedHands) {
    const seen = new Map<string, { name?: string; delta: number }>();
    for (const p of hand.players) {
      if (!p || typeof p.userId !== 'string' || !p.userId) continue;
      if (typeof p.delta !== 'number' || !Number.isFinite(p.delta)) continue;
      if (seen.has(p.userId)) continue;
      seen.set(p.userId, { name: p.name, delta: p.delta });
      if (p.name) names.set(p.userId, p.name);
    }
    const ids = [...seen.keys()].sort();
    for (const id of ids) userHands.set(id, (userHands.get(id) ?? 0) + 1);
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const a = seen.get(ids[i])!;
        const b = seen.get(ids[j])!;
        const key = `${ids[i]}|${ids[j]}`;
        let acc = pairMap.get(key);
        if (!acc) {
          acc = {
            userA: ids[i],
            userB: ids[j],
            sharedHands: 0,
            rooms: new Set<string>(),
            oppositeHands: 0,
            winALossB: 0,
            winBLossA: 0,
            offsetChips: 0,
            sharedAbsChips: 0,
            lastPlayedAt: 0,
          };
          pairMap.set(key, acc);
        }
        acc.sharedHands += 1;
        acc.rooms.add(hand.roomId);
        acc.sharedAbsChips += Math.abs(a.delta) + Math.abs(b.delta);
        acc.lastPlayedAt = Math.max(acc.lastPlayedAt, hand.playedAt);
        const aWin = a.delta > 0 && b.delta < 0;
        const bWin = b.delta > 0 && a.delta < 0;
        if (aWin || bWin) {
          acc.oppositeHands += 1;
          if (aWin) acc.winALossB += 1;
          else acc.winBLossA += 1;
          acc.offsetChips += Math.min(Math.abs(a.delta), Math.abs(b.delta));
        }
      }
    }
  }

  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  const rows: RiskCollusionRow[] = [];
  for (const acc of pairMap.values()) {
    if (acc.sharedHands < options.minHands) continue;
    const handsA = userHands.get(acc.userA) ?? 1;
    const handsB = userHands.get(acc.userB) ?? 1;
    const overlapRate = clamp01(acc.sharedHands / Math.max(1, Math.min(handsA, handsB)));
    const oppositeRate = clamp01(acc.oppositeHands / acc.sharedHands);
    const transferRate = acc.sharedAbsChips > 0 ? clamp01((2 * acc.offsetChips) / acc.sharedAbsChips) : 0;
    const directionConsistency =
      acc.oppositeHands > 0 ? clamp01(Math.abs(acc.winALossB - acc.winBLossA) / acc.oppositeHands) : 0;
    const sampleConfidence = clamp01(acc.sharedHands / Math.max(1, options.minHands));
    const factors = {
      overlap: Math.round(overlapRate * WEIGHTS.overlap * 10) / 10,
      opposite: Math.round(oppositeRate * WEIGHTS.opposite * 10) / 10,
      transfer: Math.round(transferRate * WEIGHTS.transfer * 10) / 10,
      direction: Math.round(directionConsistency * WEIGHTS.direction * 10) / 10,
    };
    const rawScore = (factors.overlap + factors.opposite + factors.transfer + factors.direction) * sampleConfidence;
    const score = Math.min(100, Math.round(rawScore));
    rows.push({
      userIdA: acc.userA,
      nameA: names.get(acc.userA) ?? acc.userA,
      userIdB: acc.userB,
      nameB: names.get(acc.userB) ?? acc.userB,
      sharedHands: acc.sharedHands,
      sharedRooms: acc.rooms.size,
      oppositeHands: acc.oppositeHands,
      offsetChips: acc.offsetChips,
      overlapRate: Math.round(overlapRate * 1000) / 1000,
      oppositeRate: Math.round(oppositeRate * 1000) / 1000,
      transferRate: Math.round(transferRate * 1000) / 1000,
      directionConsistency: Math.round(directionConsistency * 1000) / 1000,
      score,
      flagged: score >= options.minScore,
      factors,
      lastPlayedAt: acc.lastPlayedAt,
    });
  }
  rows.sort((a, b) => b.score - a.score || b.sharedHands - a.sharedHands || b.lastPlayedAt - a.lastPlayedAt);
  return {
    rows: rows.slice(0, 100),
    criteria: {
      days: options.days,
      minHands: options.minHands,
      minScore: options.minScore,
      weights: WEIGHTS,
      modelVersion: 'collusion-heuristic-v1',
    },
  };
}
