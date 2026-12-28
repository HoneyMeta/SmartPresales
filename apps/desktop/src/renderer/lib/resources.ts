import { reactive } from 'vue';
import type { KnowledgeStatus } from '../../shared/workspace.ts';
import { api } from './api.ts';
import { app } from './state.ts';

export const resources = reactive({ open: false, checking: false, error: '', releases: [] as KnowledgeStatus[] });
let sequence = 0;
export function resetResources() {
  sequence++;
  resources.open = false; resources.checking = false; resources.error = ''; resources.releases = [];
}
export async function updateKnowledge(check = true) {
  if (!app.team.user || app.team.phase !== 'in') return;
  const turn = ++sequence;
  resources.checking = true;
  try {
    const releases = await api.knowledgeStatus(check);
    if (turn !== sequence) return;
    resources.releases = releases;
    resources.error = releases.find(r => r.error)?.error || '';
  } catch (e) {
    if (turn === sequence) resources.error = (e as Error).message;
  } finally {
    if (turn === sequence) resources.checking = false;
  }
}
export const releaseLabel = (s: KnowledgeStatus) => s.version + (s.hash ? ' · ' + s.hash.slice(0, 8) : ' · 内置');
