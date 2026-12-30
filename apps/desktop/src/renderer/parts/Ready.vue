<template>
  <!-- Whether this visit is prepared, at a glance. Nothing here stands in the way of a demo by hand. -->
  <ul class="ready" aria-label="准备情况">
    <li v-for="x in items" :key="x.name" :class="{ lacks: !x.ok }">
      <i class="dot" :class="x.ok ? 'ok' : 'warn'" />
      <div><b>{{ x.name }}</b><button v-if="x.fix" class="link" @click="x.fix[1]()">{{ x.fix[0] }}</button><span class="ellipsis" :title="x.say">{{ x.say }}</span></div>
    </li>
  </ul>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { api, attempt } from '../lib/api.ts';
import { room } from '../lib/meeting-room.ts';
import { resources, updateKnowledge } from '../lib/resources.ts';
import { activeAnswer, app } from '../lib/state.ts';

const props = defineProps<{ pack: string }>(), emit = defineEmits<{ answers: [] }>();
interface Item { name: string; ok: boolean; say: string; fix?: [string, () => void] }
const chrome = ref<boolean>(), mic = ref(true);
async function look() {
  chrome.value = (await api.browserSetup().catch(() => null))?.chrome;
  mic.value = await navigator.mediaDevices.enumerateDevices().then((d) => d.some((x) => x.kind === 'audioinput'), () => true);
}
const page = computed<Item>(() => chrome.value === false
  ? { name: '演示窗口', ok: false, say: '没装 Chrome', fix: ['去下载', () => void attempt(() => api.getChrome())] }
  : { name: '演示窗口', ok: true, say: app.browser.connected ? '已打开' : '用到时自动打开' });
const speech = computed<Item>(() => {
  const name = '语音识别';
  if (!room.known) return { name, ok: true, say: '正在查看…' };
  if (!room.installed) return { name, ok: false, say: '没有模型，只能补录', fix: ['下载', () => { resources.open = true; }] };
  return mic.value ? { name, ok: true, say: '本机识别' } : { name, ok: false, say: '没找到麦克风', fix: ['再看一次', () => void look()] };
});
const answers = computed<Item>(() => ({ name: '实时问答', ok: !!activeAnswer.value, say: activeAnswer.value || '只用本机资料', fix: [activeAnswer.value ? '更换' : '配置', () => emit('answers')] }));
const help = computed<Item>(() => {
  const name = '自动辅助';
  if (!room.asked) return { name, ok: true, say: '正在查看…' };
  return room.judge.by === 'none' ? { name, ok: false, say: '只提示标准答案' } : { name, ok: true, say: '开会时可打开' };
});
const knowledge = computed<Item>(() => {
  const name = '产品资料', r = resources.releases.find((x) => x.pack === props.pack);
  if (!app.packs.some((p) => p.id === props.pack && !p.error)) return { name, ok: false, say: '没装这个产品的资料' };
  if (resources.error) return { name, ok: false, say: '没更新成，先用现有的', fix: ['再试', () => void updateKnowledge()] };
  return { name, ok: true, say: r ? r.version + ' 版 · ' + r.documents + ' 份' : '随程序自带' };
});
const items = computed(() => [page.value, speech.value, answers.value, help.value, knowledge.value]);
onMounted(look); watch(() => app.browser.connected, look);
</script>
<style scoped>
.ready { display:grid; grid-template-columns:repeat(auto-fit,minmax(112px,1fr)); overflow:hidden; border-top:1px solid var(--sp-hairline); }
li { display:flex; gap:9px; padding:11px 8px 11px 18px; min-width:0; } li + li { box-shadow:-1px 0 var(--sp-hairline); padding-left:14px; }
.dot { margin-top:6px; } li > div { min-width:0; flex:1; line-height:1.5; }
b { font-weight:600; font-size:13px; margin-right:8px; } .link { font-size:12.5px; }
span { display:block; font-size:12.5px; color:var(--sp-text-3); } .lacks span { color:var(--sp-warn-ink); }
</style>
