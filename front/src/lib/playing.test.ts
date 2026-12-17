import { describe, expect, it } from 'vitest';
import { cardPips, FACE_RANK_NAME, isFaceRank, pipLayout } from './cards';
import { breakdownChips, chipColorForAmount, CHIP_DENOMS } from './chips';

describe('playing card pip layouts', () => {
  it('uses distinct pip counts for number cards 2 through 10', () => {
    const expected: Record<string, number> = {
      '2': 2,
      '3': 3,
      '4': 4,
      '5': 5,
      '6': 6,
      '7': 7,
      '8': 8,
      '9': 9,
      '10': 10,
    };
    for (const [rank, count] of Object.entries(expected)) {
      expect(pipLayout(rank)).toHaveLength(count);
    }
    const signatures = new Set(
      Object.keys(expected).map((rank) =>
        pipLayout(rank)
          .map((p) => `${p.x},${p.y}`)
          .join('|'),
      ),
    );
    expect(signatures.size).toBe(9);
  });

  it('treats A and J/Q/K as special faces instead of generic pips', () => {
    expect(pipLayout('A')).toHaveLength(0);
    for (const rank of ['J', 'Q', 'K'] as const) {
      expect(isFaceRank(rank)).toBe(true);
      expect(pipLayout(rank)).toHaveLength(0);
      expect(FACE_RANK_NAME[rank].length).toBeGreaterThan(3);
    }
  });

  it('resolves pips from a card code including ten as T', () => {
    expect(cardPips('Ts')).toHaveLength(10);
    expect(cardPips('Ah')).toHaveLength(0);
    expect(cardPips('Qd')).toHaveLength(0);
  });
});

describe('chip denomination stacks', () => {
  it('breaks amounts into descending denomination columns', () => {
    const groups = breakdownChips(286);
    expect(groups.map((g) => [g.value, g.count])).toEqual([
      [100, 2],
      [25, 3],
      [5, 2],
      [1, 1],
    ]);
  });

  it('labels large chips and caps columns for display', () => {
    const thousand = CHIP_DENOMS.find((d) => d.value === 1000);
    expect(thousand?.label).toBe('1K');
    const groups = breakdownChips(531, 2);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.value)).toEqual([500, 25]);
    expect(chipColorForAmount(1000)).toBe(thousand?.color);
  });
});
