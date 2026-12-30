<template>
  <!-- The words of the customer: written down anew, or corrected. -->
  <el-dialog :model-value="!!q" :title="q?.id ? '改原话' : '加一个客户问题'" width="560" append-to-body destroy-on-close :close-on-click-modal="false" @close="emit('close')">
    <el-form label-position="top" @submit.prevent>
      <el-form-item v-if="customers" label="客户"><el-select v-model="form.customerId" :empty-values="['', null, undefined]" :value-on-clear="() => ''" filterable clearable placeholder="不选就不归到哪个客户"><el-option v-for="c in customers" :key="c.id" :value="c.id" :label="c.name" /></el-select></el-form-item>
      <el-form-item label="客户怎么问的" required><el-input v-model="form.question" type="textarea" maxlength="2000" :autosize="{ minRows: 2, maxRows: 8 }" placeholder="尽量写原话" /></el-form-item>
      <el-form-item label="当时怎么答的"><el-input v-model="form.answered" type="textarea" maxlength="5000" :autosize="{ minRows: 2, maxRows: 8 }" placeholder="没答上来就空着" /></el-form-item>
      <div class="three">
        <el-form-item label="产品"><el-select v-model="form.pack" :empty-values="['', null, undefined]" clearable :value-on-clear="() => ''" placeholder="不限"><el-option v-for="p in packChoices()" :key="p.id" :value="p.id" :label="p.name" /></el-select></el-form-item>
        <el-form-item label="主题"><TopicInput v-model="form.topic" :topics="topics" /></el-form-item>
        <el-form-item label="哪天问的"><el-date-picker v-model="date" type="date" :clearable="false" :disabled-date="(d: Date) => d.getTime() > Date.now()" /></el-form-item>
      </div>
    </el-form>
    <p class="muted small">原话只有能看这个客户的员工和管理员看得到。负责人整理好标准问法和建议答法以后，大家才能学。</p>
    <template #footer><el-button @click="emit('close')">取消</el-button><el-button type="primary" :loading="busy" :disabled="!form.question.trim()" @click="save">保存</el-button></template>
  </el-dialog>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import type { CrmQuestion } from '../../shared/crm.ts';
import { api, attempt } from '../lib/api.ts';
import { packChoices } from '../lib/crm.ts';
import TopicInput from './TopicInput.vue';

/** `q` without a number: a new one. `customers`: who it may belong to, when that is not settled yet. */
const props = defineProps<{ q: Partial<CrmQuestion> | null; topics: string[]; customers?: { id: string; name: string }[] }>(), emit = defineEmits<{ close: []; done: [] }>();
const form = reactive({ customerId: '', question: '', answered: '', pack: '', topic: '', askedAt: 0 }), busy = ref(false);
const date = computed({ get: () => new Date(form.askedAt), set: (d: Date) => { form.askedAt = d.getTime(); } });
watch(() => props.q, (q) => { if (q) Object.assign(form, { customerId: q.customerId ?? '', question: q.question ?? '', answered: q.answered ?? '', pack: q.pack ?? '', topic: q.topic ?? '', askedAt: q.askedAt ?? Date.now() }); }, { immediate: true });
async function save() {
  busy.value = true; const id = props.q?.id, { customerId, ...asked } = { ...form, topic: form.topic.trim().slice(0, 30) };
  if (await attempt(async () => { if (id) await api.crmQuestionEdit(id, asked); else await api.crmAdd([{ ...asked, ...(customerId ? { customerId } : {}) }]); return true; }, '已保存')) emit('done');
  busy.value = false;
}
</script>
<style scoped>.three { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; } .three :deep(.el-date-editor) { width: 100%; }</style>
