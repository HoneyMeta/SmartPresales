<template>
  <section class="panel" :class="{ over }" @dragover.prevent="over = !customer.archived" @dragleave.self="over = false" @drop.prevent="drop">
    <header>
      <div class="kinds"><button v-for="k in kinds" :key="k.id" :class="{ on: kind === k.id }" @click="kind = k.id">{{ k.name }}<i class="num">{{ k.n }}</i></button></div><span class="grow" />
      <el-dropdown split-button type="primary" trigger="click" :disabled="!!busy || customer.archived" @click="upload(target)" @command="upload">
        <span><el-icon><Upload /></el-icon> 上传{{ target === 'other' ? '资料' : '到' + CATEGORY[target] }}</span>
        <template #dropdown><el-dropdown-menu><el-dropdown-item v-for="(name, id) in CATEGORY" :key="id" :command="id">{{ name }}</el-dropdown-item></el-dropdown-menu></template>
      </el-dropdown>
    </header>
    <p v-if="over" class="dropzone">松开鼠标，上传到“{{ customer.name }}”{{ target === 'other' ? '' : ' · ' + CATEGORY[target] }}</p>
    <p v-else class="hint muted small">负责人和协作员工都能上传、下载。可以把文件拖进来。支持文档、图片、MP4 和 ZIP，单个不超过 256 MB。</p>
    <div v-if="!shown.length" class="empty"><h3>{{ files.length ? '这一类还没有资料' : '还没有资料' }}</h3><p>客户给的图纸、流程、表格，我们发出的方案和报价，都放在这里。</p></div>
    <ul>
      <li v-for="f in shown" :key="f.id">
        <el-icon class="icon" :size="22"><VideoPlay v-if="/\.mp4$/i.test(f.name)" /><Picture v-else-if="/\.(png|jpe?g|webp)$/i.test(f.name)" /><Document v-else /></el-icon>
        <div class="grow"><b class="ellipsis" :title="f.name">{{ f.name }}</b><p class="muted small">{{ bytes(f.size) }}　{{ when(f.updatedAt) }}　{{ f.by }}<span v-if="f.note" class="note">{{ f.note }}</span></p></div>
        <span class="tag">{{ CATEGORY[f.category] }}</span><span v-if="f.published" class="tag ok" title="试用账号能下载">客户可见</span>
        <el-button :icon="Download" :disabled="!!busy" :loading="busy === f.id" @click="download(f)">下载</el-button>
        <el-dropdown v-if="f.mine" trigger="click" @command="(c: string) => act(c, f)"><button class="ghost" title="更多" :disabled="!!busy"><el-icon><MoreFilled /></el-icon></button>
          <template #dropdown><el-dropdown-menu><el-dropdown-item command="edit">改类别和备注</el-dropdown-item><el-dropdown-item v-if="customer.access === 'manage' && (customer.trials || f.published)" command="publish">{{ f.published ? '不再给客户看' : '发布给客户' }}</el-dropdown-item><el-dropdown-item command="delete" divided>删除</el-dropdown-item></el-dropdown-menu></template>
        </el-dropdown>
      </li>
    </ul>
    <el-dialog :model-value="!!edited" title="类别和备注" width="440" append-to-body @close="edited = null">
      <el-form v-if="edited" label-position="top" @submit.prevent="saveMark"><el-form-item label="类别"><el-radio-group v-model="edited.category"><el-radio v-for="(name, id) in CATEGORY" :key="id" :value="id">{{ name }}</el-radio></el-radio-group></el-form-item><el-form-item label="备注"><el-input v-model="edited.note" maxlength="200" placeholder="比如：第二版，改了付款方式" /></el-form-item></el-form>
      <template #footer><el-button @click="edited = null">取消</el-button><el-button type="primary" @click="saveMark">保存</el-button></template>
    </el-dialog>
  </section>
</template>
<script setup lang="ts">
import { Document, Download, MoreFilled, Picture, Upload, VideoPlay } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { computed, ref } from 'vue';
import { CATEGORY, type Category, type CrmCustomer, type CrmFile } from '../../shared/crm.ts';
import { api, attempt, bridge, bytes, when } from '../lib/api.ts';

const props = defineProps<{ files: CrmFile[]; customer: CrmCustomer }>(), emit = defineEmits<{ refresh: [] }>();
const kind = ref<Category | ''>(''), busy = ref(''), over = ref(false), edited = ref<{ id: string; category: Category; note: string } | null>(null);
const target = computed<Category>(() => kind.value || 'other'), shown = computed(() => props.files.filter((f) => !kind.value || f.category === kind.value));
const kinds = computed(() => [{ id: '' as const, name: '全部', n: props.files.length }, ...(Object.keys(CATEGORY) as Category[]).map((id) => ({ id, name: CATEGORY[id], n: props.files.filter((f) => f.category === id).length }))]);
async function send(category: Category, paths?: string[]) {
  if (busy.value || props.customer.archived) return;
  busy.value = 'upload';
  const r = await attempt(() => api.crmUpload(props.customer.id, category, paths), (v) => v?.done ? `上传了 ${v.done} 个文件` : ''); busy.value = '';
  if (r?.failed.length) void ElMessageBox.alert(r.failed.map((f) => `${f.name}：${f.why}`).join('\n'), `${r.failed.length} 个文件没有上传`, { type: 'warning', customStyle: { whiteSpace: 'pre-line' } }).catch(() => {});
  if (r?.done) emit('refresh');
}
const upload = (c: Category) => send(c);
function drop(e: DragEvent) { over.value = false; const p = [...(e.dataTransfer?.files ?? [])].map((f) => bridge.pathOf(f)).filter(Boolean); if (p.length) void send(target.value, p); }
async function download(f: CrmFile) { busy.value = f.id; await attempt(() => api.crmDownload(props.customer.id, f.id), (ok) => ok ? '已保存' : ''); busy.value = ''; }
async function act(what: string, f: CrmFile) {
  if (what === 'edit') { edited.value = { id: f.id, category: f.category, note: f.note }; return; }
  const ask = what === 'delete' ? ['删除后不能恢复。已经下载的副本不受影响。', `删除“${f.name}”`, '删除'] : f.published ? ['试用账号不再能下载，已经保存的副本不受影响。', '不再给客户看', '确定'] : [`“${props.customer.name}”的试用账号都能下载“${f.name}”。请先检查里面有没有内部信息或其他客户的信息。`, '发布给客户', '发布'];
  if (!await ElMessageBox.confirm(ask[0]!, ask[1]!, { type: 'warning', confirmButtonText: ask[2] }).then(() => true, () => false)) return;
  busy.value = 'act'; await attempt(() => what === 'delete' ? api.crmFileDelete(f.id) : api.publishMaterial(f.id, !f.published), what === 'delete' ? '已删除' : f.published ? '客户看不到了' : '已发布'); busy.value = ''; emit('refresh');
}
async function saveMark() { const e = edited.value!; if (await attempt(async () => { await api.crmFileEdit(e.id, { category: e.category, note: e.note.trim() }); return true; }, '已保存')) { edited.value = null; emit('refresh'); } }
</script>
<style scoped>
.panel.over { border-color: var(--sp-cyan); } header { flex-wrap: wrap; }
.kinds { display: flex; flex-wrap: wrap; gap: 4px; } .kinds button { padding: 4px 10px; border-radius: 8px; font-weight: 500; font-size: 13px; color: var(--sp-text-2); } .kinds button:hover { background: var(--sp-surface-3); } .kinds .on { background: var(--sp-primary-soft); color: var(--sp-primary); } .kinds i { font-style: normal; margin-left: 5px; font-size: 12px; color: var(--sp-text-3); }
.hint { padding: 13px 20px 4px; } .dropzone { margin: 12px 16px 4px; padding: 20px; text-align: center; border: 2px dashed var(--sp-cyan); border-radius: 12px; color: var(--sp-primary); background: var(--sp-primary-soft); }
li { display: flex; align-items: center; gap: 10px; padding: 12px 20px; border-bottom: 1px solid var(--sp-hairline); } li:last-child { border: 0; } .icon { color: var(--sp-primary); flex: none; } b { display: block; font-weight: 550; } li p { overflow-wrap: anywhere; } .note { margin-left: 12px; color: var(--sp-text-2); }
.tag { flex: none; } .ghost { padding: 0 6px; } .el-dropdown :deep(.el-icon) { vertical-align: -2px; }
</style>
