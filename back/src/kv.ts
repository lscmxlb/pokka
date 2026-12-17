import Redis from 'ioredis';

export interface KvStore {
  setNx(key: string, value: string, ttlSec: number): Promise<boolean>;
  del(key: string): Promise<void>;
}

class MemoryKv implements KvStore {
  private store = new Map<string, { value: string; expiresAt: number }>();

  async setNx(key: string, value: string, ttlSec: number): Promise<boolean> {
    const now = Date.now();
    const existing = this.store.get(key);
    if (existing && existing.expiresAt > now) return false;
    this.store.set(key, { value, expiresAt: now + ttlSec * 1000 });
    return true;
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }
}

class RedisKv implements KvStore {
  private client: Redis;
  private memory = new MemoryKv();
  private ready = false;

  constructor(url: string) {
    this.client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: (times) => (times > 3 ? null : 500),
    });
    this.client.on('ready', () => {
      this.ready = true;
    });
    this.client.on('error', () => {
      this.ready = false;
    });
    this.client.on('close', () => {
      this.ready = false;
    });
  }

  async connect(): Promise<void> {
    try {
      await this.client.connect();
      this.ready = true;
    } catch {
      this.ready = false;
    }
  }

  async setNx(key: string, value: string, ttlSec: number): Promise<boolean> {
    if (!this.ready) return this.memory.setNx(key, value, ttlSec);
    try {
      const res = await this.client.set(key, value, 'EX', ttlSec, 'NX');
      return res === 'OK';
    } catch {
      return this.memory.setNx(key, value, ttlSec);
    }
  }

  async del(key: string): Promise<void> {
    this.memory.del(key);
    if (!this.ready) return;
    try {
      await this.client.del(key);
    } catch {
      // ignore cache delete failures
    }
  }

  async close(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}

export function createKv(redisUrl: string): KvStore & { connect(): Promise<void>; close(): Promise<void> } {
  return new RedisKv(redisUrl);
}
