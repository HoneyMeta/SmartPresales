<template>
  <!-- What customers said, with what can be done about it. For those who work with the customer; everybody else gets the written answers only. -->
  <div class="asked">
    <article v-for="q in items" :key="q.id">
      <div class="grow">
        <b class="selectable">{{ q.question }}</b>
        <p v-if="q.answered" class="selectable answered"><span>当时怎么答</span>{{ q.answered }}</p>
        <p v-if="q.std && q.std !== q.question" class="selectable answered"><span>标准问法</span>{{ q.std }}</p>
        <p v-if="q.answer" class="selectable answered"><span>建议答法</span>{{ q.answer }}</p>
        <p class="muted small meta"><template v-if="named">{{ q.customer || '不属于哪个客户' }}　</template>{{ day(q.askedAt!) }}　{{ SOURCE[q.source!] ?? '' }}　{{ q.by }}<template v-if="q.pack">　{{ packName(q.pack) }}</template><template v-if="q.topic">　{{ q.topic }}</template></p>
      </div>
      <div class="side"><span class="tag" :class="{ ok: q.status === 'ready', warn: q.status === 'new' }">{{ STATUS[q.status] }}</span>
        <div class="row"><el-button v-if="q.manage" size="small" :type="q.status === 'new' ? 'primary' : ''" @click="review = q">{{ q.status === 'new' ? '整理' : '再改' }}</el-button>
          <el-dropdown v-if="q.edit" trigger="click" @command="(c: string) => act(c, q)"><button class="ghost" title="更多"><el-icon><MoreFilled /></el-icon></button><template #dropdown><el-dropdown-menu><el-dropdown-item command="edit">改原话</el-dropdown-item><el-dropdown-item command="delete" divided>删除</el-dropdown-item></el-dropdown-menu></template></el-dropdown></div></div>
    </article>
    <QuestionReview :q="review" :topics="topics" @close="review = null" @done="review = null; emit('refresh')" />
    <QuestionForm :q="edited" :topics="topics" @close="edited = null" @done="edited = null; emit('refresh')" />
  </div>
</template>
<script setup lang="ts">
import { MoreFilled } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { ref } from 'vue';
import { STATUS, type CrmQuestion } from '../../shared/crm.ts';
import { api, attempt } from '../lib/api.ts';
import { day, packName } from '../lib/crm.ts';
import QuestionForm from './QuestionForm.vue';
import QuestionReview from './QuestionReview.vue';

defineProps<{ items: CrmQuestion[]; topics: string[]; /** several customers are mixed */ named?: boolean }>(); const emit = defineEmits<{ refresh: [] }>();
const SOURCE: Record<string, string> = { meeting: '会议', demo: '演示', excel: '表格导入', manual: '手工加的' };
const review = ref<CrmQuestion | null>(null), edited = ref<CrmQuestion | null>(null);
async function act(what: string, q: CrmQuestion) {
  if (what === 'edit') { edited.value = q; return; }
  if (!await ElMessageBox.confirm(q.status === 'ready' ? '大家正在学这一条，删掉以后都看不到了。' : '删除后不能恢复。', '删除问题', { type: 'warning', confirmButtonText: '删除' }).then(() => true, () => false)) return;
  await attempt(() => api.crmQuestionDelete(q.id), '已删除'); emit('refresh');
}
</script>
<style scoped>
article { display: flex; gap: 18px; padding: 15px 20px; border-bottom: 1px solid var(--sp-hairline); } article:last-of-type { border: 0; } b { font-weight: 600; font-size: 14.5px; overflow-wrap: anywhere; white-space: pre-wrap; }
.answered { margin-top: 5px; color: var(--sp-text-2); white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.7; } .answered span { margin-right: 9px; font-size: 12.5px; color: var(--sp-text-3); } .meta { margin-top: 6px; }
.side { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 9px; } .side .row { gap: 4px; } .ghost { padding: 0 6px; }
</style>
