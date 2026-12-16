import { create } from 'zustand';
import type { ItemDefinition } from '@poker/protocol';
import { api } from '../lib/api';

interface CatalogState {
  items: ItemDefinition[];
  loaded: boolean;
  loading: boolean;
  load: (force?: boolean) => Promise<ItemDefinition[]>;
  setItems: (items: ItemDefinition[]) => void;
}

export const useCatalogStore = create<CatalogState>((set, get) => ({
  items: [],
  loaded: false,
  loading: false,
  setItems: (items) => set({ items, loaded: true }),
  load: async (force = false) => {
    if (get().loading) return get().items;
    if (get().loaded && !force) return get().items;
    set({ loading: true });
    try {
      const res = await api<{ items: ItemDefinition[] }>('/items');
      set({ items: res.items, loaded: true });
      return res.items;
    } catch {
      return get().items;
    } finally {
      set({ loading: false });
    }
  },
}));

export function findItem(items: ItemDefinition[], id: string | null | undefined): ItemDefinition | null {
  if (!id) return null;
  return items.find((it) => it.id === id) ?? null;
}

export function itemColor(item: ItemDefinition | null, key = 'color', fallback = '#d4a853'): string {
  const v = item?.payload?.[key];
  return typeof v === 'string' && v ? v : fallback;
}

export const ITEM_TYPE_LABEL: Record<string, string> = {
  frame: '头像边框',
  title: '称号',
  theme: '牌桌主题',
};
