import type { Handlers } from '../main/handlers.ts';
export type { Handlers };
export type Result<K extends keyof Handlers> = Awaited<ReturnType<Handlers[K]>>;
