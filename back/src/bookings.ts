import type { RoomBooking, BookingStatus } from '@poker/protocol';
import type { Pool } from './db';
import type { Hub } from './hub';
import type { RoomManager } from './roomManager';

export interface BookingRow {
  id: string;
  user_id: string;
  user_name?: string | null;
  title: string;
  small_blind: number;
  big_blind: number;
  starting_chips: number;
  max_players: number;
  turn_timeout_sec: number;
  allow_rebuy: boolean;
  is_private: boolean;
  start_at: Date | string;
  end_at: Date | string;
  status: BookingStatus;
  room_id: string | null;
  reminded_at: Date | string | null;
  created_at: Date | string;
}

export const BOOKING_SELECT = `id, user_id, title, small_blind, big_blind, starting_chips, max_players,
  turn_timeout_sec, allow_rebuy, is_private, start_at, end_at, status, room_id, reminded_at, created_at`;

export function mapBookingRow(row: BookingRow): RoomBooking {
  return {
    id: row.id,
    userId: row.user_id,
    ...(row.user_name ? { userName: row.user_name } : {}),
    title: row.title,
    smallBlind: row.small_blind,
    bigBlind: row.big_blind,
    startingChips: row.starting_chips,
    maxPlayers: row.max_players,
    turnTimeoutSec: row.turn_timeout_sec,
    allowRebuy: row.allow_rebuy,
    isPrivate: row.is_private,
    startAt: new Date(row.start_at).getTime(),
    endAt: new Date(row.end_at).getTime(),
    status: row.status,
    roomId: row.room_id,
    remindedAt: row.reminded_at ? new Date(row.reminded_at).getTime() : null,
    createdAt: new Date(row.created_at).getTime(),
  };
}

export class BookingService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private pool: Pool,
    private manager: RoomManager,
    private hub: Hub,
    private tickMs: number,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, Math.max(20, this.tickMs));
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.pool.query(
        "UPDATE room_bookings SET status = 'expired' WHERE status = 'scheduled' AND end_at <= NOW()",
      );
      const due = await this.pool.query<BookingRow>(
        `SELECT ${BOOKING_SELECT} FROM room_bookings
          WHERE status = 'scheduled' AND start_at <= NOW() AND end_at > NOW()
          ORDER BY start_at ASC LIMIT 20`,
      );
      for (const row of due.rows) {
        const userRes = await this.pool.query<{ id: string; display_name: string; banned: boolean }>(
          'SELECT id, display_name, banned FROM users WHERE id = $1',
          [row.user_id],
        );
        const user = userRes.rows[0];
        if (!user || user.banned) {
          await this.pool.query(
            "UPDATE room_bookings SET status = 'cancelled' WHERE id = $1 AND status = 'scheduled'",
            [row.id],
          );
          continue;
        }
        try {
          const room = await this.manager.createRoom(
            { id: user.id, displayName: user.display_name },
            {
              name: row.title,
              smallBlind: row.small_blind,
              bigBlind: row.big_blind,
              startingChips: row.starting_chips,
              maxPlayers: row.max_players,
              turnTimeoutSec: row.turn_timeout_sec,
              allowRebuy: row.allow_rebuy,
              isPrivate: row.is_private,
            },
          );
          const updated = await this.pool.query<BookingRow>(
            `UPDATE room_bookings SET status = 'started', room_id = $2, reminded_at = NOW()
              WHERE id = $1 AND status = 'scheduled'
              RETURNING ${BOOKING_SELECT}`,
            [row.id, room.id],
          );
          if (updated.rows[0]) {
            const booking = mapBookingRow(updated.rows[0]);
            this.hub.emitToUser(row.user_id, 'booking:reminder', {
              booking,
              roomId: room.id,
              message: `预约「${row.title}」已到时间，牌桌 ${room.id} 已创建`,
            });
          } else {
            const runtime = this.manager.getRuntime(room.id);
            if (runtime) await this.manager.closeRoom(runtime, '预约已取消');
          }
        } catch (err) {
          console.error(`[booking ${row.id}] failed to create room`, err);
        }
      }
    } catch (err) {
      console.error('[booking] tick failed', err);
    } finally {
      this.ticking = false;
    }
  }
}
