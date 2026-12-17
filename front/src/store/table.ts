import { create } from 'zustand';
import { io, type Socket } from 'socket.io-client';
import type {
  BlackjackActionPayload,
  ChatMessage,
  ClientBlackjackState,
  ClientTableState,
  ClientToServerEvents,
  RoomBooking,
  RoomSummary,
  ServerToClientEvents,
} from '@poker/protocol';
import { getDeviceId } from '../lib/api';
import { pushToast } from './toast';

type PokerSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface JoinInfo {
  roomId: string;
  buyIn?: number;
  password?: string;
}

interface AckResult {
  ok: boolean;
  error?: string;
}

export interface BookingReminder {
  booking: RoomBooking;
  roomId: string;
  message: string;
}

interface TableStore {
  socket: PokerSocket | null;
  token: string | null;
  connected: boolean;
  rooms: RoomSummary[];
  table: ClientTableState | null;
  blackjack: ClientBlackjackState | null;
  chats: ChatMessage[];
  kickedNotice: string | null;
  joinInfo: JoinInfo | null;
  spectateInfo: string | null;
  bookingReminder: BookingReminder | null;
  tournamentVersion: number;
  connect: (token: string) => void;
  disconnect: () => void;
  joinRoom: (payload: JoinInfo) => Promise<AckResult>;
  spectateRoom: (roomId: string) => Promise<AckResult>;
  leaveRoom: () => void;
  startHand: (roomId: string) => Promise<AckResult>;
  sendAction: (
    action: { type: 'fold' | 'check' | 'call' | 'raise'; to?: number } | BlackjackActionPayload,
  ) => Promise<AckResult>;
  rebuy: () => Promise<AckResult>;
  sendChat: (text: string) => Promise<AckResult>;
  clearKicked: () => void;
  clearBookingReminder: () => void;
}

function emitAck<E extends keyof ClientToServerEvents>(
  socket: PokerSocket,
  event: E,
  ...args: unknown[]
): Promise<AckResult> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, error: '操作超时，请检查网络连接' });
    }, 6000);
    const cb = (res: AckResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(res ?? { ok: false, error: '服务器无响应' });
    };
    (socket as unknown as { emit: (ev: string, ...a: unknown[]) => void }).emit(event, ...args, cb);
  });
}

export const useTableStore = create<TableStore>((set, get) => ({
  socket: null,
  token: null,
  connected: false,
  rooms: [],
  table: null,
  blackjack: null,
  chats: [],
  kickedNotice: null,
  joinInfo: null,
  spectateInfo: null,
  bookingReminder: null,
  tournamentVersion: 0,

  connect: (token) => {
    const existing = get().socket;
    if (existing && get().token === token) return;
    if (existing) get().disconnect();

    const socket: PokerSocket = io('/', {
      auth: { token, deviceId: getDeviceId() },
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 4000,
    });

    socket.on('connect', () => {
      set({ connected: true });
      const { joinInfo, spectateInfo, table, blackjack } = get();
      const currentRoomId = table?.roomId ?? blackjack?.roomId ?? null;
      if (joinInfo && currentRoomId === joinInfo.roomId) {
        socket.emit(
          'table:join',
          { roomId: joinInfo.roomId, password: joinInfo.password },
          (res) => {
            if (!res?.ok) {
              const message = res?.error ?? '重新加入牌桌失败';
              pushToast(message, 'error', 5000);
              set({ table: null, blackjack: null, joinInfo: null, chats: [], kickedNotice: message });
            }
          },
        );
      } else if (spectateInfo) {
        socket.emit('table:spectate', { roomId: spectateInfo }, (res) => {
          if (!res?.ok) {
            const message = res?.error ?? '重新进入观战失败';
            pushToast(message, 'error', 5000);
            set({ table: null, blackjack: null, spectateInfo: null, chats: [], kickedNotice: message });
          }
        });
      }
    });
    socket.on('disconnect', () => set({ connected: false }));
    socket.on('connect_error', () => set({ connected: false }));

    socket.on('lobby:rooms', (payload) => set({ rooms: payload.rooms }));
    socket.on('table:state', (payload) => {
      if (payload.state.gameType === 'blackjack') set({ blackjack: payload.state });
      else set({ table: payload.state });
    });
    socket.on('table:kicked', (payload) => {
      pushToast(payload.reason, 'error', 5000);
      set({ table: null, blackjack: null, joinInfo: null, spectateInfo: null, chats: [], kickedNotice: payload.reason });
    });
    socket.on('table:error', (payload) => pushToast(payload.message, 'error'));
    socket.on('table:toast', (payload) => pushToast(payload.message, payload.kind));
    socket.on('chat:message', (payload) => {
      set((s) => ({ chats: [...s.chats, payload].slice(-120) }));
    });
    socket.on('booking:reminder', (payload) => {
      pushToast(payload.message, 'success', 8000);
      set({ bookingReminder: payload });
    });
    socket.on('tournament:update', () => {
      set((s) => ({ tournamentVersion: s.tournamentVersion + 1 }));
    });
    socket.on('tournament:finished', (payload) => {
      const detail =
        payload.rank === 1
          ? `夺冠！奖励 ${payload.prize} 筹码`
          : payload.prize > 0
            ? `第 ${payload.rank} 名，奖励 ${payload.prize} 筹码`
            : `第 ${payload.rank} 名`;
      pushToast(`赛事「${payload.name}」结束：你获得${detail}`, payload.rank === 1 ? 'success' : 'info', 8000);
      set((s) => ({ tournamentVersion: s.tournamentVersion + 1 }));
    });

    set({ socket, token, connected: socket.connected });
  },

  disconnect: () => {
    const { socket } = get();
    if (socket) {
      socket.removeAllListeners();
      socket.disconnect();
    }
    set({
      socket: null,
      token: null,
      connected: false,
      rooms: [],
      table: null,
      blackjack: null,
      chats: [],
      joinInfo: null,
      spectateInfo: null,
      kickedNotice: null,
      bookingReminder: null,
    });
  },

  joinRoom: async (payload) => {
    let socket = get().socket;
    if (!socket) return { ok: false, error: '尚未连接服务器' };
    if (!socket.connected) {
      const sock = socket;
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          sock.off('connect', onConnect);
          resolve();
        }, 4000);
        const onConnect = () => {
          window.clearTimeout(timer);
          resolve();
        };
        sock.once('connect', onConnect);
      });
      socket = get().socket;
    }
    if (!socket || !socket.connected) return { ok: false, error: '网络连接失败，请稍后重试' };

    const res = await emitAck(socket, 'table:join', {
      roomId: payload.roomId,
      buyIn: payload.buyIn,
      password: payload.password,
    });
    if (res.ok) {
      const prev = get().table ?? get().blackjack;
      const roomChanged = !prev || prev.roomId !== payload.roomId.toUpperCase();
      set({
        joinInfo: payload,
        spectateInfo: null,
        ...(roomChanged ? { chats: [] } : {}),
      });
    }
    return res;
  },

  spectateRoom: async (roomId) => {
    const normalized = roomId.toUpperCase();
    let socket = get().socket;
    if (!socket) return { ok: false, error: '尚未连接服务器' };
    if (!socket.connected) {
      const sock = socket;
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          sock.off('connect', onConnect);
          resolve();
        }, 4000);
        const onConnect = () => {
          window.clearTimeout(timer);
          resolve();
        };
        sock.once('connect', onConnect);
      });
      socket = get().socket;
    }
    if (!socket || !socket.connected) return { ok: false, error: '网络连接失败，请稍后重试' };
    const res = await emitAck(socket, 'table:spectate', { roomId: normalized });
    if (res.ok) {
      const prev = get().table ?? get().blackjack;
      const roomChanged = !prev || prev.roomId !== normalized;
      set({
        spectateInfo: normalized,
        joinInfo: null,
        ...(roomChanged ? { chats: [] } : {}),
      });
    }
    return res;
  },

  leaveRoom: () => {
    const { socket, joinInfo, spectateInfo } = get();
    if (socket && socket.connected) {
      socket.emit('table:leave', {});
    } else if (joinInfo) {
      pushToast('网络已断开，离开请求将在重连后由服务端结算', 'info');
    } else if (spectateInfo) {
      pushToast('网络已断开，已退出观战', 'info');
    }
    set({ table: null, blackjack: null, joinInfo: null, spectateInfo: null, chats: [] });
  },

  startHand: async (roomId) => {
    const socket = get().socket;
    if (!socket) return { ok: false, error: '尚未连接服务器' };
    return emitAck(socket, 'table:start', { roomId });
  },

  sendAction: async (action) => {
    const socket = get().socket;
    if (!socket) return { ok: false, error: '尚未连接服务器' };
    return emitAck(socket, 'table:action', { action });
  },

  rebuy: async () => {
    const socket = get().socket;
    if (!socket) return { ok: false, error: '尚未连接服务器' };
    return emitAck(socket, 'table:rebuy', {});
  },

  sendChat: async (text) => {
    const socket = get().socket;
    if (!socket) return { ok: false, error: '尚未连接服务器' };
    return emitAck(socket, 'table:chat', { text });
  },

  clearKicked: () => set({ kickedNotice: null }),
  clearBookingReminder: () => set({ bookingReminder: null }),
}));

export function connectSocket(token: string): void {
  useTableStore.getState().connect(token);
}

export function disconnectSocket(): void {
  useTableStore.getState().disconnect();
}
