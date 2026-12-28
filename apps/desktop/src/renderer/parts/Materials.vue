<template>
  <section class="panel">
    <header>
      <span class="grow">{{ staff ? '对接资料' : '资料与视频' }}</span>
      <el-button v-if="staff" :icon="Upload" :loading="busy === 'upload'" :disabled="!!busy" @click="upload">上传资料</el-button>
    </header>
    <p v-if="staff" class="hint muted small">上传后仅内部可见，发布后当前客户才能获取。支持文档、图片、MP4 和 ZIP，单个文件不超过 256 MB。</p>
    <div v-if="!items.length" class="blank muted">{{ staff ? '暂未上传资料' : '有新资料时会自动更新' }}</div>
    <ul>
      <li v-for="f in items" :key="f.id" class="row">
        <el-icon class="icon" :size="22"><VideoPlay v-if="/\.mp4$/i.test(f.name)" /><Document v-else /></el-icon>
        <div class="grow"><b class="ellipsis" :title="f.name">{{ f.name }}</b><div class="muted small">{{ bytes(f.size) }}　{{ when(f.updatedAt) }}</div></div>
        <span v-if="staff" class="tag" :class="{ ok: f.published }">{{ f.published ? '客户可见' : '仅内部' }}</span>
        <el-button v-if="staff" link type="primary" :disabled="!!busy" @click="publish(f)">{{ f.published ? '撤回' : '发布' }}</el-button>
        <el-button :icon="Download" :disabled="!!busy" :loading="busy === f.id" @click="download(f)">下载</el-button>
      </li>
    </ul>
  </section>
</template>
<script setup lang="ts">
import { Document, Download, Upload, VideoPlay } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { computed, ref } from 'vue';
import type { Material } from '../../shared/workspace.ts';
import { api, attempt, bytes, when } from '../lib/api.ts';

const props = defineProps<{ files: Material[]; customerId: string; customerName: string; staff?: boolean }>();
const emit = defineEmits<{ refresh: [] }>();
const busy = ref(''), items = computed(() => props.files.filter((m) => m.customerId === props.customerId && (props.staff || m.published)));
async function upload() {
  busy.value = 'upload';
  const ok = await attempt(() => api.uploadMaterial(props.customerId), (r) => r ? '资料已上传，仅内部可见' : '');
  busy.value = ''; if (ok) emit('refresh');
}
async function publish(f: Material) {
  const msg = f.published ? '撤回后停止新的下载授权。已经保存的副本仍可使用。' : '将“' + f.name + '”发布给“' + props.customerName + '”，请先检查内容中是否有内部或其他客户的信息。';
  if (!await ElMessageBox.confirm(msg, f.published ? '撤回资料' : '发布资料', { type: 'warning' }).then(() => true, () => false)) return;
  busy.value = 'publish';
  await attempt(() => api.publishMaterial(f.id, !f.published), f.published ? '已撤回' : '已发布'); busy.value = ''; emit('refresh');
}
async function download(f: Material) {
  busy.value = f.id; await attempt(() => api.downloadMaterial(f.id), (ok) => ok ? '已保存' : ''); busy.value = '';
}
</script>
<style scoped>
.hint { padding: 14px 20px 0; } li { padding: 14px 20px; border-bottom: 1px solid var(--sp-hairline); } li:last-child { border: 0; }
.icon { color: var(--sp-primary); margin-right: 4px; } b { display: block; font-weight: 550; } .blank { padding: 30px 20px; text-align: center; }
</style>
