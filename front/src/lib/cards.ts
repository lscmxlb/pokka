import { cardRank } from './format';

export interface PipPosition {
  x: number;
  y: number;
  invert?: boolean;
}

export type FaceRank = 'J' | 'Q' | 'K';

export const FACE_RANK_NAME: Record<FaceRank, string> = {
  J: 'JACK',
  Q: 'QUEEN',
  K: 'KING',
};

const PIPS: Record<string, PipPosition[]> = {
  '2': [
    { x: 50, y: 20 },
    { x: 50, y: 80, invert: true },
  ],
  '3': [
    { x: 50, y: 20 },
    { x: 50, y: 50 },
    { x: 50, y: 80, invert: true },
  ],
  '4': [
    { x: 28, y: 20 },
    { x: 72, y: 20 },
    { x: 28, y: 80, invert: true },
    { x: 72, y: 80, invert: true },
  ],
  '5': [
    { x: 28, y: 20 },
    { x: 72, y: 20 },
    { x: 50, y: 50 },
    { x: 28, y: 80, invert: true },
    { x: 72, y: 80, invert: true },
  ],
  '6': [
    { x: 28, y: 18 },
    { x: 72, y: 18 },
    { x: 28, y: 50 },
    { x: 72, y: 50 },
    { x: 28, y: 82, invert: true },
    { x: 72, y: 82, invert: true },
  ],
  '7': [
    { x: 28, y: 18 },
    { x: 72, y: 18 },
    { x: 50, y: 34 },
    { x: 28, y: 50 },
    { x: 72, y: 50 },
    { x: 28, y: 82, invert: true },
    { x: 72, y: 82, invert: true },
  ],
  '8': [
    { x: 28, y: 18 },
    { x: 72, y: 18 },
    { x: 50, y: 34 },
    { x: 28, y: 50 },
    { x: 72, y: 50 },
    { x: 50, y: 66, invert: true },
    { x: 28, y: 82, invert: true },
    { x: 72, y: 82, invert: true },
  ],
  '9': [
    { x: 28, y: 15 },
    { x: 72, y: 15 },
    { x: 28, y: 38 },
    { x: 72, y: 38 },
    { x: 50, y: 50 },
    { x: 28, y: 62, invert: true },
    { x: 72, y: 62, invert: true },
    { x: 28, y: 85, invert: true },
    { x: 72, y: 85, invert: true },
  ],
  '10': [
    { x: 28, y: 15 },
    { x: 72, y: 15 },
    { x: 50, y: 30 },
    { x: 28, y: 38 },
    { x: 72, y: 38 },
    { x: 28, y: 62, invert: true },
    { x: 72, y: 62, invert: true },
    { x: 50, y: 70, invert: true },
    { x: 28, y: 85, invert: true },
    { x: 72, y: 85, invert: true },
  ],
};

export function isFaceRank(rank: string): rank is FaceRank {
  return rank === 'J' || rank === 'Q' || rank === 'K';
}

/** Returns the standard pip layout for a card rank; empty for A and J/Q/K which use special faces. */
export function pipLayout(rank: string): PipPosition[] {
  return PIPS[rank] ?? [];
}

export function cardPips(card: string): PipPosition[] {
  return pipLayout(cardRank(card));
}
