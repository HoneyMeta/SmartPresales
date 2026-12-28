// Toolbar popup: connection state, the demo tab, and a way to take the browser back.
import type { Note, PopupState } from '../shared/messages.ts';

const $ = (id: string) => document.getElementById(id)!;
const TEXT: Record<PopupState['link'], [string, string, string]> = {
  connected: ['已连接客户端', '客户端可以在演示标签页里操作。', '断开'],
  searching: ['正在找客户端', '请打开 SmartPresales 桌面客户端，会自动连上。', '重新连接'],
  off: ['已断开', '客户端不能操作这个浏览器。', '连接'],
  busy: ['客户端在用另一个 Chrome', '可能是专用演示窗口，或者另一个用户窗口。', '改用这个 Chrome'],
  protocol: ['版本不匹配', '扩展和客户端的版本差得太多，请在客户端里重新安装扩展。', '重新连接'],
};
const ask = (what: 'state' | 'connect' | 'disconnect') => chrome.runtime.sendMessage<Note, PopupState>({ t: 'popup', do: what });

function show(s: PopupState) {
  const [label, hint, button] = TEXT[s.link];
  $('state').dataset.link = s.link;
  $('label').textContent = s.link === 'connected' && s.managed ? '已连接（专用演示窗口）' : label;
  $('hint').textContent = hint;
  $('version').textContent = s.version;
  $('tab').hidden = !s.tab || s.link !== 'connected';
  $('title').textContent = s.tab ? s.tab.title || s.tab.url : '';
  $('title').title = s.tab?.url ?? '';
  const go = $('go') as HTMLButtonElement;
  go.textContent = button;
  go.className = s.link === 'connected' ? '' : 'main';
  go.onclick = async () => { go.disabled = true; show(await ask(s.link === 'connected' ? 'disconnect' : 'connect')); go.disabled = false; };
}
const refresh = async () => { try { show(await ask('state')); } catch { /* the service worker is starting */ } };
void refresh();
setInterval(refresh, 1000);
