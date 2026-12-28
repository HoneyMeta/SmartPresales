// What the meeting page, the demo page and the workbench all need to know: how the next meeting is held, whether it can be,
// and what became of the last one. The recording itself lives in the meeting page, which stays mounted as long as a customer is open.
import { reactive } from 'vue';
import type { MeetingOptions } from '../../shared/meeting.ts';

/** A meeting that is over and has not been looked at. Nothing in it tells what was said: it may be seen on a shared screen. */
export interface Ended { id: string; duration: number; lines: number; cut: boolean }
const fresh = (): MeetingOptions => ({ title: '', mode: 'text', mic: true, system: true, micRole: 'presenter', systemRole: 'customer', consent: false, sourceId: '', transcribe: false });
const blank = () => ({ assist: false, known: false, asked: false, installed: false, service: '本地知识库', judge: { by: 'none', name: '' }, problem: '', pending: false, last: null as Ended | null, open: '' });
export const room = reactive({ options: fresh(), ...blank() });
/** Filled in by the meeting page. Says whether the meeting is on. */
export const controls = { start: async (): Promise<boolean> => false };
/** Another customer or another person: nothing of the last one stays. */
export function resetRoom() { Object.assign(room.options, fresh()); Object.assign(room, blank()); }

const KEY = 'meetings.seen';
const list = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };
export const wasSeen = (id: string) => list().includes(id);
export function looked(id: string) {
  localStorage.setItem(KEY, JSON.stringify([...list().filter((x) => x !== id), id].slice(-60)));
  if (room.last?.id === id) room.last = null;
}
