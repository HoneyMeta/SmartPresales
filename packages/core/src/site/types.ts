// Shared by the desktop client, which films and uploads demos, and the site that shows them.
export interface DemoMeta {
  packId: string; scriptId: string; title: string; desc: string; audience: string;
  ms: number; width: number; height: number;
  chapters: { id: string; title: string; section: string; start: number }[];
  cues: { start: number; end: number; text: string }[];
  /** hash of what the video was made from */
  source: string;
  updatedAt: number;
}
export interface Lead {
  id: string; at: number; packId: string;
  name: string; company: string; contact: string; note: string;
  /** what the visitor asked before leaving the form */
  questions: string[];
  /** which demos were watched, and how far (0–1) */
  watched: { scriptId: string; title: string; share: number }[];
  from: string;
}
