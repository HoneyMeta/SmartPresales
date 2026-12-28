<template>
  <div class="body">
    <template v-if="['available', 'downloading', 'ready'].includes(u.phase)">
      <pre v-if="u.notes" class="notes selectable">{{ u.notes }}</pre>
      <el-progress v-if="u.phase === 'downloading'" :percentage="percent" :stroke-width="8" />
      <p v-if="u.error" class="bad small" role="alert">{{ u.error }}</p>
      <p v-if="busy && u.phase === 'ready'" class="muted small">正在演示或开会，结束以后再安装。</p>
      <div class="row">
        <el-button v-if="u.phase === 'available'" type="primary" @click="attempt(() => api.updateGet())">{{ u.manual ? '用浏览器下载' : '下载更新' }}<template v-if="u.bytes">（{{ size }}）</template></el-button>
        <el-button v-if="u.phase === 'ready'" type="primary" :loading="going" :disabled="busy" @click="install">重启并更新</el-button>
        <span class="muted small">{{ tip }}</span>
      </div>
    </template>
    <p v-else class="muted">已经是最新版本。</p>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { api, attempt } from '../lib/api.ts';
import { app } from '../lib/state.ts';
const u = computed(() => app.update), going = ref(false);
const percent = computed(() => (u.value.bytes ? Math.min(100, Math.floor((u.value.done / u.value.bytes) * 100)) : 0)), size = computed(() => `${Math.round(u.value.bytes / 1048576)} MB`);
const busy = computed(() => !!app.meeting || !['idle', 'finished', 'error'].includes(app.player.phase));
const tip = computed(() => (u.value.phase === 'ready' ? '大约一分钟，装好后自动打开。设置和记录都会保留。' : u.value.phase === 'downloading' ? '可以继续用，下载好了会提示。' : u.value.manual ? '这是免安装版，下载后解压到新文件夹即可，设置和记录会保留。' : '下载好以后由你决定什么时候安装。'));
async function install() { going.value = true; const ok = await attempt(async () => { await api.updateInstall(); return true; }); if (!ok) going.value = false; }
</script>
<style scoped>
.body { display: grid; gap: 14px; } .notes { margin: 0; max-height: 300px; overflow: auto; white-space: pre-wrap; font: inherit; line-height: 1.7; } .bad { color: var(--el-color-danger); margin: 0; }
.row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
</style>
