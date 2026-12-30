import type { Clip } from '../speech/types.ts';
import type { DemoScript, Section, Step } from '../pack/schema.ts';

/** auto: performs and talks by itself · assist: performs, a person talks and says when to go on · silent: like auto without sound (export, dry run) */
export type Mode = 'auto' | 'assist' | 'silent';
export type Phase =
  | 'idle'
  /** opening the page, generating the first voice clips */
  | 'preparing'
  | 'running'
  | 'paused'
  /** assist: waiting for the presenter to go on */
  | 'waiting'
  | 'answering'
  | 'finished'
  | 'error';

/** Sound output. The desktop client plays in its window; the exporter only keeps time. */
export interface Playback {
  /** resolves when the clip has ended or was stopped */
  done: Promise<void>;
  pause(): void;
  /** continues, from `ms` when given */
  resume(ms?: number): void;
  stop(): void;
}
export interface AudioOut { play(clip: Clip, onTime: (ms: number) => void): Playback }

export interface Notice { level: 'info' | 'warn' | 'error'; text: string; stepId?: string; at: number }

/** Everything the console, the phone remote and the assistant window show. Plain data. */
export interface PlayerState {
  phase: Phase;
  mode: Mode;
  packId: string;
  scriptId: string;
  title: string;
  index: number;
  total: number;
  section: string;
  step: { id: string; title: string; say: string; cue?: string; must?: boolean; points: string[]; qa: { q: string | string[]; a: string }[] } | null;
  next: { id: string; title: string; say: string } | null;
  pointIndex: number;
  subtitle: string;
  /** assist: this step's actions run on the next "go on" */
  actionPending: boolean;
  /** the step could not be performed as written */
  degraded: boolean;
  startedAt: number;
  /** ms of narration ahead, from here to the end */
  remainingMs: number;
  notice: Notice | null;
  qa: { question: string; answer: string; kind: string; sources: string[]; busy: boolean; /** the line being spoken */ now?: string; /** answered by showing it on the page */ live?: boolean } | null;
  /** A transient interruption, also kept while its answer card is on screen. No private text on the remote. */
  interruption?: { id: number; source: 'answer' | 'voice' | 'meeting' };
  /** an answer has been stopped halfway and waits to go on */
  held: boolean;
}

export interface FlatStep { step: Step; section: Section; sectionIndex: number; indexInSection: number }

/** One line of the session record. `t` is ms since the session began. */
export type SessionEvent = { t: number } & (
  | { type: 'start'; packId: string; scriptId: string; title: string; mode: Mode; at: number; steps: number }
  | { type: 'step'; id: string; title: string; index: number }
  | { type: 'step-done'; id: string; ms: number; degraded: boolean; skipped: boolean }
  | { type: 'action'; stepId: string; do: string; ok: boolean; code?: string; message?: string; desc?: string; healed?: boolean; /** circled by itself, for lack of anything in the script */ auto?: boolean; ms: number }
  | { type: 'heal'; stepId: string; action: number; from: string; suggestion: unknown; desc: string }
  | { type: 'pause' | 'resume'; why?: string }
  | { type: 'question'; question: string; answer: string; kind: string; sources: { title: string; uri: string; path: string[]; quote: string }[]; confidence: number; ms: number; stepId?: string; via: string; /** what was done on the page */ shown?: string[]; /** sentences that had no source and were not said */ dropped?: { text: string; why: string }[] }
  | { type: 'jump'; to: string }
  | { type: 'notice'; level: Notice['level']; text: string; stepId?: string }
  | { type: 'voice-fallback'; from: string; to: string; reason: string }
  | { type: 'end'; reason: 'finished' | 'stopped' | 'error'; covered: number }
);

export interface RunInfo { script: DemoScript; steps: FlatStep[] }
