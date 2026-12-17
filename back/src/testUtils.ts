import { io as ioClient, type Socket } from 'socket.io-client';
import type {
  BlackjackActionPayload,
  ClientBlackjackState,
  ClientTableState,
  ChatMessage,
  RoomBooking,
  RoomSummary,
} from '@poker/protocol';

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitUntil<T>(
  fn: () => T | null | undefined | false,
  timeout = 6000,
  label = 'condition',
): Promise<T> {
  const start = Date.now();
  let lastErr: unknown = null;
  while (Date.now() - start < timeout) {
    try {
      const v = fn();
      if (v) return v;
    } catch (err) {
      lastErr = err;
    }
    await sleep(20);
  }
  throw new Error(`Timeout waiting for ${label}${lastErr ? `: ${String(lastErr)}` : ''}`);
}

export interface AckResult {
  ok: boolean;
  error?: string;
}

export class TestClient {
  socket: Socket;
  latestState: ClientTableState | null = null;
  latestBlackjack: ClientBlackjackState | null = null;
  kicked: string[] = [];
  errors: string[] = [];
  toasts: Array<{ message: string; kind: string }> = [];
  chats: ChatMessage[] = [];
  lobbyRooms: RoomSummary[] = [];
  bookingReminders: Array<{ booking: RoomBooking; roomId: string; message: string }> = [];
  disconnectCount = 0;

  constructor(
    public baseUrl: string,
    public token: string,
    opts: { deviceId?: string } = {},
  ) {
    this.socket = ioClient(baseUrl, {
      auth: { token, ...(opts.deviceId ? { deviceId: opts.deviceId } : {}) },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    this.socket.on('table:state', (payload: { state: ClientTableState | ClientBlackjackState }) => {
      if (payload.state.gameType === 'blackjack') {
        this.latestBlackjack = payload.state;
      } else {
        this.latestState = payload.state;
      }
    });
    this.socket.on('table:kicked', (payload: { reason: string }) => {
      this.kicked.push(payload.reason);
    });
    this.socket.on('table:error', (payload: { message: string }) => {
      this.errors.push(payload.message);
    });
    this.socket.on('table:toast', (payload: { message: string; kind: string }) => {
      this.toasts.push(payload);
    });
    this.socket.on('chat:message', (payload: ChatMessage) => {
      this.chats.push(payload);
    });
    this.socket.on('lobby:rooms', (payload: { rooms: RoomSummary[] }) => {
      this.lobbyRooms = payload.rooms;
    });
    this.socket.on('booking:reminder', (payload: { booking: RoomBooking; roomId: string; message: string }) => {
      this.bookingReminders.push(payload);
    });
    this.socket.on('disconnect', () => {
      this.disconnectCount++;
    });
  }

  async connect(): Promise<void> {
    if (this.socket.connected) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('socket connect timeout')), 5000);
      this.socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      this.socket.once('connect_error', (err: Error) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  emitWithAck(event: string, payload: unknown, timeoutMs = 5000): Promise<AckResult> {
    return new Promise((resolve) => {
      const cb = (err: Error | null, res: AckResult) => {
        if (err) resolve({ ok: false, error: 'ack timeout' });
        else resolve(res ?? { ok: false, error: 'no response' });
      };
      if (payload === undefined) {
        this.socket.timeout(timeoutMs).emit(event, cb as never);
      } else {
        this.socket.timeout(timeoutMs).emit(event, payload as never, cb as never);
      }
    });
  }

  join(roomId: string, opts: { password?: string; buyIn?: number } = {}): Promise<AckResult> {
    return this.emitWithAck('table:join', { roomId, ...opts });
  }

  spectate(roomId: string): Promise<AckResult> {
    return this.emitWithAck('table:spectate', { roomId });
  }

  start(roomId: string): Promise<AckResult> {
    return this.emitWithAck('table:start', { roomId });
  }

  leave(): Promise<AckResult> {
    return this.emitWithAck('table:leave', {});
  }

  action(
    action: { type: 'fold' | 'check' | 'call' | 'raise'; to?: number } | BlackjackActionPayload,
  ): Promise<AckResult> {
    return this.emitWithAck('table:action', { action });
  }

  rebuy(): Promise<AckResult> {
    return this.emitWithAck('table:rebuy', {});
  }

  chat(text: string): Promise<AckResult> {
    return this.emitWithAck('table:chat', { text });
  }

  waitState(pred: (s: ClientTableState) => boolean, timeout = 6000, label = 'table state'): Promise<ClientTableState> {
    return waitUntil(
      () => (this.latestState && pred(this.latestState) ? this.latestState : null),
      timeout,
      label,
    );
  }

  waitBlackjackState(
    pred: (s: ClientBlackjackState) => boolean,
    timeout = 8000,
    label = 'blackjack state',
  ): Promise<ClientBlackjackState> {
    return waitUntil(
      () => (this.latestBlackjack && pred(this.latestBlackjack) ? this.latestBlackjack : null),
      timeout,
      label,
    );
  }

  async waitKicked(timeout = 6000, minCount = 1): Promise<string> {
    return waitUntil(
      () => (this.kicked.length >= minCount ? this.kicked[minCount - 1] : null),
      timeout,
      'table:kicked',
    );
  }

  close(): void {
    this.socket.removeAllListeners();
    this.socket.disconnect();
  }
}

export interface ApiResponse<T = unknown> {
  status: number;
  body: T;
}

export async function api<T = unknown>(
  baseUrl: string,
  method: string,
  path: string,
  token?: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<ApiResponse<T>> {
  const mergedHeaders: Record<string, string> = { ...headers };
  if (token) mergedHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) mergedHeaders['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: mergedHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed as T };
}

export interface RegisteredUser {
  token: string;
  user: { id: string; displayName: string; role: string; balance: number };
}

export async function guestLogin(baseUrl: string, displayName: string): Promise<RegisteredUser> {
  const res = await api<{ token: string; user: RegisteredUser['user'] }>(baseUrl, 'POST', '/api/auth/guest', undefined, {
    displayName,
    acceptedTerms: true,
  });
  if (res.status !== 200) throw new Error(`guest login failed: ${JSON.stringify(res)}`);
  return res.body;
}

export function makeRoomBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    smallBlind: 10,
    startingChips: 2000,
    maxPlayers: 4,
    turnTimeoutSec: 30,
    allowRebuy: true,
    ...overrides,
  };
}
