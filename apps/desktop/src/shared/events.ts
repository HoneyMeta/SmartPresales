// Everything the main process tells the windows. Plain data only.
import type { BrowserStatus } from '@smartpresales/core/browser/types';
import type { PlayerState } from '@smartpresales/core/engine/types';
import type { TrainingState } from '@smartpresales/core/engine/trainer';
import type { CheckItem, DryStep } from '@smartpresales/core/engine/preflight';
import type { Settings } from './settings.ts';

export interface TaskState { id: string; title: string; done: number; total: number; detail: string; state: 'running' | 'done' | 'error' | 'cancelled'; error?: string }
export interface BrowserView extends BrowserStatus { launching: boolean; wanted: 'managed' | 'extension' }
export interface SettingsView { settings: Settings; /** for each stored secret: the last four characters of every key */ secrets: Record<string, string[]> }
export interface TeamUser { id: string; username: string; name: string; role: 'admin' | 'member' | 'customer'; mfaBound: boolean; validUntil: number | null }
export interface TeamView {
  /** none: used without a team · out: nobody is signed in · password: a new one has to be chosen first · offline: not confirmed for too long · in */
  phase: 'none' | 'out' | 'password' | 'offline' | 'in';
  url: string;
  /** the address came with this copy of the program: it cannot be used without the team */
  fixed: boolean;
  team: string; user: TeamUser | null; packs: string[] | null;
  /** why somebody was signed out */
  reason: string;
  /** when the server last confirmed the account, and whether it answers now */
  verifiedAt: number; online: boolean;
  /** demo records not uploaded yet */
  waiting: number;
  /** those the server did not take */
  failed: number;
}
/** Meetings and private answers: for somebody working alone on this computer, and for verified staff of a team. Never for customers. */
export const mayMeet = (v?: TeamView | null): boolean => v?.phase === 'none' || (v?.phase === 'in' && !!v.user?.id && !!v.user.mfaBound && ['admin', 'member'].includes(v.user.role));
/** A newer version of the program, as the windows show it. */
export interface UpdateView {
  /** off: this copy is not told about new versions */
  phase: 'off' | 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error';
  version: string; notes: string;
  bytes: number; done: number;
  /** unpacked from the zip: the new version is downloaded in the browser */
  manual: boolean;
  error: string; checkedAt: number;
}
export interface AppEvents {
  update: UpdateView;
  meeting: import('./meeting.ts').MeetingStatus | null;
  meetingCommand: import('./meeting.ts').MeetingCommand;
  team: TeamView;
  player: PlayerState;
  training: TrainingState;
  browser: BrowserView;
  settings: SettingsView;
  task: TaskState;
  packs: null;
  sessions: null;
  toast: { level: 'info' | 'success' | 'warning' | 'error'; text: string };
  /** open or close the microphone in the main window */
  listen: { on: boolean; id?: number; cancel?: boolean };
  /** what the microphone is doing, for the floating bar */
  listening: { phase: 'off' | 'recording' | 'recognizing'; level: number };
  check: CheckItem;
  dry: { packId: string; scriptId: string; index: number; total: number; step: DryStep };
  recorded: { count: number; last: string };
  /** show this page in the main window */
  navigate: string;
}
export type EventName = keyof AppEvents;
