// closeDialogs: leaves the page as if a person had dismissed whatever is open, layer by layer, never confirming anything.
import { nameOf } from './aria.ts';
import { clickPoint, closest, contains, isVisible, queryAll, shownRect, sleep, squeeze, visibleText } from './dom.ts';
import { closeNative } from './keyboard.ts';
import { clickAt, clickAway } from './pointer.ts';

const LAYER = 'dialog[open], .el-dialog, .el-drawer, .el-message-box, .ant-modal, .ant-drawer-content-wrapper, [role=dialog], [role=alertdialog], [aria-modal=true]';
const CLOSE = '.el-dialog__headerbtn, .el-drawer__close-btn, .el-message-box__headerbtn, .ant-modal-close, .ant-drawer-close, .layui-layer-close, [class*="modal-close"], [class*="dialog-close"], .btn-close, [data-dismiss=modal], [data-bs-dismiss=modal]';
const CLOSE_NAME = /^(关闭|关闭此对话框|close|×|✕|✖|╳|x)$/i;
/** Buttons that end a dialog without doing anything. Anything else, "确定" above all, may change data. */
const HARMLESS = /^(取消|关闭|返回|稍后|稍后再说|以后再说|暂不|不了|否|知道了|我知道了|好的|跳过|cancel|close|no|gotit|dismiss|later|notnow|skip|back)$/i;
const POPPER = '.el-select-dropdown, .el-picker-panel, .el-cascader__dropdown, .el-dropdown__popper, .el-popover, .ant-select-dropdown, .ant-picker-dropdown, .ant-dropdown, .ant-popover';

function layers(): Element[] {
  const all = queryAll(LAYER).filter((e) => isVisible(e));
  const outer = all.filter((e) => !all.some((o) => o !== e && contains(o, e)));
  // Top one first: what is hit in its middle lies in front; equal ones go by their place in the page, later on top.
  const front = (e: Element) => (clickPoint(e) ? 1 : 0);
  return outer.map((e, i) => ({ e, i, f: front(e) })).sort((a, b) => b.f - a.f || b.i - a.i).map((x) => x.e);
}
const title = (e: Element) => {
  const head = queryAll('.el-dialog__title, .el-drawer__title, .el-message-box__title, .ant-modal-title, .ant-drawer-title, h1, h2, h3, header', e).find((h) => visibleText(h));
  return (nameOf(e) || (head ? visibleText(head) : visibleText(e))).slice(0, 24);
};
function press(el: Element) {
  const r = shownRect(el);
  clickAt(el, clickPoint(el) ?? { x: r.x + r.width / 2, y: r.y + r.height / 2 }, 1, 'left');
}
const escape = (el: Element) => {
  for (const type of ['keydown', 'keyup']) el.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true, composed: true } as KeyboardEventInit));
};

/** Ways to dismiss one layer, gentlest first. */
function* ways(layer: Element): Generator<() => void> {
  const buttons = queryAll('button, [role=button], a, .btn', layer).filter((b) => isVisible(b));
  const x = queryAll(CLOSE, layer).find((b) => isVisible(b)) ?? buttons.find((b) => CLOSE_NAME.test(squeeze(nameOf(b) || visibleText(b))));
  if (x) yield () => press(x);
  const no = buttons.find((b) => HARMLESS.test(squeeze(visibleText(b))));
  if (no) yield () => press(no);
  yield () => escape(layer.querySelector<HTMLElement>(':focus') ?? layer);
  const native = layer instanceof HTMLDialogElement ? layer : closest(layer, 'dialog[open]');
  if (native instanceof HTMLDialogElement) yield () => { closeNative(native); };
  // A plain message with nothing but "确定": pressing it only confirms that it was read. Not when the text speaks of doing something.
  const only = buttons.length === 1 ? buttons[0]! : null;
  if (only && !x && !no && /^(确定|确认|ok)$/i.test(squeeze(visibleText(only))) && !queryAll('input, textarea, select', layer).length && !/删除|清空|提交|审核|停用|作废|覆盖|重置|delete|remove|submit/i.test(visibleText(layer))) yield () => press(only);
}

export async function closeDialogs(): Promise<{ closed: number; left: string[] }> {
  let closed = 0;
  if (queryAll(POPPER).some((e) => isVisible(e))) { clickAway(); escape(document.activeElement ?? document.body); await sleep(80); }
  const stuck = new Set<Element>();
  for (let round = 0; round < 12; round++) {
    const layer = layers().find((e) => !stuck.has(e));
    if (!layer) break;
    let gone = false;
    for (const way of ways(layer)) {
      way();
      // Closing is animated: usually 200–300 ms.
      for (let i = 0; i < 24 && !gone; i++) { await sleep(35); gone = !isVisible(layer); if (!gone && layers()[0] !== layer) break; }
      if (gone) break;
      // "放弃编辑吗？" has opened on top: dismiss that one first, then this layer counts as not closable.
      if (layers()[0] !== layer) break;
    }
    if (gone) closed++; else stuck.add(layer);
  }
  return { closed, left: layers().map(title) };
}
