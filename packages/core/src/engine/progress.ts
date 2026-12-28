// Where a go-live project stands. No Node modules here: the window uses it too.
import type { Checklist } from '../pack/schema.ts';

export type ItemStatus = 'todo' | 'doing' | 'done' | 'na';
export interface ItemState { status: ItemStatus; note?: string; owner?: string; due?: string; doneAt?: number; /** result of the automatic check */ auto?: { ok: boolean; detail: string; at: number }; /** training passed by */ trained?: { learner: string; at: number; passed: number; total: number }[] }
export interface Project { id: string; name: string; customer: string; packId: string; checklistId: string; createdAt: number; goLive?: string; items: Record<string, ItemState>; note?: string }

export const progress = (c: Checklist, p: Project) => {
  const ids = c.groups.flatMap((g) => g.items.map((i) => i.id)), st = ids.map((i) => p.items[i]?.status ?? 'todo'), total = st.filter((s) => s !== 'na').length;
  const done = st.filter((s) => s === 'done').length;
  return { total, done, percent: total ? Math.round((done / total) * 100) : 100, overdue: ids.filter((i) => { const x = p.items[i]; return x?.due && x.status !== 'done' && x.status !== 'na' && x.due < new Date().toISOString().slice(0, 10); }) };
};
