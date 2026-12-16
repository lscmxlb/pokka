import type { Server, Socket } from 'socket.io';
import type {
  ClientToServerEvents,
  InterServerEvents,
  ServerToClientEvents,
  SocketData,
} from '@poker/protocol';

export type AppServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
export type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

export class Hub {
  private byUser = new Map<string, Set<AppSocket>>();

  constructor(private io: AppServer) {}

  add(socket: AppSocket): void {
    const userId = socket.data.user?.id;
    if (!userId) return;
    let set = this.byUser.get(userId);
    if (!set) {
      set = new Set();
      this.byUser.set(userId, set);
    }
    set.add(socket);
  }

  remove(socket: AppSocket): void {
    const userId = socket.data.user?.id;
    if (!userId) return;
    const set = this.byUser.get(userId);
    if (!set) return;
    set.delete(socket);
    if (set.size === 0) this.byUser.delete(userId);
  }

  socketsOf(userId: string): AppSocket[] {
    return [...(this.byUser.get(userId) ?? [])];
  }

  onlineCount(): number {
    return this.io.of('/').sockets.size;
  }

  emitToUser(userId: string, event: keyof ServerToClientEvents, payload: unknown): void {
    for (const s of this.socketsOf(userId)) {
      (s.emit as (ev: string, data: unknown) => void)(event, payload);
    }
  }

  disconnectUser(userId: string): void {
    for (const s of this.socketsOf(userId)) {
      s.disconnect(true);
    }
  }
}
