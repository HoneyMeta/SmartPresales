import type { PlayerState } from '@smartpresales/core/engine/types';

/** Use the same verb in both windows, including the interval after speech when the answer is still visible. */
export function stopControl(s?: PlayerState) {
  const active = s?.interruption;
  if (!active) return { label:'结束演示', hint:'结束本次演示并保存记录', id:undefined };
  const label = active.source === 'voice' ? '取消提问'
    : s.phase === 'answering' ? '停止回答'
    : s.phase === 'finished' ? '收起回答' : '返回演示';
  return { label, id:active.id, hint:'只结束本次提问，回到提问前的位置和播放状态' };
}
