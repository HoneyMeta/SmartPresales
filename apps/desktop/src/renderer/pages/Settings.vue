<template>
  <div class="page">
    <div class="page-head"><div class="grow"><h1>设置</h1></div></div>
    <div class="body">
      <nav aria-label="设置分类"><button v-for="t in tabs" :key="t.id" :class="{ on: tab === t.id }" @click="nav.arg = t.id">{{ t.title }}</button></nav>
      <div class="content"><component :is="cur.view" :key="cur.id" :arg="arg" /></div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { app, nav } from '../lib/state.ts';
import About from '../settings/About.vue';
import Browser from '../settings/Browser.vue';
import General from '../settings/General.vue';
import Models from '../settings/Models.vue';
import Offline from '../settings/Offline.vue';
import Packs from '../settings/Packs.vue';
import Team from '../settings/Team.vue';
import Uses from '../settings/Uses.vue';
import Voice from '../settings/Voice.vue';

const TABS = [{ id: 'models', title: '模型服务', view: Models }, { id: 'uses', title: '用途分配', view: Uses }, { id: 'voice', title: '语音', view: Voice }, { id: 'offline', title: '离线模型', view: Offline }, { id: 'packs', title: '产品包', view: Packs }, { id: 'browser', title: '浏览器', view: Browser }, { id: 'general', title: '演示与快捷键', view: General }, { id: 'team', title: '团队账号', view: Team }, { id: 'about', title: '关于', view: About }];
const tabs = computed(() => app.selected ? TABS.filter(t => !['packs', 'browser'].includes(t.id)) : TABS);
const arg = computed(() => nav.arg.split(':')[1] ?? ''), cur = computed(() => tabs.value.find((t) => t.id === nav.arg.split(':')[0]) ?? tabs.value[0]!);
const tab = computed(() => cur.value.id);
</script>
<style scoped>
.body { flex: 1; min-height: 0; display: grid; grid-template-columns: 148px minmax(0, 1fr); gap: 20px; padding: 0 28px 18px; } nav { display: grid; align-content: start; gap: 2px; } nav button { height: 36px; padding: 0 12px; text-align: left; border-radius: 8px; color: var(--sp-text-2); } nav button:hover { background: var(--sp-surface-3); } nav .on { background: var(--sp-surface); color: var(--sp-primary); font-weight: 600; box-shadow: var(--sp-e1); }
.content { min-height: 0; overflow: auto; } .content > * { min-height: 100%; }
.body {grid-template-columns:166px minmax(0,1fr);gap:17px;}
nav {background:var(--sp-surface);align-self:start;padding:9px;border:1px solid var(--sp-border);border-radius:12px;}
nav button {font-size:13.5px;height:39px;}
nav .on {background:var(--sp-primary-soft);box-shadow:inset 2px 0 var(--sp-primary);}
@media(max-height:750px){nav button{height:33px;}}
</style>
