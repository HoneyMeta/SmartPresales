<template>
  <div class="panel panel-body">
    <p class="muted" style="margin-bottom: 6px">下载后在这台电脑上运行，不联网、不花钱，资料也不会传出去。国内从魔搭下载，下完会核对文件。</p>
    <div v-for="m in models" :key="m.id" class="field"><div class="l"><b>{{ m.name }}</b><p>{{ m.note }}</p></div>
      <div class="c"><template v-if="job(m.id)"><el-progress class="bar" :percentage="job(m.id)!.total ? Math.floor((job(m.id)!.done / job(m.id)!.total) * 100) : 0" /><span class="muted small num">{{ job(m.id)!.detail }}</span><el-button size="small" @click="api.cancelTask('model:' + m.id)">取消</el-button></template>
        <template v-else-if="m.installed"><span class="tag ok">已下载</span><span class="muted small">{{ bytes(m.bytes) }}，{{ m.license }}</span><button class="link small" @click="attempt(() => api.removeModel(m.id), '已删除').then(load)">删除</button></template>
        <template v-else><el-button type="primary" plain @click="get(m.id)">下载 {{ bytes(m.bytes) }}</el-button><span v-if="m.recommended" class="tag pri">建议下载</span><span class="muted small">{{ m.license }}</span></template></div></div>
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import type { Result } from '../../shared/api.ts';
import { api, attempt, bytes } from '../lib/api.ts';
import { app } from '../lib/state.ts';
const models = ref<Result<'models'>>([]), job = (id: string) => app.tasks.find((t) => t.id === 'model:' + id);
const load = async () => { models.value = await api.models(); };
void load();
const get = async (id: string) => { await attempt(() => api.downloadModel(id), '下载完成'); await load(); };
</script>
<style scoped>.bar { width: 260px; }</style>
