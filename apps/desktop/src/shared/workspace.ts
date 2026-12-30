export interface Site {
  id: string; name: string;
  /** Full entry addresses stay in the main process. An empty edit preserves the old address. */
  url: string;
  pack: string; local: boolean; mode: 'manual' | 'pool' | 'api'; enabled: boolean; available?: number; exclusive?: boolean; browseOnly?: boolean;
  /** staff: the edition of what the program says about itself that is used for this site; empty: none */
  code?: string;
}
/** An approved account of what the product's program does and refuses, taken from one version of it. */
export interface CodeEdition { id: string; pack: string; version: string; /** a version that is not out yet and is covered too */ next: string; facts: number; by: string; at: string }
export interface Customer {
  id: string; name: string; contact: string; notes: string; siteId: string; username: string;
  expiresAt: number; dailyLimit: number; status: 'ready' | 'pending' | 'manual'; websiteUser: string;
  /** staff: the customer this trial account belongs to */
  crm?: string | null;
}
export interface Material { id: string; customerId: string; name: string; size: number; published: boolean; updatedAt: number }
export interface Workspace {
  sites: Site[]; customers: Customer[]; files: Material[];
  quota?: { limit: number; remaining: number; expiresAt: number }; ai: boolean;
  /** staff: where the team's small model runs that decides when the presenter needs help */
  judge?: string;
  /** administrators: what a site may be given */
  code?: CodeEdition[];
}
export type CustomerInput = Omit<Customer, 'status' | 'websiteUser' | 'id'> & { id?: string };
export type SiteInput = Omit<Site, 'id' | 'available'> & { id?: string };
export interface NewAccount { customer: Customer; password?: string; websitePassword?: string }
export interface PoolEntry { username: string; password: string; expiresAt: number }
export interface LoginScope { siteId: string; customerId?: string }
export interface LoginChoice { id: string; revision: string }
export interface SiteLogin extends LoginChoice {
  username: string; siteId: string; customerId: string | null; expiresAt: number; shared: boolean; pool: boolean; editable: boolean;
}
export interface LoginInput extends PoolEntry { id?: string; revision?: string; shared: boolean }
export interface Selection {
  customerId: string; name: string; pack: string; siteId: string; local: boolean; browseOnly: boolean;
  login?: LoginChoice; film?: boolean;
}
export interface KnowledgeRelease {
  pack: string; version: string; hash: string; publishedAt: number;
  docs?: { name: string; text: string }[];
  /** prepared answers and terms, checked by themselves; a server from before 0.4 does not send them */
  extra?: unknown; extraHash?: string;
}
export interface KnowledgeStatus {
  pack: string; version: string; hash: string; publishedAt: number; checkedAt: number; documents: number;
  previous?: string; error?: string; checking?: boolean;
  extraHash?: string;
  /** prepared answers of this edition */
  answers?: number;
}
export const MATERIAL_TYPES = 'pdf doc docx xls xlsx ppt pptx png jpg jpeg webp mp4 txt zip md'.split(' ');
export const FILE_LIMIT = 256 * 1024 * 1024;
