<template>
  <div class="panel panel-body">
    <div class="field"><div class="l"><b>用哪个 Chrome 演示</b><p>只支持 Google Chrome 137 及以上版本。</p></div>
      <div class="c modes"><button :class="{ on: b.mode === 'managed' }" @click="set({ mode: 'managed' })"><b>专用演示窗口</b><span>推荐。单独的窗口和登录状态，没有个人书签和弹窗，装好就能用。</span></button><button :class="{ on: b.mode === 'extension' }" @click="set({ mode: 'extension' })"><b>我自己的 Chrome</b><span>用平时的登录状态，需要先装一次扩展。演示在新标签页里进行，不碰其他标签页。</span></button></div></div>
    <div v-if="b.mode === 'extension'" class="field"><div class="l"><b>安装扩展</b><p>只需要一次。扩展只和这台电脑上的本程序通信。</p></div>
      <div class="c col"><div class="row"><span class="tag" :class="app.browser.connected && app.browser.mode === 'extension' ? 'ok' : 'warn'">{{ app.browser.connected && app.browser.mode === 'extension' ? `已连接，扩展 ${app.browser.extensionVersion ?? ''}` : '还没有连上' }}</span><el-button @click="setup">{{ steps.length ? '重新打开' : '开始安装' }}</el-button><el-button v-if="app.browser.outdated" type="warning" @click="attempt(() => api.reloadExtension(), '扩展已重新加载')">更新扩展</el-button></div><ol v-if="steps.length"><li v-for="s in steps" :key="s" class="selectable">{{ s }}</li></ol><p v-if="steps.length" class="muted small">地址 chrome://extensions 已复制，在 Chrome 地址栏粘贴即可。</p></div></div>
    <div v-else class="field"><div class="l"><b>演示窗口大小</b><p>按投影或共享屏幕的比例选，导出视频不受影响。</p></div><div class="c"><el-select :model-value="`${b.width}x${b.height}`" class="w" @update:model-value="size"><el-option v-for="s in SIZES" :key="s" :value="s" :label="s.replace('x', ' × ')" /></el-select><span class="muted small">下次打开演示窗口时生效</span></div></div>
    <div class="field"><div class="l"><b>Chrome 的位置</b><p>一般不用改。</p></div><div class="c"><span class="selectable">{{ info?.path || '没有找到 Chrome，请先安装' }}</span><span class="muted">{{ info?.version }}</span><el-button size="small" @click="choose">选择…</el-button><button v-if="b.chromePath" class="link small" @click="set({ chromePath: '' }).then(look)">恢复自动查找</button></div></div>
    <div class="field"><div class="l"><b>演示窗口</b></div><div class="c"><el-button :loading="app.browser.launching" @click="attempt(() => api.openBrowser())">打开</el-button><el-button v-if="app.browser.connected && app.browser.mode === 'managed'" @click="attempt(() => api.closeBrowser())">关闭</el-button><span class="muted">{{ app.browser.connected ? app.browser.tab?.title || '已连接' : '' }}</span></div></div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Result } from '../../shared/api.ts';
import type { Settings } from '../../shared/settings.ts';
import { api, attempt } from '../lib/api.ts';
import { app, save } from '../lib/state.ts';
const SIZES = ['1280x720', '1440x810', '1600x900', '1920x1080'], b = computed(() => app.settings.browser), info = ref<Result<'chromeInfo'>>(null), steps = ref<string[]>([]);
const set = (p: Partial<Settings['browser']>) => attempt(() => save({ browser: { ...b.value, ...p } })), look = async () => { info.value = await api.chromeInfo(); }; void look();
const size = (v: string) => { const [width, height] = v.split('x').map(Number); void set({ width: width!, height: height! }); };
async function choose() { const p = await api.pickChrome(); if (p) { await set({ chromePath: p }); await look(); } }
async function setup() { const r = await attempt(() => api.setupExtension()); if (r) steps.value = r.steps; }
</script>
<style scoped>.w { width: 180px; } .col { display: grid !important; gap: 10px; } ol { display: grid; gap: 4px; counter-reset: a; } ol li { counter-increment: a; } ol li::before { content: counter(a) '. '; color: var(--sp-text-3); } .modes button { flex: 1; min-width: 240px; text-align: left; padding: 12px 14px; border: 1px solid var(--sp-border); border-radius: 10px; } .modes b, .modes span { display: block; } .modes span { font-size: 12.5px; color: var(--sp-text-3); } .modes .on { border-color: var(--sp-primary); background: var(--sp-primary-soft); }</style>
