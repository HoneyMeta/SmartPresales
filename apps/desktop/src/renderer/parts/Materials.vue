<template>
  <section class="panel">
    <header>资料与视频</header>
    <div v-if="!items.length" class="blank muted">有新资料时会自动更新</div>
    <ul>
      <li v-for="f in items" :key="f.id" class="row">
        <el-icon class="icon" :size="22"><VideoPlay v-if="/\.mp4$/i.test(f.name)" /><Document v-else /></el-icon>
        <div class="grow"><b class="ellipsis" :title="f.name">{{ f.name }}</b><div class="muted small">{{ bytes(f.size) }}　{{ when(f.updatedAt) }}</div></div>
        <el-button :icon="Download" :disabled="!!busy" :loading="busy === f.id" @click="download(f)">下载</el-button>
      </li>
    </ul>
  </section>
</template>
<script setup lang="ts">
import { Document, Download, VideoPlay } from '@element-plus/icons-vue';
import { computed, ref } from 'vue';
import type { Material } from '../../shared/workspace.ts';
import { api, attempt, bytes, when } from '../lib/api.ts';

const props = defineProps<{ files: Material[]; customerId: string }>();
const busy = ref(''), items = computed(() => props.files.filter((m) => m.customerId === props.customerId && m.published));
async function download(f: Material) {
  busy.value = f.id; await attempt(() => api.downloadMaterial(f.id), (ok) => ok ? '已保存' : ''); busy.value = '';
}
</script>
<style scoped>
li { padding: 14px 20px; border-bottom: 1px solid var(--sp-hairline); } li:last-child { border: 0; }
.icon { color: var(--sp-primary); margin-right: 4px; } b { display: block; font-weight: 550; } .blank { padding: 30px 20px; text-align: center; }
</style>
