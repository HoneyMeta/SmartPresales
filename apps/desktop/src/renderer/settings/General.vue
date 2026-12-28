<template>
  <div class="panel panel-body">
    <div class="field"><div class="l"><b>字幕</b></div><div class="c"><el-switch :model-value="p.subtitles" @update:model-value="(v: any) => player({ subtitles: !!v })" /><el-select :model-value="p.subtitleStyle.size" class="s" @update:model-value="(v: any) => player({ subtitleStyle: { ...p.subtitleStyle, size: v } })"><el-option value="small" label="小字" /><el-option value="medium" label="中等" /><el-option value="large" label="大字" /></el-select><el-select :model-value="p.subtitleStyle.position" class="s" @update:model-value="(v: any) => player({ subtitleStyle: { ...p.subtitleStyle, position: v } })"><el-option value="bottom" label="放在下方" /><el-option value="top" label="放在上方" /></el-select></div></div>
    <div class="field"><div class="l"><b>有人动鼠标就暂停</b><p>客户想自己点一点时，助手不会抢鼠标。</p></div><div class="c"><el-switch :model-value="p.pauseOnUserInput" @update:model-value="(v: any) => player({ pauseOnUserInput: !!v })" /></div></div>
    <div class="field"><div class="l"><b>边操作边回答</b><p>客户提问时，助手打开相关的页面，点给他看，边点边说。只看不改，不会新建、保存或删除数据。关掉时只用嘴回答。</p></div><div class="c"><el-switch :model-value="p.liveAnswers" @update:model-value="(v: any) => player({ liveAnswers: !!v })" /></div></div>
    <div class="field"><div class="l"><b>答完问题自动继续</b><p>关掉时，答完会等你点“继续”。</p></div><div class="c"><el-switch :model-value="p.resumeAfterAnswer" @update:model-value="(v: any) => player({ resumeAfterAnswer: !!v })" /></div></div>
    <div class="field"><div class="l"><b>把问答显示在演示画面上</b></div><div class="c"><el-switch :model-value="p.answerCard" @update:model-value="(v: any) => player({ answerCard: !!v })" /></div></div>
    <div class="field"><div class="l"><b>步骤之间停顿</b></div><div class="c"><el-slider class="sl" :model-value="p.gapMs" :min="0" :max="3000" :step="100" :format-tooltip="(v: number) => `${(v / 1000).toFixed(1)} 秒`" @change="(v: any) => player({ gapMs: Number(v) })" /></div></div>
    <div class="field"><div class="l"><b>演示浮窗</b><p>一开始演示就浮在最上层，可以暂停、停止、提问。按住标题可以拖动，下次还在原来的地方。</p></div><div class="c"><el-switch :model-value="app.settings.showBar" @update:model-value="(v: any) => save({ showBar: !!v })" /></div></div>
    <div v-if="staff" class="field"><div class="l"><b>隐蔽模式 · 保护演讲者提示</b><p>请求 Windows 从共享和录屏中排除智能体窗口，同时关闭演示页的回答卡片、自动指引和答复朗读。部分远程桌面和采集工具可能仍能看到窗口，请优先只共享 Chrome 标签页并在会前检查。</p></div><div class="c"><el-switch :model-value="app.settings.hideWhileSharing" @update:model-value="(v: any) => setPrivacy(!!v)" /></div></div>
    <div class="field"><div class="l"><b>快捷键</b><p>演示窗口在前面时也有效。点一下，再按想用的组合键。</p></div><div class="c keys"><label v-for="(t, k) in HK" :key="k"><span>{{ t }}</span><button class="key" :class="{ on: catching === k }" @keydown.prevent="(e) => grab(k, e)" @click="catching = k" @blur="catching = ''">{{ catching === k ? '请按键…' : app.settings.hotkeys[k] || '未设置' }}</button><em v-if="app.badHotkeys.includes(app.settings.hotkeys[k])">被别的程序占用，请换一个</em></label></div></div>
    <div class="field"><div class="l"><b>手机遥控和提词</b><p>手机和电脑连同一个网络，扫码打开。能翻页、看讲解词和要点、替客户输入问题。</p></div><div class="c col"><el-switch :model-value="app.settings.remote.enabled" @update:model-value="(v: any) => attempt(() => save({ remote: { enabled: !!v } }))" /><div v-if="app.remote.running && app.remote.urls.length" class="qr"><img :src="qr" alt="手机遥控二维码" /><div><p v-for="u in app.remote.urls.slice(0, 3)" :key="u"><button class="link selectable" @click="show(u)">{{ u.replace(/\/[^/]+\/$/, '/…') }}</button></p><p class="muted small">打不开时，点上面别的地址换一个二维码；Windows 问要不要允许访问网络时选“允许”。地址里带口令，每次启动都会变。</p><p v-if="app.remote.clients" class="tag ok">已有 {{ app.remote.clients }} 台手机连上</p></div></div><p v-if="app.remote.error" class="bad">{{ app.remote.error }}</p></div></div>
  </div>
</template>
<script setup lang="ts">
import type { PlayerSettings } from '@smartpresales/core/engine/player';
import { ElMessage } from 'element-plus';
import QR from 'qrcode';
import { computed, ref, watch } from 'vue';
import type { Hotkeys } from '../../shared/settings.ts';
import { attempt } from '../lib/api.ts';
import { app, save, setPrivacy, staff } from '../lib/state.ts';
const HK: Record<keyof Hotkeys, string> = { pause: '暂停 / 继续', next: '下一步', prev: '上一步', ask: '语音提问', stop: '停止回答 / 结束演示' };
const p = computed(() => app.settings.player), player = (x: Partial<PlayerSettings>) => attempt(() => save({ player: { ...p.value, ...x } })), catching = ref<keyof Hotkeys | ''>(''), qr = ref('');
async function grab(k: keyof Hotkeys, e: KeyboardEvent) {
  if (catching.value !== k) return; if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
  const name = ({ ' ': 'Space', ArrowRight: 'Right', ArrowLeft: 'Left', ArrowUp: 'Up', ArrowDown: 'Down', Escape: 'Escape' } as Record<string, string>)[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key), mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
  if (e.key === 'Backspace' && !mods.length) { catching.value = ''; await save({ hotkeys: { ...app.settings.hotkeys, [k]: '' } }); return; }
  if (!mods.length && !/^F\d+$/.test(name)) { ElMessage.info('请带上 Ctrl 或 Alt，免得平时打字误触'); return; }
  catching.value = ''; const keys = [...mods, name].join('+'), r = await attempt(() => save({ hotkeys: { ...app.settings.hotkeys, [k]: keys } })); if (r?.badHotkeys.includes(keys)) ElMessage.warning(`${keys} 被别的程序占用了，请换一个`);
}
const show = async (u: string) => { qr.value = await QR.toDataURL(u, { margin: 1, width: 168, color: { dark: '#0c2a30' } }); };
watch(() => app.remote.urls[0], (u) => { if (u) void show(u); }, { immediate: true });
</script>
<style scoped>.s { width: 120px; } .sl { width: 260px; } .keys { display: grid !important; gap: 6px; } .keys label { display: grid; grid-template-columns: 110px 190px auto; align-items: center; } .keys em { margin-left: 10px; font-style: normal; font-size: 12px; color: var(--sp-warn); } .key { height: 32px; border: 1px solid var(--sp-border); border-radius: 8px; background: var(--sp-surface-2); font-family: var(--sp-num); } .key.on { border-color: var(--sp-primary); color: var(--sp-primary); } .col { display: grid !important; gap: 12px; justify-items: start; } .qr { display: flex; gap: 18px; align-items: center; } .qr img { width: 168px; height: 168px; border-radius: 10px; border: 1px solid var(--sp-border); } .bad { color: var(--sp-bad-ink); }</style>
