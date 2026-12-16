import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Role } from '@poker/protocol';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return true;
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateOtp(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomId(): string {
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += ROOM_ALPHABET[crypto.randomInt(0, ROOM_ALPHABET.length)];
  }
  return out;
}

export interface TokenPayload {
  sub: string;
  role: Role;
  name: string;
}

export function signToken(payload: TokenPayload, secret: string, expiresIn: string): string {
  return jwt.sign(payload, secret, { expiresIn: expiresIn as jwt.SignOptions['expiresIn'] });
}

export function verifyToken(token: string, secret: string): TokenPayload | null {
  try {
    const decoded = jwt.verify(token, secret) as jwt.JwtPayload;
    if (!decoded || typeof decoded.sub !== 'string') return null;
    return {
      sub: decoded.sub,
      role: decoded.role === 'admin' ? 'admin' : 'player',
      name: typeof decoded.name === 'string' ? decoded.name : '',
    };
  } catch {
    return null;
  }
}

/** Cryptographically secure RNG suitable for shuffling. */
export function secureRng(): () => number {
  return () => crypto.randomBytes(4).readUInt32BE(0) / 4294967296;
}
