<template>
  <div class="page">
    <div class="page-head">
      <div class="grow"><h1>客户问题库</h1><p>客户真正问过的问题，由负责人整理好答法。新同事从这里学。</p></div>
      <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button><QuestionImport @done="view = 'work'; load()" /><el-button type="primary" :icon="Plus" @click="add">加一个</el-button>
    </div>
    <div class="page-body cols">
      <aside class="panel topics">
        <button v-if="work.length" class="mode" :class="{ on: view === 'work' }" @click="view = 'work'">等着整理<i class="num">{{ work.length }}</i></button><button v-if="mine.length" class="mode" :class="{ on: view === 'mine' }" @click="view = 'mine'">我能看的原话<i class="num">{{ mine.length }}</i></button>
        <h4>按主题学</h4><button :class="{ on: view === 'learn' && !topic }" @click="study('')">全部<i class="num">{{ ready.length }}</i></button><button v-for="t in topics" :key="t.name" :class="{ on: view === 'learn' && topic === t.name }" @click="study(t.name)"><span class="ellipsis">{{ t.name }}</span><i class="num">{{ t.n }}</i></button>
      </aside>
      <section class="panel list">
        <header><el-input v-model="words" placeholder="搜索，多个词用空格隔开" clearable :prefix-icon="Search" class="words" /><el-select v-if="packs.length > 1" v-model="pack" :empty-values="['', null, undefined]" clearable :value-on-clear="() => ''" placeholder="全部产品" class="pack"><el-option v-for="p in packs" :key="p" :value="p" :label="packName(p)" /></el-select><span class="grow" /><el-switch v-if="view === 'learn'" v-model="hidden" active-text="先藏起答案" /></header>
        <el-alert v-if="error" :title="error" type="warning" :closable="false" class="alert" />
        <div v-else class="scroll">
          <template v-if="view === 'learn'">
            <div v-if="all && !learn.length" class="empty"><h3>{{ ready.length ? '没有匹配的问题' : '还没有整理好的问答' }}</h3><p v-if="!ready.length">会后把客户的提问存到客户档案，负责人写好标准问法和建议答法、点“给大家学”，就会出现在这里。</p></div>
            <article v-for="q in learn" :key="q.id"><b class="selectable">{{ q.std }}</b><p v-if="!hidden || seen.has(q.id)" class="answer selectable">{{ q.answer }}</p><button v-else class="show" @click="seen.add(q.id)">自己先想一想，再看答法</button><p class="muted small meta"><span v-if="q.pack">{{ packName(q.pack) }}</span><span v-if="q.topic">{{ q.topic }}</span><button v-if="q.manage" class="link small" @click="review = q">再改</button></p></article>
          </template>
          <template v-else><p v-if="!rest.length" class="empty">没有匹配的问题</p><QuestionList :items="rest" :topics="names" named @refresh="load" /></template>
          <p v-if="more" class="muted small foot">只列出最近的 5000 个问题。</p>
        </div>
      </section>
    </div>
    <QuestionForm :q="asking" :topics="names" :customers="customers" @close="asking = null" @done="asking = null; view = 'work'; load()" /><QuestionReview :q="review" :topics="names" @close="review = null" @done="review = null; load()" />
  </div>
</template>
<script setup lang="ts">
import { Plus, Refresh, Search } from '@element-plus/icons-vue';
import { computed, reactive, ref, watch } from 'vue';
import { matches, type CrmQuestion } from '../../shared/crm.ts';
import { api, attempt } from '../lib/api.ts';
import { packName, topicsOf } from '../lib/crm.ts';
import QuestionForm from '../parts/QuestionForm.vue';
import QuestionImport from '../parts/QuestionImport.vue';
import QuestionList from '../parts/QuestionList.vue';
import QuestionReview from '../parts/QuestionReview.vue';

const all = ref<CrmQuestion[] | null>(null), more = ref(false), loading = ref(false), error = ref(''), view = ref<'learn' | 'work' | 'mine'>('learn'), topic = ref(''), pack = ref(''), words = ref(''), asking = ref<Partial<CrmQuestion> | null>(null), review = ref<CrmQuestion | null>(null), customers = ref<{ id: string; name: string }[]>([]);
const hidden = ref(localStorage.getItem('hide-answers') === 'on'), seen = reactive(new Set<string>()); watch(hidden, (on) => { seen.clear(); localStorage.setItem('hide-answers', on ? 'on' : 'off'); });
const ready = computed(() => (all.value ?? []).filter((q) => q.status === 'ready')), mine = computed(() => (all.value ?? []).filter((q) => q.question !== undefined)), work = computed(() => mine.value.filter((q) => q.status === 'new' && q.manage)), names = computed(() => topicsOf(all.value ?? []));
const packs = computed(() => [...new Set((view.value === 'learn' ? ready.value : mine.value).map((q) => q.pack).filter(Boolean))]);
const topics = computed(() => [...topicsOf(ready.value), ...(ready.value.some((q) => !q.topic) && topicsOf(ready.value).length ? ['其他'] : [])].map((name) => ({ name, n: ready.value.filter((q) => (q.topic || '其他') === name).length })));
const fits = (q: CrmQuestion) => matches(q, words.value) && (!pack.value || q.pack === pack.value);
// a lesson is found by what everybody can read, not by the customer's own words
const learn = computed(() => ready.value.filter((q) => fits({ id: q.id, pack: q.pack, topic: q.topic, status: q.status, std: q.std, answer: q.answer, reviewedAt: q.reviewedAt }) && (!topic.value || (q.topic || '其他') === topic.value)));
const rest = computed(() => (view.value === 'work' ? work.value : mine.value).filter(fits));
watch(packs, (p) => { if (pack.value && !p.includes(pack.value)) pack.value = ''; }); watch(work, (w) => { if (!w.length && view.value === 'work') view.value = 'learn'; });
function study(t: string) { view.value = 'learn'; topic.value = t; }
async function load() { loading.value = true; try { const r = await api.crmQuestions(); all.value = r.questions; more.value = r.more; error.value = ''; } catch (e) { error.value = (e as Error).message; } finally { loading.value = false; } }
async function add() { customers.value = ((await attempt(() => api.crm())) ?? []).filter((c) => !c.archived); asking.value = {}; }
void load();
</script>
<style scoped>
.cols { display: grid; grid-template-columns: 208px minmax(0, 1fr); gap: 16px; overflow: hidden; padding-bottom: 18px; } .cols > * { min-height: 0; } .topics { overflow: auto; padding: 10px 8px; align-self: start; max-height: 100%; } .topics button { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 11px; border-radius: 8px; text-align: left; } .topics button:hover { background: var(--sp-surface-2); } .topics .on { background: var(--sp-primary-soft); color: var(--sp-primary); font-weight: 600; } .topics i { font-style: normal; font-size: 12.5px; color: var(--sp-text-3); } .topics h4 { font-size: 12.5px; font-weight: 500; color: var(--sp-text-3); padding: 12px 11px 5px; } .mode { font-weight: 550; }
.list { display: flex; flex-direction: column; overflow: hidden; } .words { max-width: 270px; } .pack { width: 170px; } .scroll { overflow: auto; } .alert { margin: 14px; width: auto; } .foot { padding: 12px 20px; }
article { padding: 17px 22px; border-bottom: 1px solid var(--sp-hairline); } article:last-of-type { border: 0; } b { font-size: 15.5px; font-weight: 620; overflow-wrap: anywhere; } .answer { margin-top: 7px; font-size: 14.5px; line-height: 1.85; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--sp-text-2); } .show { display: block; margin-top: 9px; padding: 9px 15px; border: 1px dashed var(--sp-border-strong); border-radius: 9px; color: var(--sp-primary); } .show:hover { background: var(--sp-primary-soft); } .meta { display: flex; gap: 14px; margin-top: 8px; }
</style>
