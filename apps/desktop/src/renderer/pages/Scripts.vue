<template>
  <div class="page">
    <div class="page-head">
      <div class="grow"><h1>脚本</h1><p>每一步写清楚打开哪里、点什么、说什么。试跑通过的脚本，现场才稳。</p></div>
      <PackPicker />
      <el-dropdown trigger="click" @command="add"><el-button type="primary" :disabled="!pack">新建脚本<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
        <template #dropdown><el-dropdown-menu><el-dropdown-item command="record">录一遍操作</el-dropdown-item><el-dropdown-item command="condense" :disabled="!scripts.length">从长脚本改短</el-dropdown-item><el-dropdown-item command="blank">空白脚本</el-dropdown-item></el-dropdown-menu></template>
      </el-dropdown>
    </div>

    <div v-if="recording" class="rec panel"><span class="blink" /><div class="grow"><b>正在录制，去演示窗口里照平时那样操作</b><p class="muted">{{ last ? `已录 ${count} 个操作，最近：${last}` : '密码框里的内容不会被记录' }}</p></div><el-button @click="cancelRec">放弃</el-button><el-button type="primary" :disabled="!count" :loading="finishing" @click="finishRec">录好了</el-button></div>

    <div v-if="scripts.length && draft" class="page-body work">
      <aside class="panel tree">
        <el-select :model-value="scriptId" @update:model-value="open"><el-option v-for="s in scripts" :key="s.id" :value="s.id" :label="s.title" /></el-select>
        <div class="steps">
          <template v-for="(sec, si) in draft.sections" :key="sec.id">
            <div class="cap"><input v-model="sec.title" aria-label="章节名称" /><button title="在这一章加一步" @click="addStep(si)"><el-icon><Plus /></el-icon></button></div>
            <button v-for="(st, i) in sec.steps" :key="st.id" class="step" :class="{ on: st === step }" @click="pick(st)"><i :class="status(st.id)" /><span class="ellipsis grow">{{ st.title }}</span><span class="num muted">{{ clock(estimateMs(st.say)) }}</span><span class="mv"><b title="上移" @click.stop="move(si, i, -1)">↑</b><b title="下移" @click.stop="move(si, i, 1)">↓</b></span></button>
          </template>
          <button class="ghost" @click="addSection"><el-icon><Plus /></el-icon>加一章</button>
        </div>
      </aside>

      <section class="panel edit">
        <header>
          <input v-model="draft.title" class="title" aria-label="脚本名称" /><span class="muted num">约 {{ minutesAt(scriptMinutes(draft), app.settings.player.rate) }} 分钟</span>
          <el-dropdown trigger="click" @command="more"><button class="ghost" title="更多"><el-icon><MoreFilled /></el-icon></button><template #dropdown><el-dropdown-menu><el-dropdown-item command="info">脚本信息</el-dropdown-item><el-dropdown-item command="draft">AI 起草讲解词</el-dropdown-item><el-dropdown-item command="yaml">编辑源文件</el-dropdown-item><el-dropdown-item command="folder">打开产品包文件夹</el-dropdown-item><el-dropdown-item command="delete" divided>删除脚本</el-dropdown-item></el-dropdown-menu></template></el-dropdown>
          <el-button :loading="busy === 'voice'" @click="voice">生成语音</el-button>
          <el-button :loading="busy === 'dry'" @click="dry">试跑</el-button>
          <el-button type="primary" :disabled="!dirty" @click="saveIt">保存</el-button>
        </header>
        <div v-if="dryRows.length" class="dry" :class="{ bad: failed.length }"><b>{{ busy === 'dry' ? `正在试跑，${dryRows.length} / ${total}` : failed.length ? `${failed.length} 步有问题` : `${dryRows.length} 步都通过了` }}</b><ul v-if="failed.length"><li v-for="r in failed" :key="r.id"><button class="link" @click="pickId(r.id)">{{ r.title }}</button> {{ r.problems.join('；') }}</li></ul><button class="muted" @click="dryRows = []">收起</button></div>

        <div v-if="step" class="form">
          <div class="row"><el-input v-model="step.title" maxlength="40" placeholder="步骤名称" class="grow" /><el-checkbox v-model="step.must">必讲</el-checkbox><el-button :loading="busy === 'step'" @click="tryStep">试这一步</el-button><el-button @click="removeStep"><el-icon><Delete /></el-icon></el-button></div>
          <label>讲解词 <span class="muted small">念出来约 {{ clock(estimateMs(step.say) / app.settings.player.rate) }}</span><button class="link small" @click="hear">试听</button></label>
          <el-input v-model="step.say" type="textarea" :autosize="{ minRows: 4, maxRows: 12 }" placeholder="像当面讲给客户听那样写，一句话别太长" />
          <label>提示自己 <span class="muted small">只有讲的人看得到</span></label>
          <el-input v-model="step.cue" type="textarea" autosize placeholder="比如：这里停一下，等客户看清楚" />

          <label>操作 <el-select v-model="step.timing" size="small" class="timing"><el-option value="with" label="边做边讲" /><el-option value="before" label="先做再讲" /><el-option value="after" label="讲完再做" /></el-select><button class="link small" @click="edit('actions')">编辑</button></label>
          <ul class="acts"><li v-for="(a, i) in step.actions" :key="i"><span class="tag" :class="{ warn: a.writes }">{{ DO[a.do] ?? a.do }}</span><span class="ellipsis grow">{{ actText(a) }}</span><span v-if="a.writes" class="muted small">会改数据</span><button v-if="'target' in a && a.target" class="link small" @click="attempt(() => api.locate(pack!.id, (a as any).target))">在页面上看</button></li><li v-if="!step.actions.length" class="muted">只讲，不操作</li></ul>

          <label>逐条圈出的要点 <button class="link small" @click="step.points.push({ text: '' })">加一条</button><button v-if="step.points.length" class="link small" @click="edit('points')">编辑位置</button></label>
          <div v-for="(p, i) in step.points" :key="i" class="row"><el-input v-model="p.text" class="grow" placeholder="要点" /><button v-if="p.target" class="link small" @click="attempt(() => api.locate(pack!.id, p.target!))">在页面上看</button><span v-else class="muted small">没有位置</span><button class="muted" title="删除" @click="step.points.splice(i, 1)"><el-icon><Close /></el-icon></button></div>

          <label>客户可能会问 <button class="link small" @click="step.qa.push({ q: '', a: '' })">加一条</button></label>
          <div v-for="(x, i) in step.qa" :key="i" class="qa"><el-input v-model="x.q" placeholder="问题" /><el-input v-model="x.a" type="textarea" autosize placeholder="怎么回答" /><button class="muted" title="删除" @click="step.qa.splice(i, 1)"><el-icon><Close /></el-icon></button></div>

          <label>做完后页面应该 <button class="link small" @click="edit('check')">{{ step.check ? '编辑' : '设置' }}</button></label><p class="muted small">{{ step.check ? describe(step.check) : '没有设置。设置后，操作没成功时能及时发现。' }}</p>
          <label>操作失败时 <el-select v-model="step.onFail" size="small" class="timing"><el-option value="fallback" label="放备用图，继续讲" /><el-option value="skip" label="跳过这一步" /><el-option value="stop" label="停下来等我" /></el-select><span class="muted small">{{ step.fallbackImage ? '已有备用图' : '没有备用图，试跑时可以自动截取' }}</span></label>
          <label>带练题 <button class="link small" @click="edit('train')">{{ step.train ? '编辑' : '设置' }}</button></label><p class="muted small">{{ step.train ? step.train.task : '没有设置时，按这一步的操作自动出题。' }}</p>
        </div>
      </section>
    </div>
    <div v-else class="page-body"><div v-if="pack" class="empty panel"><h3>{{ pack.name }}还没有脚本</h3><p>打开软件照平时演示那样操作一遍，助手会录下每一步，再根据资料起草讲解词，你来改。</p><el-button type="primary" @click="add('record')">录一遍操作</el-button></div></div>

    <el-dialog v-model="dlg.record" title="录一遍操作" width="520"><Form :fields="recFields" v-model="rec" /><el-checkbox v-model="rec.draft">录完后让 AI 起草讲解词</el-checkbox><template #footer><el-button @click="dlg.record = false">取消</el-button><el-button type="primary" :loading="busy === 'rec'" @click="startRec">开始录制</el-button></template></el-dialog>
    <el-dialog v-model="dlg.condense" title="从长脚本改短" width="560"><p class="muted" style="margin-bottom: 12px">从“{{ draft?.title }}”里挑出适合这次听众的步骤，操作不变，讲解词重写。生成后请自己看一遍。</p><Form :fields="conFields" v-model="con" /><template #footer><el-button @click="dlg.condense = false">取消</el-button><el-button type="primary" :loading="busy === 'condense'" @click="doCondense">生成</el-button></template></el-dialog>
    <el-dialog v-model="dlg.blank" title="空白脚本" width="480"><Form :fields="blankFields" v-model="blank" /><template #footer><el-button @click="dlg.blank = false">取消</el-button><el-button type="primary" @click="doBlank">创建</el-button></template></el-dialog>
    <el-dialog v-model="dlg.info" title="脚本信息" width="520"><Form v-if="draft" :fields="infoFields" v-model="draft" /><el-checkbox v-if="draft" v-model="draft.readPoints">讲完后把要点也念出来</el-checkbox></el-dialog>
    <el-dialog v-model="dlg.code" :title="CODE[code.what]" width="760" top="6vh"><p v-if="code.what !== 'yaml'" class="muted small" style="margin-bottom: 8px">写法见<a href="#" @click.prevent="api.openExternal('https://github.com/HoneyMeta/SmartPresales/blob/main/docs/pack-format.md')">产品包格式说明</a>。target 可以写多个，前面的找不到会试后面的。</p><el-input v-model="code.text" class="code" type="textarea" :rows="22" spellcheck="false" /><p v-if="code.error" class="err">{{ code.error }}</p><template #footer><el-button @click="dlg.code = false">取消</el-button><el-button type="primary" @click="applyCode">确定</el-button></template></el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ArrowDown, Close, Delete, MoreFilled, Plus } from '@element-plus/icons-vue';
import { describe } from '@smartpresales/core/engine/actions';
import { scriptMinutes } from '@smartpresales/core/engine/minutes';
import type { DryStep } from '@smartpresales/core/engine/preflight';
import type { Action, DemoScript, Step, Target } from '@smartpresales/core/pack/schema';
import { estimateMs } from '@smartpresales/core/speech/text';
import { ElMessageBox } from 'element-plus';
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import type { Result } from '../../shared/api.ts';
import { minutesAt } from '../../shared/rate.ts';
import { api, attempt, clock, on } from '../lib/api.ts';
import { app, currentPack as pack, nav } from '../lib/state.ts';
import { playSample } from '../lib/sound.ts';
import Form from '../parts/Form.vue';
import PackPicker from '../parts/PackPicker.vue';

type Code = 'actions' | 'points' | 'check' | 'train' | 'yaml';
const DO: Record<string, string> = { goto: '打开', click: '点击', type: '输入', select: '选择', press: '按键', hover: '悬停', scroll: '滚动', highlight: '圈出', unhighlight: '取消圈出', closeDialogs: '关闭弹窗', wait: '等待', fetch: '查数据' };
const CODE = { actions: '编辑操作', points: '编辑要点位置', check: '做完后页面应该', train: '带练题', yaml: '脚本源文件' };
const detail = ref<Result<'pack'> | null>(null), scriptId = ref(''), draft = ref<DemoScript | null>(null), step = ref<Step | null>(null), saved = ref(''), busy = ref('');
const scripts = computed(() => detail.value?.scripts ?? []), dirty = computed(() => !!draft.value && JSON.stringify(draft.value) !== saved.value);
const dryRows = ref<DryStep[]>([]), total = ref(0), failed = computed(() => dryRows.value.filter((r) => !r.ok)), status = (id: string) => { const r = dryRows.value.find((x) => x.id === id); return !r ? '' : r.ok ? 'ok' : 'bad'; };
const dlg = reactive({ record: false, condense: false, blank: false, info: false, code: false });

async function load(keep = scriptId.value) { detail.value = pack.value ? await api.pack(pack.value.id).catch(() => null) : null; const s = scripts.value.find((x) => x.id === keep) ?? scripts.value[0]; if (s) show(s); else draft.value = null; }
function show(s: DemoScript) { const old = step.value?.id; scriptId.value = s.id; draft.value = structuredClone(JSON.parse(JSON.stringify(s))); saved.value = JSON.stringify(draft.value); const all = draft.value!.sections.flatMap((x) => x.steps); step.value = all.find((x) => x.id === old) ?? all[0] ?? null; }
const leave = async () => !dirty.value || ElMessageBox.confirm('改动还没有保存，要丢掉吗？', '离开这个脚本', { confirmButtonText: '丢掉', cancelButtonText: '留下' }).then(() => true, () => false);
async function open(id: string) { if (await leave()) { dryRows.value = []; show(scripts.value.find((s) => s.id === id)!); } }
watch(() => pack.value?.id, () => { step.value = null; dryRows.value = []; void load(''); }, { immediate: true });
const pick = (s: Step) => { step.value = s; }, pickId = (id: string) => { const s = draft.value?.sections.flatMap((x) => x.steps).find((x) => x.id === id); if (s) step.value = s; };
async function saveIt() { const r = await attempt(() => api.saveScript(pack.value!.id, draft.value!, scriptId.value), '已保存'); if (r) await load(r.id); return !!r; }

const newId = (p: string) => { const used = new Set(draft.value!.sections.flatMap((x) => [x.id, ...x.steps.map((s) => s.id)])); let i = 1; while (used.has(p + i)) i++; return p + i; };
function addStep(si: number) { const s: Step = { id: newId('step-'), title: '新的一步', say: '', timing: 'with', actions: [], points: [], onFail: 'fallback', qa: [] }, list = draft.value!.sections[si]!.steps, at = list.indexOf(step.value!); list.splice(at < 0 ? list.length : at + 1, 0, s); step.value = list[at < 0 ? list.length - 1 : at + 1]!; }
function addSection() { draft.value!.sections.push({ id: newId('part-'), title: '新的一章', steps: [] }); addStep(draft.value!.sections.length - 1); }
function removeStep() { const secs = draft.value!.sections; for (const sec of secs) { const i = sec.steps.indexOf(step.value!); if (i < 0) continue; sec.steps.splice(i, 1); if (!sec.steps.length && secs.length > 1) secs.splice(secs.indexOf(sec), 1); step.value = sec.steps[i] ?? sec.steps[i - 1] ?? secs[0]?.steps[0] ?? null; return; } }
function move(si: number, i: number, by: number) { const secs = draft.value!.sections, a = secs[si]!.steps, to = i + by; if (to >= 0 && to < a.length) a.splice(to, 0, ...a.splice(i, 1)); else { const n = secs[si + by]; if (!n || a.length < 2) return; const [s] = a.splice(i, 1); if (by < 0) n.steps.push(s!); else n.steps.unshift(s!); } }
const targetText = (t?: Target): string => { const l = Array.isArray(t) ? t[0] : t; return !l ? '' : typeof l === 'string' ? l : l.name || l.text || l.label || l.placeholder || l.testid || l.css || l.xpath || l.role || ''; };
const actText = (a: Action) => { const x = a as any; return [x.url, targetText(x.target), x.text !== undefined ? `“${x.text}”` : '', x.option, x.keys, x.ms ? `${x.ms} 毫秒` : '', x.for ? describe(x.for) : ''].filter(Boolean).join('　'); };

// ── text editing of the structured parts ──
const code = reactive({ what: 'actions' as Code, text: '', error: '' });
async function edit(what: Code) { code.what = what; code.error = ''; code.text = what === 'yaml' ? await api.partYaml(draft.value) : await api.partYaml(step.value![what]); dlg.code = true; }
async function applyCode() {
  try { if (code.what === 'yaml') { const s = await api.parseScript(code.text); draft.value = s; step.value = s.sections[0]!.steps[0]!; } else (step.value as any)[code.what] = await api.parseStepPart(code.what, code.text); dlg.code = false; } catch (e) { code.error = (e as Error).message; }
}
async function more(c: string) {
  if (c === 'info') dlg.info = true; else if (c === 'yaml') await edit('yaml'); else if (c === 'folder') await api.openPackDir(pack.value!.id);
  else if (c === 'delete') { if (await ElMessageBox.confirm(`删除“${draft.value!.title}”？删除后不能恢复。`, '删除脚本', { type: 'warning', confirmButtonText: '删除' }).then(() => true, () => false)) { await attempt(() => api.deleteScript(pack.value!.id, scriptId.value), '已删除'); saved.value = JSON.stringify(draft.value); await load(''); } }
  else if (c === 'draft') { if (dirty.value && !(await saveIt())) return; const only = draft.value!.sections.some((s) => s.steps.some((x) => x.say)); const onlyEmpty = only ? await ElMessageBox.confirm('已经写好的讲解词怎么处理？', 'AI 起草讲解词', { confirmButtonText: '保留，只补空的', cancelButtonText: '全部重写', distinguishCancelAndClose: true }).then(() => true, (x) => (x === 'cancel' ? false : null)) : false; if (onlyEmpty === null) return; busy.value = 'draft'; const s = await attempt(() => api.draft(pack.value!.id, scriptId.value, { audience: draft.value!.audience, onlyEmpty }), '起草好了，看过没问题再保存'); busy.value = ''; if (s) { const id = step.value?.id; draft.value = s; if (id) pickId(id); } }
}

// ── trying it out ──
onUnmounted(on('dry', (d) => { if (d.scriptId !== scriptId.value) return; total.value = d.total; const i = dryRows.value.findIndex((x) => x.id === d.step.id); if (i < 0) dryRows.value.push(d.step); else dryRows.value[i] = d.step; }));
async function dry() { if (dirty.value && !(await saveIt())) return; const keep = await ElMessageBox.confirm('从头到尾快速走一遍，不放声音；会改数据的操作只检查、不执行。要顺便截取备用图吗？页面打不开时会用它顶上。', '试跑', { confirmButtonText: '试跑并截图', cancelButtonText: '只试跑', distinguishCancelAndClose: true }).then(() => true, (x) => (x === 'cancel' ? false : null)); if (keep === null) return; dryRows.value = []; busy.value = 'dry'; await attempt(() => api.dryRun(pack.value!.id, scriptId.value, keep)); busy.value = ''; if (keep) await load(); }
async function tryStep() { if (dirty.value && !(await saveIt())) return; busy.value = 'step'; const r = await attempt(() => api.tryStep(pack.value!.id, scriptId.value, step.value!.id)); busy.value = ''; if (r) { const i = dryRows.value.findIndex((x) => x.id === r.id); if (i < 0) dryRows.value.push(r); else dryRows.value[i] = r; } }
async function voice() {
  if (dirty.value && !(await saveIt())) return; const e = await attempt(() => api.estimateVoice(pack.value!.id, scriptId.value)); if (!e) return;
  if (!e.missing) { await ElMessageBox.alert(`${e.total} 段语音都已经有了${e.recorded ? `，其中 ${e.recorded} 段是下载的录音` : ''}，演示时直接播放，断网也能用。`, '讲解语音'); return; }
  const cost = e.free ? '不花钱，生成时间看电脑快慢。' : `约 ${e.missingChars} 个计费字符，由 ${e.engine} 收费。`;
  if (!(await ElMessageBox.confirm(`还有 ${e.missing} 步没有生成语音，${cost}生成过的不会重复收费。`, '生成讲解语音', { confirmButtonText: '生成' }).then(() => true, () => false))) return;
  busy.value = 'voice'; await attempt(() => api.prepareVoice(pack.value!.id, scriptId.value), '讲解语音已生成'); busy.value = '';
}
async function hear() { if (step.value?.say) await attempt(async () => { const c = await api.previewVoice(app.settings.voice.script, step.value!.say, pack.value!.id, true); await playSample(c.audio, c.mime); }); }

// ── new scripts ──
const audienceField = { key: 'audience', label: '讲给谁听', placeholder: '比如：机械加工厂的老板' }, idField = { key: 'id', label: '编号', placeholder: '小写字母、数字、短横线' };
const recFields = [{ key: 'title', label: '名称', placeholder: '比如：生产管理讲解' }, idField, { key: 'url', label: '从哪一页开始', placeholder: '/ 或完整网址' }, audienceField];
const conFields = [{ key: 'title', label: '名称' }, idField, { key: 'minutes', label: '时长（分钟）', type: 'number' }, audienceField, { key: 'focus', label: '重点讲什么', placeholder: '比如：降低库存、按时交货' }];
const blankFields = [{ key: 'title', label: '名称' }, idField], infoFields = [{ key: 'desc', label: '一句话介绍' }, { key: 'audience', label: '讲给谁听' }, { key: 'industry', label: '行业' }];
const rec = reactive({ title: '', id: '', url: '/', audience: '', draft: true }), con = reactive({ title: '', id: '', minutes: 10, audience: '', focus: '' }), blank = reactive({ title: '', id: '' });
const recording = ref(false), count = ref(0), last = ref(''), finishing = ref(false);
async function add(c: string) { if (!(await leave())) return; const id = `script-${scripts.value.length + 1}`; if (c === 'record') { Object.assign(rec, { title: '', id, url: '/' }); dlg.record = true; } else if (c === 'condense') { Object.assign(con, { title: '', id: `${scriptId.value}-short` }); dlg.condense = true; } else { Object.assign(blank, { title: '', id }); dlg.blank = true; } }
onUnmounted(on('recorded', (e) => { count.value = e.count; last.value = e.last; }));
async function startRec() { if (!rec.title.trim()) rec.title = '新录的脚本'; busy.value = 'rec'; const ok = await attempt(async () => { await api.startRecording(pack.value!.id, rec.url); return true; }); busy.value = ''; if (ok) { count.value = 0; last.value = ''; recording.value = true; dlg.record = false; } }
async function finishRec() { finishing.value = true; const r = await attempt(() => api.stopRecording(pack.value!.id, { ...rec }), (x) => `录好了，共 ${x.steps} 步`); finishing.value = false; if (!r) return; recording.value = false; if (r.note) await ElMessageBox.alert(`录制已保存，但讲解词没有起草成功：${r.note}`, '讲解词'); await load(r.id); }
async function cancelRec() { recording.value = false; await attempt(() => api.cancelRecording()); }
if (nav.arg === 'record') { nav.arg = ''; void add('record'); }
async function doCondense() { busy.value = 'condense'; const id = await attempt(() => api.condense(pack.value!.id, scriptId.value, { ...con, minutes: Math.round((Number(con.minutes) || 10) * app.settings.player.rate), title: con.title.trim() || '精简版' }), '生成好了，请检查讲解词'); busy.value = ''; if (id) { dlg.condense = false; await load(id); } }
async function doBlank() { const s: DemoScript = { id: blank.id, title: blank.title.trim() || '新脚本', desc: '', audience: '', industry: '', vars: {}, sections: [{ id: 'part-1', title: '第一章', steps: [{ id: 'step-1', title: '打开首页', say: '', timing: 'with', actions: [{ do: 'goto', url: '/' }], points: [], onFail: 'fallback', qa: [] }] }] }; if (scripts.value.some((x) => x.id === s.id)) { await attempt(async () => { throw new Error('这个编号已经用过了'); }); return; } const r = await attempt(() => api.saveScript(pack.value!.id, s)); if (r) { dlg.blank = false; await load(r.id); } }
</script>

<style scoped>
.rec { margin: 0 28px 14px; display: flex; align-items: center; gap: 14px; padding: 12px 18px; border-color: var(--sp-bad); } .blink { width: 12px; height: 12px; border-radius: 50%; background: var(--sp-bad); animation: b 1.2s infinite; } @keyframes b { 50% { opacity: 0.25; } }
.work { display: grid; grid-template-columns: 290px minmax(0, 1fr); gap: 16px; overflow: hidden; padding-bottom: 18px; }
.tree { display: flex; flex-direction: column; min-height: 0; padding: 12px; gap: 10px; } .steps { overflow: auto; flex: 1; margin: 0 -6px; padding: 0 6px; }
.cap { display: flex; align-items: center; margin-top: 10px; color: var(--sp-text-3); } .cap input { flex: 1; min-width: 0; border: 0; background: none; font: 12.5px var(--sp-font); color: inherit; padding: 2px 6px; } .cap input:focus { outline: none; background: var(--sp-surface-3); border-radius: 5px; }
.step { width: 100%; display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 7px; text-align: left; } .step:hover { background: var(--sp-surface-3); } .step.on { background: var(--sp-primary-soft); color: var(--sp-primary); font-weight: 600; } .step i { width: 6px; height: 6px; border-radius: 50%; background: transparent; flex: none; } .step i.ok { background: var(--sp-ok); } .step i.bad { background: var(--sp-bad); } .step .num { font-size: 12px; font-weight: 400; }
.mv { display: none; gap: 4px; } .step:hover .mv { display: inline-flex; } .step:hover .num { display: none; } .mv b { padding: 0 4px; font-weight: 400; } .mv b:hover { color: var(--sp-primary); }
.edit { display: flex; flex-direction: column; min-height: 0; } .edit > header { gap: 8px; } .title { flex: 1; min-width: 0; border: 0; font: 600 16px var(--sp-font); color: var(--sp-text); background: none; padding: 4px 6px; margin-left: -6px; border-radius: 6px; } .title:focus { outline: none; background: var(--sp-surface-3); }
.dry { padding: 10px 16px; background: var(--sp-ok-soft); color: var(--sp-ok-ink); display: flex; gap: 14px; align-items: flex-start; } .dry.bad { background: var(--sp-warn-soft); color: var(--sp-warn-ink); } .dry ul { flex: 1; max-height: 130px; overflow: auto; } .dry > button { margin-left: auto; }
.form { padding: 16px 20px 28px; overflow: auto; display: grid; gap: 8px; align-content: start; } .form > label { display: flex; align-items: center; gap: 12px; font-weight: 600; margin-top: 14px; } .form > label .small { font-weight: 400; } .timing { width: 150px; }
.acts { display: grid; gap: 4px; } .acts li { display: flex; align-items: center; gap: 10px; padding: 6px 10px; background: var(--sp-surface-2); border-radius: 7px; min-width: 0; }
.qa { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) 20px; gap: 8px; align-items: start; } .qa button { height: 32px; } .err { color: var(--sp-bad-ink); margin-top: 8px; white-space: pre-wrap; }
</style>
