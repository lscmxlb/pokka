export interface ChipDenom {
  value: number;
  label: string;
  color: string;
  ring: string;
  ink: string;
}

export const CHIP_DENOMS: ChipDenom[] = [
  { value: 1000, label: '1K', color: '#c9a24b', ring: '#fff0bd', ink: '#2a1d04' },
  { value: 500, label: '500', color: '#8b5cf6', ring: '#ddd0ff', ink: '#ffffff' },
  { value: 100, label: '100', color: '#2b2f3a', ring: '#c7cfdf', ink: '#ffffff' },
  { value: 25, label: '25', color: '#2f9e6e', ring: '#b9f5d9', ink: '#04231a' },
  { value: 5, label: '5', color: '#d6544a', ring: '#ffd0c9', ink: '#ffffff' },
  { value: 1, label: '1', color: '#ddd9ce', ring: '#8f8a7a', ink: '#25231d' },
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
