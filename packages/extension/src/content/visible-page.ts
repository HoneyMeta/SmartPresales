// Read-only question context. This deliberately has no access to the scripting tree, inputs, screenshots or frame contents.
import type { SnapshotPart } from '../shared/messages.ts';
import { isVisible, norm, shownRect, skipped } from './dom.ts';

const excluded = 'input,textarea,select,option,form,[contenteditable]:not([contenteditable=false]),[aria-hidden=true],[hidden],[data-private],[data-sensitive],[data-sp-overlay],.el-input,.el-select,.el-avatar,.ant-input,.ant-select,.user-info,.user-menu,.profile,.user-name,[data-user],.el-dropdown-link,.user-dropdown,.account-menu,script,style,svg,iframe';
const heads = 'h1,h2,h3,[role=heading],.page-title,.el-dialog__title,.el-drawer__title,.el-breadcrumb__item:last-child';
const nav = 'aside,nav,[role=navigation],[role=menu],.el-menu,.sidebar';
const controls = 'button,a,[role=button],[role=tab],[role=menuitem],[role=link],.el-menu-item,.el-sub-menu__title';
const columns = 'th,[role=columnheader],dt,.el-form-item__label,.el-descriptions__label';
const status = '[role=status],[role=alert],.el-tag,.el-alert__title,.el-empty__description,.stat-label,.stat-value,.el-statistic,.el-pagination__total,dd';
const labels = [heads, controls, columns, status, 'label','[aria-current=page]', 'main p', '.el-table__row td', '[role=cell]'].join(',');
function onscreen(el: Element): boolean {
  const r = shownRect(el);
  if (!isVisible(el) || r.width <= 1 || r.height <= 1) return false;
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return !!hit && (el === hit || el.contains(hit) || hit.contains(el));
}
export function visiblePage(maxChars: number): SnapshotPart {
  const view: SnapshotPart = { url: location.origin + location.pathname, safeView: true, title: '', tree: '', text: '', frames: [], truncated: false, viewport: { width: innerWidth, height: innerHeight } };
  if (!document.body || [...document.querySelectorAll('input[type=password],input[autocomplete=one-time-code]')].some(el => isVisible(el) && shownRect(el).width > 0)) return view;
  const modal = [...document.querySelectorAll('[role=dialog],.el-drawer,.el-dialog,.ant-modal')].reverse().find(onscreen);
  const limit = Math.min(12000, Math.max(200, maxChars)), lines = new Set<string>();
  for (const el of (modal ?? document.body).querySelectorAll(labels)) {
    if (lines.size >= 160) { view.truncated = true; break; }
    const field = el.matches(columns + ',label') && el.closest('form');
    if (skipped(el) || el.closest(field ? excluded.replace(',form,', ',') : excluded) || el.querySelector(excluded.replace(',svg,iframe', ',iframe')) || !onscreen(el)) continue;
    const kind = el.matches(heads) ? '标题' : el.closest(nav) ? '导航' : el.matches(columns) ? '字段' : el.matches(controls) ? '操作' : el.matches('td,[role=cell]') ? '表格' : '状态';
    const value = norm((el instanceof HTMLElement && el.innerText) || el.getAttribute('aria-label') || '');
    if (!value || value.length > (kind === '状态' ? 86 : 42) || /[<>@]|https?:|\/k\/|密码|密钥|验证码|联系方式|手机号|账号|账户|身份证|登录名|客户名称|操作人|经办人|负责人|姓名|电话|邮箱|地址|身份证|手机|\d{7,}|[a-z0-9_-]{22,}|口令|[Aa]uthorization|Bearer|token|api.?key/i.test(value)) continue;
    // A table may expose names or contact details. Admit only benign, short numeric and status cells.
    if (kind === '表格' && !/^(待确认|待审核|已完成|处理中|进行中|已关闭|未开始|已暂停|已发布|已取消|正常|异常|合格|不合格|[0-9]{1,5}(?:[.]\d{1,2})? ?(?:%|个|条|批|台|托|吨|件|千克|kg|天))$/i.test(value)) continue;
    if (kind !== '表格' && el.closest('td,[role=cell]') && !/^(查看|详情|编辑|删除|审核|通过|驳回|操作|导出|已完成|待审核|待确认|在制|合格|不合格|正常|异常)$/.test(value)) continue;
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2;
    const side = modal ? '弹窗' : x < innerWidth * .24 ? '左侧' : x > innerWidth * .75 ? '右侧' : '中部';
    lines.add(side + kind + ' ' + value);
  }
  const text = [...lines].join('\n');
  view.text = text.slice(0, limit); view.truncated ||= text.length > limit;
  return view;
}
