<template>
  <section class="panel">
    <header><span class="grow">会议和演示</span><el-button v-if="!customer.archived" :icon="Microphone" @click="go('meeting')">去会议助理</el-button></header>
    <div v-if="!visits.length" class="empty"><h3>还没有会议和演示</h3><p>会开完，在会议助理的“会议记录”里点“存到客户档案”；演示的在“记录”里存。只存纪要和勾选的问题，录音留在本机。</p></div>
    <article v-for="v in visits" :key="v.id">
      <div class="row"><el-icon :size="19"><component :is="v.kind === 'demo' ? VideoPlay : ChatLineRound" /></el-icon><div class="grow"><b class="ellipsis">{{ v.title }}</b><p class="muted small">{{ v.kind === 'demo' ? '演示' : '会议' }}　{{ when(v.startedAt) }}　{{ Math.max(1, Math.round(v.duration / 60_000)) }} 分钟　{{ v.by }} 保存</p></div>
        <el-button v-if="v.transcript" size="small" :loading="busy === v.id" @click="read(v)">看转写全文</el-button><button v-if="v.mine" class="ghost" title="从客户档案里删除" @click="remove(v)"><el-icon><Delete /></el-icon></button></div>
      <p v-if="v.summary" class="summary selectable">{{ v.summary }}</p><p v-else class="muted small summary">没有写纪要</p>
    </article>
    <el-drawer v-model="open" :title="title" size="min(720px, 85%)" append-to-body destroy-on-close><p class="full selectable">{{ text }}</p></el-drawer>
  </section>
</template>
<script setup lang="ts">
import { ChatLineRound, Delete, Microphone, VideoPlay } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { ref } from 'vue';
import type { CrmCustomer, CrmVisit } from '../../shared/crm.ts';
import { api, attempt, when } from '../lib/api.ts';
import { go } from '../lib/state.ts';

defineProps<{ visits: CrmVisit[]; customer: CrmCustomer }>(); const emit = defineEmits<{ refresh: [] }>();
const busy = ref(''), open = ref(false), title = ref(''), text = ref('');
async function read(v: CrmVisit) { busy.value = v.id; const r = await attempt(() => api.crmVisitRead(v.id)); busy.value = ''; if (r) { title.value = v.title; text.value = r.transcript ?? ''; open.value = true; } }
async function remove(v: CrmVisit) {
  if (!await ElMessageBox.confirm('只删客户档案里的这一份。本机的会议记录、已经收进问题库的问题都还在。', `删除“${v.title}”`, { type: 'warning', confirmButtonText: '删除' }).then(() => true, () => false)) return;
  await attempt(() => api.crmVisitDelete(v.id), '已删除'); emit('refresh');
}
</script>
<style scoped>
article { padding: 15px 20px; border-bottom: 1px solid var(--sp-hairline); } article:last-of-type { border: 0; } article .el-icon { color: var(--sp-primary); flex: none; } b { display: block; font-weight: 600; }
.summary { margin: 9px 0 0 29px; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.75; color: var(--sp-text-2); } .full { white-space: pre-wrap; line-height: 1.95; overflow-wrap: anywhere; }
</style>
