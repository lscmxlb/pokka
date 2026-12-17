export interface ChipDenom {
  value: number;
  label: string;
  color: string;
  ring: string;
  ink: string;
}

export const CHIP_DENOMS: ChipDenom[] = [
  { value: 1000, label: '1K', color: '#a9843f', ring: '#f3e3b8', ink: '#2a1d08' },
  { value: 500, label: '500', color: '#2a557d', ring: '#cfe1f2', ink: '#0f2135' },
  { value: 100, label: '100', color: '#1f2228', ring: '#d6d9e0', ink: '#1b1d22' },
  { value: 25, label: '25', color: '#226346', ring: '#c9eeda', ink: '#08261a' },
  { value: 5, label: '5', color: '#9f2f2c', ring: '#f3cfc9', ink: '#2c0d0b' },
  { value: 1, label: '1', color: '#d8d2c1', ring: '#8d846e', ink: '#25231d' },
];

export interface ChipGroup extends ChipDenom {
  count: number;
}

/** Greedy chip breakdown by denomination, keeping the largest `maxColumns` groups. */
export function breakdownChips(amount: number, maxColumns = 4): ChipGroup[] {
  let rest = Math.max(0, Math.floor(amount || 0));
  const groups: ChipGroup[] = [];
  for (const denom of CHIP_DENOMS) {
    if (rest < denom.value) continue;
    const count = Math.floor(rest / denom.value);
    rest -= count * denom.value;
    groups.push({ ...denom, count });
    if (groups.length >= maxColumns) break;
  }
  return groups;
}

export function chipColorForAmount(amount: number): string {
  const top = breakdownChips(amount, 1)[0];
  return top ? top.color : CHIP_DENOMS[CHIP_DENOMS.length - 1].color;
}
