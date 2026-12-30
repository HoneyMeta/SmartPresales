<template>
  <!-- From what one customer said to what everybody may learn. The service refuses names and telephone numbers, the rest is up to the person. -->
  <el-dialog :model-value="!!q" title="整理成大家能学的问答" width="640" top="7vh" append-to-body destroy-on-close :close-on-click-modal="false" @close="emit('close')">
    <template v-if="q">
      <div class="said selectable"><p><span>客户原话</span>{{ q.question }}</p><p v-if="q.answered"><span>当时怎么答</span>{{ q.answered }}</p></div>
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="标准问法" required><el-input v-model="form.std" type="textarea" maxlength="500" :autosize="{ minRows: 1, maxRows: 4 }" placeholder="换成别的客户也会这么问的说法" /></el-form-item>
        <el-form-item required><template #label>建议答法<button type="button" class="link draft" :disabled="drafting" @click="draft">{{ drafting ? '正在查资料…' : '按产品资料起草' }}</button></template><el-input v-model="form.answer" type="textarea" maxlength="5000" :autosize="{ minRows: 4, maxRows: 12 }" placeholder="先说结论，再说在哪里、怎么做。没有的功能直说没有" /></el-form-item>
        <p v-if="hint" class="small hint" :class="{ warn: !grounded }">{{ hint }}</p>
        <div class="two">
          <el-form-item label="产品"><el-select v-model="form.pack" :empty-values="['', null, undefined]" clearable :value-on-clear="() => ''" placeholder="不限"><el-option v-for="p in packChoices()" :key="p.id" :value="p.id" :label="p.name" /></el-select></el-form-item>
          <el-form-item label="主题"><TopicInput v-model="form.topic" :topics="topics" /></el-form-item>
        </div>
      </el-form>
      <p class="notice small">“给大家学”以后，全体员工都能看到标准问法和建议答法。不要写客户名称、联系人、报价和交期承诺。原话和当时怎么答不会给别人看。</p>
    </template>
    <template #footer><el-button v-if="q?.status !== 'skip'" text class="left" :disabled="busy" @click="save('skip')">不收这一条</el-button><el-button :disabled="busy" @click="save('new')">{{ q?.status === 'ready' ? '先收回来' : '存着以后再说' }}</el-button><el-button type="primary" :loading="busy" :disabled="!form.std.trim() || !form.answer.trim()" @click="save('ready')">给大家学</el-button></template>
  </el-dialog>
</template>
<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import type { CrmQuestion, Lesson } from '../../shared/crm.ts';
import { api, attempt } from '../lib/api.ts';
import { packChoices } from '../lib/crm.ts';
import TopicInput from './TopicInput.vue';

const props = defineProps<{ q: CrmQuestion | null; topics: string[] }>(), emit = defineEmits<{ close: []; done: [] }>();
const form = reactive({ std: '', answer: '', pack: '', topic: '' }), busy = ref(false), drafting = ref(false), hint = ref(''), grounded = ref(false);
watch(() => props.q, (q) => { hint.value = ''; if (q) Object.assign(form, { std: q.std, answer: q.answer, pack: q.pack, topic: q.topic }); }, { immediate: true });
async function draft() {
  const q = props.q!, before = form.answer; drafting.value = true; hint.value = '';
  const r = await attempt(() => api.crmDraft(form.std.trim() || q.question!, form.pack)); drafting.value = false;
  if (!r || props.q?.id !== q.id) return;
  grounded.value = r.grounded; hint.value = r.grounded ? `按这些资料写的，请核对：${r.sources.join('、')}` : '产品资料里没有找到依据，没有起草。请问清楚再写。';
  // nothing somebody has typed meanwhile is lost
  if (r.grounded) form.answer = form.answer !== before || before.trim() ? `${form.answer.trim()}\n\n${r.text}` : r.text;
}
async function save(status: Lesson['status']) {
  busy.value = true;
  if (await attempt(async () => { await api.crmReview(props.q!.id, { std: form.std.trim(), answer: form.answer.trim(), pack: form.pack, topic: form.topic.trim().slice(0, 30), status }); return true; }, { ready: '大家现在能看到了', skip: '已标为不收', new: '已保存，还没有给大家看' }[status])) emit('done');
  busy.value = false;
}
</script>
<style scoped>
.said { padding: 12px 15px; margin-bottom: 16px; border-radius: 9px; background: var(--sp-surface-2); display: grid; gap: 6px; max-height: 190px; overflow: auto; } .said p { white-space: pre-wrap; overflow-wrap: anywhere; } .said span { margin-right: 10px; font-size: 12.5px; color: var(--sp-text-3); }
.draft { margin-left: 14px; font-weight: 500; font-size: 13px; } .hint { margin: -8px 0 12px; color: var(--sp-ok-ink); } .hint.warn { color: var(--sp-warn-ink); } .two { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; } .notice { padding: 10px 13px; border-radius: 8px; background: var(--sp-warn-soft); color: var(--sp-warn-ink); } .left { float: left; }
</style>
