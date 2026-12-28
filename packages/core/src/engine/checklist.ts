// Go-live checklists: progress per customer project, and items the product itself can confirm through its MCP server (read only).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Checklist } from '../pack/schema.ts';

export * from './progress.ts';

/** "items.0.count" in a value; "items.length" works for lists. */
export const dig = (o: unknown, path?: string): unknown => (path ?? '').split('.').filter(Boolean).reduce<unknown>((x, k) => (x == null ? undefined : (x as any)[k]), o);
export function judge(value: unknown, op: string, want?: string | number): boolean {
  switch (op) {
    case '>=': return Number(value) >= Number(want);
    case '>': return Number(value) > Number(want);
    case '==': return String(value) === String(want);
    case 'contains': return (Array.isArray(value) ? JSON.stringify(value) : String(value ?? '')).includes(String(want));
    default: return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== '' && value !== 0 && value !== false;
  }
}

export interface McpTarget { url: string; key?: string; header?: string }
export async function withMcp<T>(t: McpTarget, f: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ name: 'SmartPresales', version: '0.1.0' });
  const key = t.key ? (t.header && !/^authorization$/i.test(t.header) ? { [t.header]: t.key } : { authorization: `Bearer ${t.key}` }) : {};
  try { await c.connect(new StreamableHTTPClientTransport(new URL(t.url), { requestInit: { headers: key as Record<string, string> } }), { timeout: 15000 }); return await f(c); }
  catch (e) { const m = (e as Error).message; throw new Error(/401|403|unauthor/i.test(m) ? 'MCP 密钥不对，或者没有权限' : /fetch failed|ECONNREFUSED/i.test(m) ? `连不上 ${new URL(t.url).host}` : m.slice(0, 300)); }
  finally { await c.close().catch(() => {}); }
}

/** Runs every automatic item. Only tools the server marks as read-only (or names like a query) are called. */
export async function autoCheck(c: Checklist, t: McpTarget, onItem?: (id: string, r: { ok: boolean; detail: string }) => void): Promise<Record<string, { ok: boolean; detail: string }>> {
  const items = c.groups.flatMap((g) => g.items).filter((i) => i.auto), out: Record<string, { ok: boolean; detail: string }> = {};
  if (!items.length) return out;
  await withMcp(t, async (client) => {
    const tools = new Map((await client.listTools()).tools.map((x) => [x.name, x]));
    for (const i of items) {
      const a = i.auto!, tool = tools.get(a.tool); let r: { ok: boolean; detail: string };
      if (!tool) r = { ok: false, detail: `系统没有提供 ${a.tool} 这个查询` };
      else if (tool.annotations?.readOnlyHint !== true && !/^(get|list|query|search|count|read|find|report|check)[_a-z]*/i.test(a.tool)) r = { ok: false, detail: `${a.tool} 不是只读查询，没有执行` };
      else try {
        const res: any = await client.callTool({ name: a.tool, arguments: a.args }, undefined, { timeout: 20000 });
        const text = (res.content ?? []).filter((x: any) => x.type === 'text').map((x: any) => x.text).join('\n');
        if (res.isError) throw new Error(text.slice(0, 200) || '查询失败');
        let data: unknown = res.structuredContent; if (data === undefined) try { data = JSON.parse(text); } catch { data = text; }
        const v = dig(data, a.path), ok = judge(v, a.op, a.value), shown = Array.isArray(v) ? `${v.length} 条` : typeof v === 'object' && v ? '有数据' : String(v ?? '没有数据');
        r = { ok, detail: ok ? `已确认：${shown.slice(0, 60)}` : `还不满足：现在是 ${shown.slice(0, 60)}${a.value === undefined ? '' : `，要求 ${a.op === 'contains' ? '包含' : a.op} ${a.value}`}` };
      } catch (e) { r = { ok: false, detail: (e as Error).message }; }
      out[i.id] = r; onItem?.(i.id, r);
    }
  });
  return out;
}
