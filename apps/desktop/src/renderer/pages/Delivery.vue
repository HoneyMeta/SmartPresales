<template>
  <div class="page">
    <div class="page-head">
      <div class="grow"><h1>实施</h1><p>按清单推进上线，能由系统核对的自动核对；教用户操作时，助手出题、提示、判断对错。</p></div>
      <el-button @click="openTrain()">开始带练</el-button><el-button type="primary" :disabled="!withLists.length" @click="create">新建项目</el-button>
    </div>
    <div v-if="tr && tr.phase !== 'idle' && tr.phase !== 'finished'" class="training panel">
      <div class="q num">{{ tr.index + 1 }}<small>/{{ tr.total }}</small></div>
      <div class="grow"><b>{{ tr.exercise?.task ?? '正在准备…' }}</b><p class="muted">{{ tr.message || '在演示窗口里操作，做对了会自动进入下一题。' }}</p></div>
      <el-button @click="api.trainingHint()">提示一下</el-button><el-button @click="api.trainingSkip()">跳过</el-button><el-button type="danger" plain @click="api.stopTraining()">结束</el-button>
    </div>
    <div class="page-body cols">
      <aside class="list">
        <button v-for="p in projects" :key="p.id" class="proj panel" :class="{ on: p.id === cur?.id }" @click="curId = p.id"><b class="ellipsis">{{ p.name }}</b><span class="muted small ellipsis">{{ p.customer || packName(p.packId) }}</span><span class="track"><i :style="{ width: prog(p).percent + '%' }" /></span><span class="small muted num">{{ prog(p).done }}/{{ prog(p).total }}<em v-if="prog(p).overdue.length"> 逾期 {{ prog(p).overdue.length }}</em></span></button>
        <div v-if="!projects.length" class="empty panel"><h3>还没有项目</h3><p>{{ withLists.length ? '给正在上线的客户建一个项目，按清单逐项推进。' : '当前的产品包里没有实施清单。' }}</p></div>
        <details v-if="records.length" class="panel recs"><summary>带练记录 {{ records.length }}</summary><ul><li v-for="r in records.slice(0, 30)" :key="r.at"><b>{{ r.learner || '学员' }}</b> {{ r.title }}<span class="muted small">{{ when(r.at) }}，{{ r.passed }}/{{ r.total }} 题做对<template v-if="r.results.some((x) => x.shown || x.skipped)">，不熟：{{ r.results.filter((x) => x.shown || x.skipped).map((x) => x.title).join('、') }}</template></span></li></ul></details>
      </aside>
      <section v-if="cur && list" class="panel detail">
        <header><div class="grow"><b class="big">{{ cur.name }}</b><span class="muted small about">{{ [cur.customer, cur.goLive && `计划 ${cur.goLive} 上线`].filter(Boolean).join('，') }}</span></div><el-button v-if="autos" :loading="checking" @click="auto">自动核对 {{ autos }} 项</el-button><el-button @click="attempt(() => api.exportProject(cur!.id), (f) => (f ? '已导出' : ''))">导出 Excel</el-button><button class="ghost" title="删除项目" @click="remove"><el-icon><Delete /></el-icon></button></header>
        <div class="groups"><template v-for="g in list.groups" :key="g.title"><h3>{{ g.title }}</h3>
          <div v-for="it in g.items" :key="it.id" class="item" :class="st(it.id).status">
            <el-dropdown trigger="click" @command="(s: ItemStatus) => set(it.id, { status: s, doneAt: s === 'done' ? Date.now() : undefined })"><button class="state" :title="S[st(it.id).status]"><el-icon v-if="st(it.id).status === 'done'"><Check /></el-icon><el-icon v-else-if="st(it.id).status === 'na'"><Minus /></el-icon></button><template #dropdown><el-dropdown-menu><el-dropdown-item v-for="(t, k) in S" :key="k" :command="k">{{ t }}</el-dropdown-item></el-dropdown-menu></template></el-dropdown>
            <div class="grow"><b>{{ it.title }}</b><p v-if="it.how" class="muted small">{{ it.how }}</p>
              <p v-if="st(it.id).auto" class="small" :class="st(it.id).auto!.ok ? 'good' : 'todo'">系统核对：{{ st(it.id).auto!.detail }}</p>
              <p v-for="t in (st(it.id).trained ?? []).slice(0, 2)" :key="t.at" class="small good">{{ t.learner || '学员' }}练习 {{ t.passed }}/{{ t.total }}，{{ when(t.at) }}</p></div>
            <button v-if="it.training" class="link small" @click="openTrain(it.training, it.id)">带练</button>
            <el-input class="own" size="small" :model-value="st(it.id).owner ?? it.owner" placeholder="负责人" @change="(v: string) => set(it.id, { owner: v })" />
            <el-date-picker class="due" size="small" :model-value="st(it.id).due" value-format="YYYY-MM-DD" format="MM-DD" placeholder="日期" @update:model-value="(v: string) => set(it.id, { due: v || undefined })" />
            <el-input class="memo" size="small" :model-value="st(it.id).note" placeholder="备注" @change="(v: string) => set(it.id, { note: v })" />
          </div></template></div>
      </section>
    </div>
    <el-dialog v-model="dlg.create" title="新建项目" width="520"><Form v-model="form" :fields="[{ key: 'name', label: '项目名称' }, { key: 'customer', label: '客户' }, { key: 'list', label: '用哪份清单', options: lists }, { key: 'goLive', label: '计划上线', type: 'date' }]" /><template #footer><el-button @click="dlg.create = false">取消</el-button><el-button type="primary" @click="doCreate">创建</el-button></template></el-dialog>
    <el-dialog v-model="dlg.train" title="开始带练" width="560"><p class="muted" style="margin-bottom: 12px">学员在演示窗口里自己操作。40 秒没做出来会给提示，再不会就在页面上圈出来。</p><Form v-model="train" :fields="[{ key: 'target', label: '练什么', options: trainable }, { key: 'learner', label: '学员姓名' }]" /><el-checkbox v-model="train.voice">念出题目</el-checkbox><template #footer><el-button @click="dlg.train = false">取消</el-button><el-button type="primary" :loading="starting" @click="doTrain">开始</el-button></template></el-dialog>
  </div>
</template>

<script setup lang="ts">
import { Check, Delete, Minus } from '@element-plus/icons-vue';
import { progress, type ItemState, type ItemStatus, type Project } from '@smartpresales/core/engine/progress';
import type { Checklist } from '@smartpresales/core/pack/schema';
import { ElMessageBox } from 'element-plus';
import { computed, reactive, ref, watch } from 'vue';
import type { Result } from '../../shared/api.ts';
import { api, attempt, when } from '../lib/api.ts';
import { app, currentPack, usablePacks } from '../lib/state.ts';
import Form from '../parts/Form.vue';

const S: Record<ItemStatus, string> = { todo: '未开始', doing: '进行中', done: '已完成', na: '不适用' };
const projects = ref<Project[]>([]), curId = ref(''), records = ref<Result<'trainingRecords'>>([]), checklists = reactive(new Map<string, Checklist>()), checking = ref(false), starting = ref(false);
const tr = computed(() => app.training), withLists = computed(() => usablePacks.value.filter((p) => p.checklists.length)), lists = computed(() => withLists.value.flatMap((p) => p.checklists.map((c) => ({ value: `${p.id}/${c.id}`, label: `${p.name}：${c.title}（${c.items} 项）` }))));
const cur = computed(() => projects.value.find((p) => p.id === curId.value) ?? projects.value[0]), list = computed(() => cur.value && checklists.get(`${cur.value.packId}/${cur.value.checklistId}`)), autos = computed(() => list.value?.groups.flatMap((g) => g.items).filter((i) => i.auto).length ?? 0);
const packName = (id: string) => app.packs.find((p) => p.id === id)?.name ?? id, prog = (p: Project) => { const c = checklists.get(`${p.packId}/${p.checklistId}`); return c ? progress(c, p) : { total: 0, done: 0, percent: 0, overdue: [] }; };
const st = (id: string): ItemState => cur.value?.items[id] ?? { status: 'todo' };
async function load() { projects.value = await api.projects(); records.value = await api.trainingRecords(); for (const p of usablePacks.value) if (p.checklists.length) for (const c of (await api.pack(p.id)).checklists) checklists.set(`${p.id}/${c.id}`, c); }
void load(); watch(() => tr.value?.phase, (p) => { if (p === 'finished' || p === 'idle') setTimeout(load, 400); });
async function set(id: string, patch: Partial<ItemState>) { const p = cur.value!; p.items[id] = { ...st(id), ...patch }; await attempt(() => api.saveProject(p)); }
async function auto() { checking.value = true; const r = await attempt(() => api.autoCheck(cur.value!.id), '核对完成'); checking.value = false; if (r) projects.value = projects.value.map((p) => (p.id === r.id ? r : p)); }
async function remove() { if (await ElMessageBox.confirm(`删除项目“${cur.value!.name}”？清单进度会一起删除。`, '删除项目', { type: 'warning', confirmButtonText: '删除' }).then(() => true, () => false)) { await attempt(() => api.removeProject(cur.value!.id)); await load(); } }

const dlg = reactive({ create: false, train: false }), form = reactive({ name: '', customer: '', list: '', goLive: '' }), train = reactive({ target: '', learner: '', voice: true, item: '' });
function create() { Object.assign(form, { name: '', customer: '', list: lists.value[0]?.value ?? '', goLive: '' }); dlg.create = true; }
async function doCreate() { const [packId, checklistId] = form.list.split('/'); const r = await attempt(() => api.saveProject({ id: `p-${Date.now().toString(36)}`, name: form.name || form.customer, customer: form.customer, packId: packId!, checklistId: checklistId!, createdAt: Date.now(), goLive: form.goLive || undefined, items: {} })); if (r) { dlg.create = false; await load(); curId.value = r.id; } }
const trainable = computed(() => { const p = dlg.train && train.item ? app.packs.filter((x) => x.id === cur.value?.packId) : usablePacks.value; const o = p.flatMap((x) => x.scripts.map((s) => ({ value: `${x.id}/${s.id}`, label: `${x.name}：${s.title}` }))); return train.target && !o.some((x) => x.value === train.target) ? [{ value: train.target, label: '清单里指定的练习' }, ...o] : o; });
function openTrain(target = '', item = '') { train.item = item; train.target = target ? `${cur.value!.packId}/${target}` : currentPack.value?.scripts[0] ? `${currentPack.value.id}/${currentPack.value.scripts[0].id}` : ''; dlg.train = true; }
async function doTrain() { const [packId, rest = ''] = train.target.split('/'), [scriptId, stepId] = rest.split('#'); starting.value = true; const ok = await attempt(async () => { await api.startTraining({ packId: packId!, scriptId: scriptId!, steps: stepId ? [stepId] : undefined, learner: train.learner.trim(), voice: train.voice, ...(train.item ? { projectId: cur.value!.id, itemId: train.item } : {}) }); return true; }); starting.value = false; if (ok) dlg.train = false; }
</script>

<style scoped>
.training { margin: 0 28px 14px; display: flex; align-items: center; gap: 16px; padding: 14px 18px; border-color: var(--sp-primary); } .training b { font-size: 16px; } .q { font-size: 30px; line-height: 1; color: var(--sp-primary); } .q small { font-size: 14px; color: var(--sp-text-3); }
.cols { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 16px; align-items: start; } .list { display: grid; gap: 8px; } .proj { display: grid; gap: 3px; padding: 12px 14px; text-align: left; width: 100%; } .proj:hover { border-color: var(--sp-border-strong); } .proj.on { border-color: var(--sp-primary); box-shadow: inset 0 0 0 1px var(--sp-primary); } .track { height: 4px; border-radius: 4px; background: var(--sp-surface-3); overflow: hidden; margin: 5px 0 2px; } .track i { display: block; height: 100%; background: var(--sp-ok); } em { font-style: normal; color: var(--sp-bad); }
.recs { padding: 10px 14px; } .recs summary { cursor: pointer; } .recs li { margin-top: 8px; font-size: 13px; } .recs li span { display: block; }
.big { font-size: 16px; } .about { margin-left: 10px; } .groups { padding: 4px 16px 20px; } h3 { font-size: 14px; margin: 18px 0 6px; } .item { display: flex; align-items: flex-start; gap: 12px; padding: 10px 0; border-top: 1px solid var(--sp-hairline); } .item.done b, .item.na b { color: var(--sp-text-3); font-weight: 500; }
.state { width: 20px; height: 20px; margin-top: 1px; border-radius: 6px; border: 1.5px solid var(--sp-border-strong); display: grid; place-items: center; color: #fff; } .doing .state { border-color: var(--sp-amber); background: linear-gradient(90deg, var(--sp-amber) 50%, transparent 50%); } .done .state { background: var(--sp-ok); border-color: var(--sp-ok); } .na .state { background: var(--sp-off); border-color: var(--sp-off); }
.own { width: 84px; } .due { width: 96px !important; } .memo { width: 140px; } .good { color: var(--sp-ok-ink); } .todo { color: var(--sp-warn-ink); }
</style>
