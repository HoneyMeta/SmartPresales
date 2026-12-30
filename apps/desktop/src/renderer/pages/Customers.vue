<template>
  <div class="page">
    <div class="page-head">
      <div class="grow"><h1>客户工作台</h1><p>{{ file ? '资料、会议、问过的问题和试用都在客户名下。' : '每个客户一份档案，负责人和协作员工都能上传、下载。' }}</p></div>
      <el-button :icon="Refresh" :loading="loading" @click="refresh">刷新</el-button><el-button :icon="Plus" type="primary" @click="edit()">新建客户</el-button>
    </div>
    <div class="page-body cols" :class="{ alone: !listed }">
      <aside v-if="listed" class="panel names">
        <div class="find"><el-input v-model="search" placeholder="搜索客户" clearable :prefix-icon="Search" /><button class="ghost" title="收起名单。共享屏幕前收起，别的客户不会露出来" @click="listed = false"><el-icon><DArrowLeft /></el-icon></button></div>
        <div class="scroll">
          <button v-for="c in shown" :key="c.id" :class="{ on: c.id === book.customer }" @click="open(c.id)"><b class="ellipsis">{{ c.name }}</b><span class="muted small ellipsis">{{ [c.industry, c.access === 'use' ? '协作 · ' + c.ownerName : admin ? c.ownerName : '', c.archived ? '已归档' : ''].filter(Boolean).join(' · ') || when(c.updatedAt) }}</span><i v-if="c.pending && c.access === 'manage'" class="num" :title="c.pending + ' 个问题等着整理'">{{ c.pending }}</i></button>
          <p v-if="list && !shown.length" class="muted none">{{ search ? '没有匹配的客户' : '还没有客户，点右上角新建' }}</p><el-skeleton v-if="!list && !error" animated class="none" />
        </div>
        <button v-if="archived" class="link small past" @click="past = !past">{{ past ? '不看已归档的' : `已归档 ${archived} 个` }}</button>
      </aside>
      <div class="scroll main">
        <el-alert v-if="error" :title="error" type="warning" :closable="false" />
        <template v-else-if="!book.customer">
          <section class="start"><h2>{{ nav.arg === 'choose' ? '选择本次演示的客户' : '准备一场产品演示' }}</h2><p>选择客户，查看资料和以前问过的问题，再从“演示和试用”开始讲解。</p><el-button v-if="!listed" type="primary" size="large" :icon="OfficeBuilding" @click="listed = true">打开客户名单</el-button></section>
          <section class="tools panel">
            <button @click="go('meeting')"><el-icon><Microphone /></el-icon><span><b>会议助理</b><small>实时转写、记录和回答建议</small></span></button>
            <button @click="go('questions')"><el-icon><ChatDotSquare /></el-icon><span><b>客户问题库</b><small>客户都问什么，该怎么答</small></span></button>
            <button @click="resources.open = true"><el-icon><Download /></el-icon><span><b>模型与知识库</b><small>检查语音识别模型和更新</small></span></button>
          </section>
        </template>
        <el-skeleton v-else-if="!file" animated />
        <template v-else>
          <section class="summary" :class="{ food: food }">
            <div class="row"><h2>{{ file.customer.name }}</h2><span v-if="file.customer.archived" class="tag">已归档</span><span v-if="file.customer.access === 'use'" class="tag">协作</span><span class="grow" />
              <el-button v-if="!listed" :icon="OfficeBuilding" :disabled="!!app.meeting" @click="listed = true">客户名单</el-button><el-button v-if="active" :disabled="!!app.meeting" title="关掉这个客户的演示站点" @click="release">退出客户空间</el-button>
              <el-dropdown v-if="file.customer.access === 'manage'" trigger="click" @command="act"><el-button :icon="MoreFilled" title="更多" /><template #dropdown><el-dropdown-menu><el-dropdown-item command="edit">修改基本情况</el-dropdown-item><el-dropdown-item command="archive">{{ file.customer.archived ? '恢复' : '归档' }}</el-dropdown-item><el-dropdown-item v-if="admin" command="delete" divided>删除客户</el-dropdown-item></el-dropdown-menu></template></el-dropdown></div>
            <p>{{ [file.customer.industry, '负责人 ' + file.customer.ownerName, file.customer.contact].filter(Boolean).join('　') }}</p>
            <nav role="tablist"><button v-for="t in tabs" :key="t.id" role="tab" :aria-selected="book.tab === t.id" :class="{ on: book.tab === t.id }" @click="book.tab = t.id">{{ t.name }}<i v-if="t.n" class="num">{{ t.n }}</i></button></nav>
          </section>
          <CustomerAbout v-if="book.tab === 'about'" :key="file.customer.id" :detail="file" @refresh="refresh" @edit="edit(file.customer)" @go="(t) => book.tab = t" />
          <CustomerFiles v-else-if="book.tab === 'files'" :key="file.customer.id" :files="file.files" :customer="file.customer" @refresh="refresh" />
          <section v-else-if="book.tab === 'questions'" class="panel">
            <header><el-input v-model="words" placeholder="搜索" clearable :prefix-icon="Search" class="words" /><span class="grow" /><QuestionImport :customer-id="file.customer.id" :disabled="file.customer.archived" @done="refresh" /><el-button type="primary" :icon="Plus" :disabled="file.customer.archived" @click="asking = { customerId: file.customer.id }">加一个</el-button></header>
            <div v-if="!file.questions.length" class="empty"><h3>还没有问题</h3><p>会后从会议记录里勾选，或者在这里手工加、从 Excel 导入。负责人整理以后，新同事就能在“客户问题库”里学。</p></div><p v-else-if="!asked.length" class="empty">没有匹配的问题</p>
            <QuestionList :items="asked" :topics="topicsOf(file.questions)" @refresh="refresh" />
          </section>
          <CustomerVisits v-else-if="book.tab === 'visits'" :key="file.customer.id" :visits="file.meetings" :customer="file.customer" @refresh="refresh" />
          <CustomerStage v-else-if="data" :key="file.customer.id" :customer="file.customer" :others="(list ?? []).filter((c) => c.id !== file?.customer.id && c.access === 'manage' && !c.archived)" :data="data" :updated="updated" @refresh="refresh" />
        </template>
      </div>
    </div>
    <el-dialog v-model="editing" :title="form.id ? '修改基本情况' : '新建客户'" width="560" top="8vh" destroy-on-close :close-on-click-modal="false">
      <el-form label-position="top" @submit.prevent="save">
        <div class="two"><el-form-item label="客户名称" required><el-input v-model="form.name" maxlength="40" /></el-form-item><el-form-item label="行业"><el-input v-model="form.industry" maxlength="40" placeholder="比如：食品加工" /></el-form-item></div>
        <p v-if="twin" class="small twin">已经有一个叫“{{ twin.name }}”的客户，负责人是{{ twin.ownerName }}。</p>
        <el-form-item label="对接人及联系方式"><el-input v-model="form.contact" maxlength="160" /></el-form-item>
        <el-form-item label="内部记录（客户看不到）"><el-input v-model="form.notes" type="textarea" maxlength="4000" :autosize="{ minRows: 3, maxRows: 10 }" placeholder="规模、现在用什么系统、谁拍板、关心什么" /></el-form-item>
      </el-form>
      <p v-if="!form.id" class="muted small">先建档案，不会生成账号。要给客户试用时，再到“演示和试用”里开通。</p>
      <template #footer><el-button @click="editing = false">取消</el-button><el-button type="primary" :loading="saving" :disabled="!form.name.trim()" @click="save">保存</el-button></template>
    </el-dialog>
    <QuestionForm :q="asking" :topics="file ? topicsOf(file.questions) : []" @close="asking = null" @done="asking = null; refresh()" />
  </div>
</template>
<script setup lang="ts">
import { ChatDotSquare, DArrowLeft, Download, Microphone, MoreFilled, OfficeBuilding, Plus, Refresh, Search } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { matches, type CrmCustomer, type CrmDetail, type CrmQuestion } from '../../shared/crm.ts';
import { api, attempt, clearNotices, when } from '../lib/api.ts';
import { book, topicsOf } from '../lib/crm.ts';
import { resources } from '../lib/resources.ts';
import { app, go, nav } from '../lib/state.ts';
import { workspace } from '../lib/workspace.ts';
import CustomerAbout from '../parts/CustomerAbout.vue';
import CustomerFiles from '../parts/CustomerFiles.vue';
import CustomerStage from '../parts/CustomerStage.vue';
import CustomerVisits from '../parts/CustomerVisits.vue';
import QuestionForm from '../parts/QuestionForm.vue';
import QuestionImport from '../parts/QuestionImport.vue';
import QuestionList from '../parts/QuestionList.vue';

const { data, loading: fetching, error: trouble, refresh: reload, updated } = workspace();
const list = ref<CrmCustomer[] | null>(null), file = ref<CrmDetail | null>(null), problem = ref(''), reading = ref(false), search = ref(''), words = ref(''), past = ref(false), asking = ref<Partial<CrmQuestion> | null>(null);
const loading = computed(() => fetching.value || reading.value), error = computed(() => problem.value || trouble.value), admin = computed(() => app.team.user?.role === 'admin');
// other customers stay out of sight while somebody may be looking
const listed = ref(!app.meeting && localStorage.getItem('customer-list') !== 'off'); watch(listed, (on) => { if (!app.meeting) localStorage.setItem('customer-list', on ? 'on' : 'off'); }); watch(() => !!app.meeting, (on) => { if (on) listed.value = false; });
const archived = computed(() => list.value?.filter((c) => c.archived).length ?? 0);
const shown = computed(() => (list.value ?? []).filter((c) => (past.value || search.value || !c.archived || c.id === book.customer) && [c.name, c.industry, c.ownerName, c.contact].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())));
const active = computed(() => !!app.selected && data.value?.customers.find((c) => c.id === app.selected!.customerId)?.crm === book.customer), food = computed(() => data.value?.sites.some((s) => s.pack === 'smartmom-food' && data.value!.customers.some((c) => c.crm === book.customer && c.siteId === s.id)));
const asked = computed(() => (file.value?.questions ?? []).filter((q) => matches(q, words.value)));
const tabs = computed(() => { const f = file.value!; return [{ id: 'about' as const, name: '概况', n: 0 }, { id: 'files' as const, name: '资料', n: f.files.length }, { id: 'questions' as const, name: '历史问题', n: f.questions.length }, { id: 'visits' as const, name: '会议和演示', n: f.meetings.length }, { id: 'stage' as const, name: '演示和试用', n: f.trials.length }]; });

let turn = 0;
async function read() {
  const id = book.customer, seq = ++turn; reading.value = true;
  try {
    const [all, one] = await Promise.all([api.crm(), id ? api.crmOpen(id).catch((e: Error) => e) : null]); if (seq !== turn) return;
    list.value = all; problem.value = '';
    if (one instanceof Error) { if (all.some((c) => c.id === id)) throw one; book.customer = ''; file.value = null; } else file.value = one;
  } catch (e) { if (seq === turn) { problem.value = (e as Error).message; list.value = null; file.value = null; } } finally { if (seq === turn) reading.value = false; }
}
async function refresh() { await Promise.all([reload(), read()]); }
async function open(id: string) {
  if (id === book.customer && file.value) return;
  clearNotices(); words.value = ''; if (nav.arg === 'choose') { book.tab = 'stage'; nav.arg = ''; }
  book.customer = id; file.value = null; const seq = ++turn; reading.value = true;
  const one = await attempt(() => api.crmOpen(id)); if (seq !== turn) return;
  reading.value = false; if (one) file.value = one; else { book.customer = ''; void read(); }
}
onMounted(() => { if (nav.arg === 'choose') { book.customer = ''; listed.value = !app.meeting; } void read(); });
// coming back from a demo: the customer whose site is open
watch(data, (w) => { const own = w?.customers.find((c) => c.id === app.selected?.customerId)?.crm; if (own && !book.customer && nav.arg !== 'choose') { book.tab = 'stage'; void open(own); } });
async function release() { await attempt(async () => { app.selected = await api.selectCustomer(''); app.packs = await api.packs(); }); if (book.tab === 'stage') book.tab = 'about'; }

const form = reactive({ id: '', name: '', industry: '', contact: '', notes: '' }), editing = ref(false), saving = ref(false), twin = computed(() => list.value?.find((c) => c.id !== form.id && c.name === form.name.trim()));
function edit(c?: CrmCustomer) { Object.assign(form, { id: c?.id ?? '', name: c?.name ?? '', industry: c?.industry ?? '', contact: c?.contact ?? '', notes: c?.notes ?? '' }); editing.value = true; }
async function save() {
  if (saving.value || !form.name.trim()) return; saving.value = true;
  const id = await attempt(() => api.crmSave({ ...form, id: form.id || undefined }), '已保存'); saving.value = false; if (!id) return;
  editing.value = false; if (!form.id) { book.tab = 'about'; book.customer = id; file.value = null; } await refresh();
}
async function act(what: string) {
  const c = file.value!.customer; if (what === 'edit') { edit(c); return; }
  if (what === 'archive') {
    if (!c.archived && !await ElMessageBox.confirm('归档后从名单里收起，不能再加资料和问题，随时可以恢复。试用账号不受影响。', `归档“${c.name}”`, { confirmButtonText: '归档' }).then(() => true, () => false)) return;
    await attempt(() => api.crmArchive(c.id, !c.archived), c.archived ? '已恢复' : '已归档'); await refresh(); return;
  }
  if (!await ElMessageBox.prompt('资料、会议和没有整理的问题会一起删除，不能恢复。已经给大家学的问答会留下，去掉来源。确定要删，请输入客户名称。', `删除“${c.name}”`, { type: 'warning', confirmButtonText: '删除', inputValidator: (v) => v?.trim() === c.name || '和客户名称不一样' }).then(() => true, () => false)) return;
  if (await attempt(async () => { await api.crmDelete(c.id); return true; }, '已删除')) { book.customer = ''; file.value = null; await refresh(); }
}
</script>
<style scoped>
.cols { display: grid; grid-template-columns: 236px minmax(0, 1fr); gap: 16px; overflow: hidden; padding-bottom: 18px; } .alone { grid-template-columns: minmax(0, 1fr); } .cols > * { min-height: 0; } .scroll { overflow: auto; min-height: 0; } .main { padding: 0 3px 10px; margin: 0 -3px; }
.names { display: flex; flex-direction: column; overflow: hidden; } .find { display: flex; gap: 4px; padding: 12px 8px 8px 12px; } .find .ghost { padding: 0 6px; } .names .scroll { flex: 1; padding: 0 8px 8px; }
.names .scroll button { position: relative; width: 100%; display: grid; gap: 1px; text-align: left; padding: 9px 11px; border-radius: 8px; } .names .scroll button:hover { background: var(--sp-surface-2); } .names .scroll .on { background: var(--sp-primary-soft); } .names b { font-weight: 600; } .names .scroll i { position: absolute; right: 9px; top: 11px; min-width: 19px; padding: 0 5px; border-radius: 99px; background: var(--sp-warn-soft); color: var(--sp-warn-ink); font-style: normal; font-size: 12px; line-height: 19px; text-align: center; } .names button:has(i) b { padding-right: 26px; }
.none { padding: 14px 11px; } .past { padding: 10px; border-top: 1px solid var(--sp-hairline); }
.start { display: flex; flex-direction: column; justify-content: center; align-items: flex-start; min-height: 230px; height: clamp(240px, 37vh, 390px); padding: 34px clamp(30px, 4vw, 66px); color: #fff; border-radius: 15px; background: linear-gradient(90deg, rgba(1, 30, 34, .68), rgba(5, 38, 39, .15)), url('../design/images/production.webp') 65% 50%/cover; }
.start h2 { font-size: clamp(24px, 2.2vw, 36px); font-weight: 630; letter-spacing: .025em; line-height: 1.35; } .start p { margin: 10px 0 24px; color: #d7e8e7; max-width: 62%; } .start .el-button { height: 44px; border: 0; background: #ffc578; color: #163536; font-weight: 650; padding-inline: 23px; }
.tools { margin-top: 16px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); overflow: hidden; } .tools button { display: flex; align-items: center; text-align: left; gap: 13px; padding: 20px 18px; } .tools button + button { border-left: 1px solid var(--sp-hairline); } .tools button:hover { background: var(--sp-surface-2); } .tools .el-icon { flex: none; font-size: 19px; width: 39px; height: 39px; background: var(--sp-primary-soft); color: var(--sp-primary); border-radius: 11px; } .tools b { font-weight: 600; } .tools small { display: block; font-size: 12.5px; color: var(--sp-text-3); }
.summary { position: relative; isolation: isolate; overflow: hidden; padding: 17px 22px 0; margin-bottom: 16px; border-radius: var(--sp-r-lg); color: #f7fbfa; background: #0d3235; } .summary::before, .summary::after { content: ''; position: absolute; inset: 0; z-index: -1; } .summary::before { background: url('../design/images/production.webp') right 51%/cover; } .summary.food::before { background-image: url('../design/images/food.webp'); background-position: center 53%; } .summary::after { background: linear-gradient(95deg, #063136 0%, #053033ed 45%, #062729c9 75%, #142021a0); }
.summary h2 { font-size: 21px; min-width: 0; overflow-wrap: anywhere; } .summary > p { margin-top: 4px; font-size: 13px; color: #d1e6e3; overflow-wrap: anywhere; } .summary .tag { background: #ffffff24; color: #fff; } .summary .el-button { --el-button-bg-color: #0a292bc7; --el-button-text-color: #fff; --el-button-border-color: #ffffff63; --el-button-hover-text-color: #fff; --el-button-hover-bg-color: #165e5a; --el-button-hover-border-color: #ffffff88; --el-button-disabled-bg-color: #0a292b80; --el-button-disabled-text-color: #ffffff80; --el-button-disabled-border-color: #ffffff33; } .summary .el-button + .el-button { margin-left: 0; }
.summary nav { display: flex; flex-wrap: wrap; gap: 4px; margin: 13px -8px 0; } .summary nav button { padding: 8px 13px 10px; color: #cfe3e0; border-bottom: 3px solid transparent; white-space: nowrap; } .summary nav button:hover { color: #fff; } .summary nav .on { color: #fff; font-weight: 600; border-color: #ffbc62; } .summary nav i { margin-left: 6px; font-style: normal; font-size: 12px; opacity: .8; }
.words { max-width: 230px; } @media (max-width: 1180px) { .cols:not(.alone) { grid-template-columns: 196px minmax(0, 1fr); } } .two { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; } .twin { margin: -8px 0 14px; color: var(--sp-warn-ink); }
</style>
