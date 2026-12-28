// Remote pages may have a gateway, a cold server, or a slow connection. A larger ceiling
// doesn't add a sleep: the first matching element or finished request still wins.
import type { Action } from '../pack/schema.ts';
import type { RecordedEvent } from './types.ts';

export function remoteSite(address: string | undefined) {
  if (!address || !URL.canParse(address)) return false;
  const { protocol, hostname } = new URL(address);
  return /^https?:$/.test(protocol) && !/^(?:127\.|\[::1\]$|0\.0\.0\.0$|(?:.*\.)?localhost\.?$)/i.test(hostname);
}

export function timed(action: Action, address: string): Action {
  if (action.timeout !== undefined || !remoteSite(address)) return action;
  if (action.do === 'goto') return { ...action, timeout: 45_000 };
  if (action.do === 'fetch') return { ...action, timeout: 30_000 };
  if (action.optional || action.do === 'unhighlight' || action.do === 'closeDialogs' || (action.do === 'wait' && !action.for)) return action;
  return { ...action, timeout: 20_000 };
}

// Private entry URLs are credentials. Never publish their path via a recorded navigation,
// a preflight message, a page snapshot, or the title of an automatic action.
export function privateEntry(address: string) {
  return URL.canParse(address) && /^\/k\/[^/]/i.test(new URL(address).pathname);
}
export function displayUrl(address: string) {
  return privateEntry(address) ? new URL(address).origin + '/' : redactEntry(address);
}
export const redactEntry = (text: string) => text.replace(/(?:\/|%2f)k(?:\/|%2f)[^\s"'<>，。！（）]+/gi, '/[已隐藏]');

export function publicRecording(event: RecordedEvent): RecordedEvent {
  const safe = { ...event, title: redactEntry(event.title), url: displayUrl(event.url) };
  if (safe.value) safe.value = event.kind === 'navigate' ? displayUrl(safe.value) : redactEntry(safe.value);
  if (safe.desc) safe.desc = redactEntry(safe.desc);
  // Locators may contain an href or a selected link's text, including nested "within" clauses.
  if (safe.target) safe.target = JSON.parse(JSON.stringify(safe.target, (_, v: unknown) => typeof v === 'string' ? redactEntry(v) : v)) as RecordedEvent['target'];
  return safe;
}
