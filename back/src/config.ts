import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export interface Config {
  port: number;
  host: string;
  databaseUrl: string;
  redisUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  allowOtpDev: boolean;
  adminIdentifiers: string[];
  startingChips: number;
  otpTtlSec: number;
  otpRateLimitSec: number;
  autoNextHandMs: number;
  afkTimeoutLimit: number;
  chatMinIntervalMs: number;
  onlineTickMs: number;
  maxDevicesPerUser: number;
  bookingTickMs: number;
  tournamentTickMs: number;
  tournamentFinishDelayMs: number;
  otpDeliveryUrl: string | null;
  otpDeliveryToken: string | null;
  otpDeliveryTimeoutMs: number;
  autoBotsEnabled: boolean;
  botActionDelayMs: number;
}

function parseBool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined) return fallback;
  return v === 'true' || v === '1';
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const config: Config = {
    port: Number(process.env.PORT ?? 4000),
    host: process.env.HOST ?? '127.0.0.1',
    databaseUrl:
      process.env.DATABASE_URL ?? 'postgres://poker:poker_dev_pass@127.0.0.1:55432/poker_platform',
    redisUrl: process.env.REDIS_URL ?? 'redis://127.0.0.1:56379',
    jwtSecret: process.env.JWT_SECRET ?? 'dev-secret-change-me-in-production',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
    allowOtpDev: parseBool(process.env.ALLOW_OTP_DEV, nodeEnv !== 'production'),
    adminIdentifiers: (process.env.ADMIN_IDENTIFIERS ?? 'admin@poker.local')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    startingChips: Number(process.env.STARTING_CHIPS ?? 10000),
    otpTtlSec: Number(process.env.OTP_TTL_SEC ?? 300),
    otpRateLimitSec: Number(process.env.OTP_RATE_LIMIT_SEC ?? 60),
    autoNextHandMs: Number(process.env.AUTO_NEXT_HAND_MS ?? 5000),
    afkTimeoutLimit: Number(process.env.AFK_TIMEOUT_LIMIT ?? 3),
    chatMinIntervalMs: Number(process.env.CHAT_MIN_INTERVAL_MS ?? 800),
    onlineTickMs: Number(process.env.ONLINE_TICK_MS ?? 15000),
    maxDevicesPerUser: Number(process.env.MAX_DEVICES_PER_USER ?? 5),
    bookingTickMs: Number(process.env.BOOKING_TICK_MS ?? 5000),
    tournamentTickMs: Number(process.env.TOURNAMENT_TICK_MS ?? 1000),
    tournamentFinishDelayMs: Number(process.env.TOURNAMENT_FINISH_DELAY_MS ?? 8000),
    otpDeliveryUrl: process.env.OTP_DELIVERY_URL?.trim() || null,
    otpDeliveryToken: process.env.OTP_DELIVERY_TOKEN?.trim() || null,
    otpDeliveryTimeoutMs: Number(process.env.OTP_DELIVERY_TIMEOUT_MS ?? 5000),
    autoBotsEnabled: parseBool(process.env.AUTO_BOTS_ENABLED, true),
    botActionDelayMs: Number(process.env.BOT_ACTION_DELAY_MS ?? 900),
  };
  return { ...config, ...overrides };
}
