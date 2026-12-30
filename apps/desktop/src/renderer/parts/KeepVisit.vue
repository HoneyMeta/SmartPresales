<template>
  <!-- From this computer into the customer's file: the minutes and the ticked questions. The words of the meeting only when somebody ticks that too, the recording never. -->
  <el-dialog :model-value="!!keeping.draft" title="存到客户档案" width="720" top="5vh" append-to-body destroy-on-close :close-on-click-modal="false" @close="keeping.draft = null">
    <el-form v-if="keeping.draft" label-position="top" @submit.prevent>
      <div class="two">
        <el-form-item label="客户" required><el-select v-model="customer" :empty-values="['', null, undefined]" filterable placeholder="选择客户" :loading="!list" no-data-text="还没有客户，先到客户工作台新建"><el-option v-for="c in list ?? []" :key="c.id" :value="c.id" :label="c.name" /></el-select></el-form-item>
        <el-form-item label="标题" required><el-input v-model="form.title" maxlength="200" /></el-form-item>
      </div>
      <el-form-item label="纪要"><el-input v-model="form.summary" type="textarea" maxlength="20000" :autosize="{ minRows: 4, maxRows: 10 }" placeholder="客户关心什么、说定了什么、下一步谁来做。可以先在记录里点“生成小结”，再回来存" /></el-form-item>
      <div class="head"><b>收进问题库</b><span class="muted small">勾选客户真正问过的，可以改字</span><span class="grow" /><button v-if="form.questions.length > 1" type="button" class="link small" @click="all">{{ form.questions.every((q) => q.picked) ? '都不选' : '全选' }}</button></div>
      <p v-if="!form.questions.length" class="muted small none">这次没有认出客户的提问。以后想起来，可以在客户的“历史问题”里补。</p>
      <ul><li v-for="(q, i) in form.questions" :key="i" :class="{ off: !q.picked }"><el-checkbox v-model="q.picked" :aria-label="q.question" /><div class="grow"><el-input v-model="q.question" type="textarea" autosize maxlength="2000" /><el-input v-if="q.picked" v-model="q.answered" type="textarea" autosize maxlength="5000" placeholder="当时怎么答的，没答上来就空着" class="answered" /></div></li></ul>
      <el-checkbox v-if="keeping.draft.transcript" v-model="whole" class="whole">同时存转写全文（能看这个客户的员工都能看到参会人的原话）</el-checkbox>
      <p class="muted small">存到团队服务，负责人、协作员工和管理员能看。{{ keeping.draft.kind === 'meeting' ? '录音和录屏留在这台电脑，不上传。' : '' }}再存一次会替换上次存的纪要。</p>
    </el-form>
    <template #footer><el-button @click="keeping.draft = null">取消</el-button><el-button type="primary" :loading="busy" :disabled="!customer || !form.title.trim()" @click="save">存到客户档案{{ picked.length ? `，收 ${picked.length} 个问题` : '' }}</el-button></template>
  </el-dialog>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import type { CrmCustomer, Draft } from '../../shared/crm.ts';
import { api, attempt } from '../lib/api.ts';
import { keeping, noteKept } from '../lib/crm.ts';
import { app } from '../lib/state.ts';

const list = ref<CrmCustomer[] | null>(null), customer = ref(''), whole = ref(false), busy = ref(false), form = reactive({ title: '', summary: '', questions: [] as Draft['questions'] });
const picked = computed(() => form.questions.filter((q) => q.picked && q.question.trim()));
watch(() => keeping.draft, async (d) => {
  if (!d) return;
  list.value = null; customer.value = ''; whole.value = false; Object.assign(form, { title: d.title, summary: d.summary, questions: d.questions.map((q) => ({ ...q })) });
  // whose site is open now, or whose name the record carries
  const [all, w] = await Promise.all([attempt(() => api.crm()), app.selected ? api.workspace().catch(() => null) : null]); if (keeping.draft !== d) return;
  list.value = (all ?? []).filter((c) => !c.archived);
  const own = w?.customers.find((c) => c.id === app.selected?.customerId)?.crm, same = d.customer ? list.value.filter((c) => c.name === d.customer) : [];
  if (!customer.value) customer.value = same.length === 1 ? same[0]!.id : list.value.some((c) => c.id === own) ? own! : '';
});
const all = () => { const on = !form.questions.every((q) => q.picked); for (const q of form.questions) q.picked = on; };
async function save() {
  const d = keeping.draft!, to = list.value!.find((c) => c.id === customer.value)!; busy.value = true;
  const r = await attempt(() => api.crmVisit(to.id, { ref: d.ref, kind: d.kind, title: form.title.trim(), startedAt: d.startedAt, duration: d.duration, summary: form.summary.trim(), ...(whole.value && d.transcript ? { transcript: d.transcript } : {}),
    questions: picked.value.map(({ picked: _picked, ...q }) => ({ ...q, question: q.question.trim(), answered: q.answered.trim(), pack: q.pack || d.pack })) }), (v) => `已存到“${to.name}”${v.added ? `，${v.added} 个问题等负责人整理` : ''}`); busy.value = false;
  if (r) { noteKept(d.ref, to.name); keeping.draft = null; }
}
</script>
<style scoped>
.two { display: grid; grid-template-columns: 1fr 1.35fr; gap: 14px; } .head { display: flex; align-items: baseline; gap: 10px; } .head b { font-weight: 600; } .none { margin: 6px 0 12px; }
ul { max-height: 34vh; overflow: auto; margin: 8px 0 12px; padding-right: 4px; } li { display: flex; align-items: flex-start; gap: 10px; padding: 7px 0; } li + li { border-top: 1px solid var(--sp-hairline); } li :deep(.el-checkbox) { height: 31px; } .off :deep(textarea) { color: var(--sp-text-3); } .answered { margin-top: 6px; } .answered :deep(textarea) { font-size: 13px; background: var(--sp-surface-2); } .whole { height: auto; margin-bottom: 9px; white-space: normal; }
</style>
