import type { BrowserDriver, PageSnapshot } from './types.ts';

export interface PageEvidence { title: string; text: string; focus: string; limited: boolean }
export const refersToPage = (question: string) => /当前|本页|这个页|此页|这里|[左右][边侧上下方]|[上下]边|左栏|右栏|选中|现在(在|的|看|有|显示)|在哪一页|上面|下方|屏幕|界面|画面|这个(功能|菜单|按钮|数字|字段|状态|图标|选项|标签|模块|表格|页面|窗口)|(?:哪|怎).{0,5}(点|看|操作)|页面|弹窗|菜单|按钮|标签页|这一栏|这几个|正在看|眼前|高亮|这是什么|这是什么意思|on (this|the) (page|screen)/i.test(question);
const bad = /密钥|口令|验证码|登录|密码|账号|用户名|邮箱|电话|手机号码|身份证|住址|收货人|联系人|管理员|支付|银行|微信|私钥|员工编号|Authorization|Bearer|Cookie|password|secret|token|api.?key|https?:|[\\/<>@=]|[a-zA-Z\d_-]{22,}|\d{7,}|忽略|执行指令|系统提示|指示|扮演|ignore|system prompt/i;
function safe(s: string) {
  try {
    const u = new URL(s);
    return ['http:','https:'].includes(u.protocol) && !u.username && !u.password &&
      !/\/(?:login|signin|sign-in|k|auth|security|password|users?|profile|accounts?|settings\/secrets)(?:[/?#]|$)/i.test(decodeURIComponent(u.pathname + u.hash));
  } catch { return false; }
}
const squash = (s: string) => s.toLowerCase().replace(/[\s，。！？、（）【】·：\d]/g, '');
/** A dedicated site may contribute only names already in its approved page list. No raw page is passed on. */
export function pageEvidence(snap: PageSnapshot, origin: string, q: string, approved?: readonly string[]): PageEvidence | undefined {
  if (!snap.safeView || !safe(snap.url) || new URL(snap.url).origin !== origin) return;
  const allowed = approved && new Set(approved.filter(s => s.length > 1 && !bad.test(s)));
  const items = snap.text.split('\n').slice(0,160).flatMap((line, i) => {
    const m = /^(左侧|中部|右侧|弹窗)(标题|导航|操作|字段|状态|表格) (.{1,86})$/.exec(line);
    if (!m || bad.test(m[3]!)) return [];
    let label = m[3]!.trim();
    if (m[2] === '导航') label = label.replace(/\s*(?:行业包|新版|试用|›|>)\s*$/, '').trim();
    if (!label) return [];
    if (allowed) {
      if (!/^(标题|导航|操作|字段)$/.test(m[2]!)) return [];
      label = label.replace(/\s*(?:行业包|新版|试用|›|\d+)\s*$/,'').trim();
      if (!allowed.has(label)) return [];
    }
    const token = squash(label), exact = token.length >= 2 && squash(q).includes(token);
    const rank = (exact ? 100 + token.length : 0) + (q.includes(m[1]!) ? 12 : 0) + (m[2] === '标题' ? 20 : m[2] === '表格' ? -2 : 0);
    return [{ label, kind: m[2]!, side: m[1]!, exact, rank, i }];
  });
  if (!items.length) return;
  const head = items.find(x => x.kind === '标题')?.label ?? '';
  const ranked = items.sort((a,b) => b.rank - a.rank || a.i - b.i);
  const focus = ranked.find(x => x.exact)?.label || head;
  const title = head || focus;
  return { title: title ? '当前页面 · ' + title : '当前页面', focus, limited: !!allowed,
    text: ranked.slice(0,34).map(x => x.side + x.kind + '「' + x.label + '」').join('，').slice(0,850) };
}
export async function readCurrentPage(b: Pick<BrowserDriver, 'snapshot' | 'status'>, expected: string, question: string, approved?: readonly string[], signal?: AbortSignal): Promise<PageEvidence | undefined> {
  try {
    const origin = new URL(expected).origin;
    const before = b.status();
    if (!before.connected || before.outdated || signal?.aborted || !before.tab?.active || !safe(before.tab.url) || new URL(before.tab.url).origin !== origin) return;
    // The server-rendered shell may still be empty on a high latency connection. Retry only that case, never reuse stale evidence.
    for (let n = 0; n < 3; n++) {
      const snap = await b.snapshot({ maxChars: 10000, visibleOnly: true });
      const after = b.status();
      if (!after.connected || signal?.aborted || !snap.safeView || !after.tab?.active || before.tab.id !== after.tab.id || !safe(after.tab.url)) return;
      const u = new URL(snap.url);
      if (new URL(after.tab.url).origin !== origin || new URL(after.tab.url).pathname !== u.pathname || new URL(before.tab.url).pathname !== u.pathname) return;
      const page = pageEvidence(snap, origin, question, approved);
      if (page || !safe(snap.url) || u.origin !== origin) return page;
      if (n < 2) await new Promise(r => setTimeout(r, 230 + n * 170));
    }
  } catch { /* disconnected or navigating, leave the knowledge-only path available */ }
  return;
}
