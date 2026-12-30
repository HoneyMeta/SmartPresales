// What the pages about customers share.
import { reactive, watchEffect } from 'vue';
import type { CrmDetail, Draft } from '../../shared/crm.ts';
import { app } from './state.ts';

/** Which customer is open, and which side of the file. Stays while people look something up on another page. */
export const book = reactive({ customer: '', tab: 'about' as 'about' | 'files' | 'questions' | 'visits' | 'stage' });

/** Names of products, also of those the program does not show while a customer's site is open. */
const products = reactive(new Map<string, string>());
watchEffect(() => { for (const p of app.packs ?? []) if (!p.error) products.set(p.id, p.name); });
export const packName = (id: string) => products.get(id) ?? id;
export const packChoices = () => [...products].map(([id, name]) => ({ id, name }));

/** The visit somebody is about to put into a customer's file. */
export const keeping = reactive({ draft: null as Draft | null });
const KEPT = 'kept-visits';
/** Where the records of this computer went, so that nobody has to remember it. */
export const kept = reactive<Record<string, string>>((() => { try { return JSON.parse(localStorage.getItem(KEPT) ?? '{}') as Record<string, string>; } catch { return {}; } })());
export function noteKept(ref: string, customer: string) {
  kept[ref] = customer;
  for (const k of Object.keys(kept).slice(0, -300)) delete kept[k];
  localStorage.setItem(KEPT, JSON.stringify(kept));
}
export const day = (t: number) => new Date(t).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
export const topicsOf = (list: { topic: string }[]) => [...new Set(list.map((q) => q.topic).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
export type Members = CrmDetail['members'];
