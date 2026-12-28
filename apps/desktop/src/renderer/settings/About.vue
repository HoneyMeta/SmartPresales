<template>
  <div class="panel panel-body">
    <div class="top"><BrandMark :size="64" /><div><h2>蜂元售前智能体</h2><p class="muted">SmartPresales {{ app.version }}，开源软件，AGPL-3.0 许可</p><p><a href="#" @click.prevent="api.openExternal('https://github.com/HoneyMeta/SmartPresales')">源代码和使用手册</a></p></div></div>
    <div v-if="u.phase !== 'off'" class="field"><div class="l"><b>版本更新</b><p>{{ status }}</p></div><div class="c col"><UpdateBody v-if="['available', 'downloading', 'ready'].includes(u.phase)" /><el-button v-else size="small" :loading="u.phase === 'checking'" @click="attempt(() => api.updateCheck())">检查更新</el-button><el-checkbox :model-value="app.settings.updates.auto" @update:model-value="(v: any) => attempt(() => save({ updates: { auto: !!v } }))">自动检查新版本</el-checkbox></div></div>
    <div class="field"><div class="l"><b>数据位置</b><p>设置、产品包、知识库、演示记录都在这里，备份这个文件夹即可。</p></div><div class="c"><span class="selectable">{{ app.dataDir }}</span><el-button size="small" @click="api.openFolder('data')">打开</el-button></div></div>
    <div class="field"><div class="l"><b>运行日志</b><p>反馈问题时附上。日志里不含 API Key 和密码。</p></div><div class="c"><el-button size="small" @click="api.openFolder('logs')">打开文件夹</el-button></div></div>
    <div class="field"><div class="l"><b>隐私</b></div><div class="c"><p class="muted">程序不收集使用数据。只有你配置的模型和语音服务会收到要处理的文字，用离线模型时什么都不会发出去。<template v-if="u.phase !== 'off'">自动检查新版本时只读取一个公开的版本文件，不带账号和电脑信息，可以关掉。</template><template v-if="app.team.user">登录了团队账号时，演示记录会同步到 {{ app.team.url }}。</template></p></div></div>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { api, attempt, when } from '../lib/api.ts';
import { app, save } from '../lib/state.ts';
import BrandMark from '../parts/BrandMark.vue';
import UpdateBody from '../parts/UpdateBody.vue';
const u = computed(() => app.update);
const status = computed(() => {
  const v = u.value; if (v.phase === 'error') return v.error;
  if (['available', 'downloading', 'ready'].includes(v.phase)) return `新版本 ${v.version}，现在用的是 ${app.version}`;
  return v.phase === 'checking' ? '正在检查' : v.checkedAt ? `已经是最新版本，${when(v.checkedAt)}检查` : '还没有检查过';
});
</script>
<style scoped>.top { display: flex; gap: 18px; align-items: center; padding: 8px 0 18px; border-bottom: 1px solid var(--sp-hairline); } h2 { font-size: 20px; }</style>
