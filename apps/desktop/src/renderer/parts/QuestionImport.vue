<template>
  <el-dropdown split-button trigger="click" :disabled="disabled || busy" @click="read" @command="blank"><span><el-icon><Upload /></el-icon> 从 Excel 导入</span><template #dropdown><el-dropdown-menu><el-dropdown-item command="blank">下载模板</el-dropdown-item></el-dropdown-menu></template></el-dropdown>
  <el-dialog :model-value="!!found" :title="found ? `“${found.file}”里读到 ${found.items.length} 个问题` : ''" width="720" append-to-body destroy-on-close @close="found = null">
    <template v-if="found">
      <div class="rows"><table><thead><tr><th>行</th><th>客户怎么问的</th><th v-if="!customerId">客户</th><th>当时怎么答</th></tr></thead><tbody><tr v-for="q in found.items.slice(0, 100)" :key="q.row + q.question"><td class="num">{{ q.row }}</td><td>{{ q.question }}</td><td v-if="!customerId">{{ q.customer || '不归到客户' }}</td><td>{{ q.answered || '—' }}</td></tr></tbody></table><p v-if="found.items.length > 100" class="muted small more">还有 {{ found.items.length - 100 }} 个没有列出来，会一起导入</p></div>
      <details v-if="found.skipped.length" open><summary>{{ found.skipped.length }} 行不会导入</summary><p v-for="s in found.skipped.slice(0, 200)" :key="s.row" class="small">第 {{ s.row }} 行：{{ s.why }}</p></details>
    </template>
    <template #footer><el-button @click="found = null">取消</el-button><el-button type="primary" :loading="busy" :disabled="!found?.items.length" @click="add">导入 {{ found?.items.length }} 个</el-button></template>
  </el-dialog>
</template>
<script setup lang="ts">
import { Upload } from '@element-plus/icons-vue';
import { ref } from 'vue';
import type { Result } from '../../shared/api.ts';
import { api, attempt } from '../lib/api.ts';

const props = defineProps<{ customerId?: string; disabled?: boolean }>(), emit = defineEmits<{ done: [] }>();
const found = ref<Result<'crmTable'>>(null), busy = ref(false);
async function read() { found.value = (await attempt(() => api.crmTable(props.customerId))) ?? null; }
async function blank() { await attempt(() => api.crmTableBlank(), (f) => f ? '模板已保存' : ''); }
async function add() {
  const items = found.value!.items; busy.value = true;
  const n = await attempt(() => api.crmAdd(items.map(({ row: _row, customer: _customer, ...q }) => q), 'excel'), (n) => n === items.length ? `导入了 ${n} 个，等负责人整理` : `导入了 ${n} 个，另外 ${items.length - n} 个以前导入过`); busy.value = false;
  if (n !== undefined) { found.value = null; emit('done'); }
}
</script>
<style scoped>
.rows { max-height: 46vh; overflow: auto; border: 1px solid var(--sp-border); border-radius: 9px; } table { width: 100%; border-collapse: collapse; font-size: 13px; } th, td { text-align: left; vertical-align: top; padding: 8px 11px; border-bottom: 1px solid var(--sp-hairline); overflow-wrap: anywhere; } th { position: sticky; top: 0; background: var(--sp-surface-2); font-weight: 600; white-space: nowrap; }
.more { padding: 9px 12px; } details { margin-top: 13px; padding: 10px 14px; border-radius: 9px; background: var(--sp-warn-soft); color: var(--sp-warn-ink); max-height: 150px; overflow: auto; } summary { cursor: pointer; font-weight: 600; } .el-dropdown { flex: none; } .el-dropdown :deep(.el-button-group) { display: flex; } .el-dropdown :deep(.el-icon) { vertical-align: -2px; }
</style>
