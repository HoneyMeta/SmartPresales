<template>
  <div class="page" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="drop">
    <div class="page-head">
      <div class="grow">
        <h1>知识库</h1>
        <p v-if="release">版本 {{ releaseLabel(release) }} · {{ release.documents }} 份资料<template v-if="release.answers">、{{ release.answers }} 条标准问答</template> · {{ release.checkedAt ? when(release.checkedAt) + ' 检查' : '等待检查' }}</p>
        <p v-else>选择产品后，可查阅资料和验证问答。</p>
      </div>
      <el-button v-if="app.team.user" :loading="resources.checking" @click="sync">检查更新</el-button>
      <PackPicker />
      <el-dropdown v-if="!app.selected" trigger="click" @command="add"><el-button type="primary" :loading="busy">添加资料<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button><template #dropdown><el-dropdown-menu><el-dropdown-item command="files">选择文件</el-dropdown-item><el-dropdown-item command="folder">选择文件夹</el-dropdown-item><el-dropdown-item command="url">抓取网页</el-dropdown-item><el-dropdown-item command="note">写一条</el-dropdown-item></el-dropdown-menu></template></el-dropdown>
    </div>
    <div class="page-body cols">
      <section class="panel">
        <header><el-radio-group v-model="tab" size="small"><el-radio-button value="docs">资料 {{ rows.length }}</el-radio-button><el-radio-button v-if="!app.selected" value="qa">固定口径</el-radio-button></el-radio-group><span class="grow" /><template v-if="tab === 'docs'"><span v-if="stats?.stale && stats.embedder" class="tag warn">{{ stats.stale }} 段待重建</span><span v-else-if="stats && !stats.embedder" class="tag warn" title="没有向量模型时只按关键词查找">只按关键词查找 <button class="link" @click="go('settings', 'offline')">下载模型</button></span><button class="ghost" @click="attempt(() => api.rebuildIndex(), '索引已重建')">重建索引</button></template><el-button v-else type="primary" size="small" :disabled="!qaDirty" @click="saveQa">保存</el-button></header>

        <template v-if="tab === 'docs'">
          <div v-if="over" class="dropzone">松开鼠标，添加到“{{ pack?.name ?? '通用资料' }}”</div>
          <ul class="docs"><li v-for="d in rows" :key="d.id"><span class="ext">{{ ext(d) }}</span><div class="grow"><button class="name ellipsis" :title="d.uri" @click="api.openDoc(d.uri)">{{ d.title }}</button><p class="muted small"><template v-if="d.status === 'error'"><span class="bad">{{ d.error }}</span></template><template v-else-if="d.status !== 'ready'">正在整理…</template><template v-else>{{ d.chunks }} 段，{{ d.origin.startsWith('pack:') ? '产品包自带' : d.origin === 'user' ? '所有产品通用' : '自己添加' }}</template><span v-for="w in d.warnings.slice(0, 2)" :key="w" class="warnline"> {{ w }}</span></p></div><button v-if="!d.origin.startsWith('pack:')" class="muted act" title="重新读取" @click="attempt(() => api.refreshDocs([d.id]), '已更新').then(load)"><el-icon><Refresh /></el-icon></button><button v-if="!d.origin.startsWith('pack:')" class="muted act" title="移除" @click="remove(d)"><el-icon><Delete /></el-icon></button></li></ul>
          <div v-if="!rows.length" class="empty"><h3>还没有资料</h3><p>把产品手册、方案、常见问题拖进来就行。支持 Word、PDF、PPT、Excel、Markdown、网页和图片。</p></div>
        </template>

        <div v-else-if="qa && !app.selected" class="qa">
          <h3>不能随便答的话题</h3><p class="muted small">问到这些词，只念写好的答复，不让模型发挥。</p>
          <div v-for="(x, i) in qa.sensitive" :key="'s' + i" class="card"><div class="row"><el-input v-model="x.topic" placeholder="话题，比如：价格" style="width: 160px" /><el-select v-model="x.keywords" multiple filterable allow-create default-first-option :reserve-keyword="false" placeholder="触发词，输入后回车" class="grow" /><button class="muted" title="删除" @click="qa.sensitive.splice(i, 1)"><el-icon><Close /></el-icon></button></div><el-input v-model="x.reply" type="textarea" autosize placeholder="答复" /></div>
          <button class="ghost" @click="qa.sensitive.push({ topic: '', keywords: [], reply: '' })"><el-icon><Plus /></el-icon>加一个话题</button>
          <h3>标准问答</h3><p class="muted small">问法接近时直接用这里的答案，比翻资料更快、更准。</p>
          <div v-for="(x, i) in qa.answers" :key="'a' + i" class="card"><div class="row"><el-select v-model="x.q" multiple filterable allow-create default-first-option :reserve-keyword="false" placeholder="客户会怎么问，可以写几种问法" class="grow" /><button class="muted" title="删除" @click="qa.answers.splice(i, 1)"><el-icon><Close /></el-icon></button></div><el-input v-model="x.a" type="textarea" autosize placeholder="怎么答" /></div>
          <button class="ghost" @click="qa.answers.push({ id: `qa-${Date.now().toString(36)}`, q: [], a: '', tags: [] })"><el-icon><Plus /></el-icon>加一条问答</button>
          <h3>答不上来时</h3><el-input v-model="qa.unknownReply" type="textarea" autosize />
        </div>
      </section>

      <aside class="panel test">
        <header>试着问一问</header>
        <form class="panel-body" @submit.prevent="ask"><el-input v-model="q" placeholder="客户会问什么" clearable /><el-button type="primary" native-type="submit" :loading="asking">提问</el-button></form>
        <div v-if="answer" class="answer"><p class="selectable">{{ answer.text || answer.error }}</p>
          <div class="row wrap small"><span class="tag" :class="KIND[answer.kind].c">{{ KIND[answer.kind].t }}</span><span class="muted">{{ (answer.ms.total / 1000).toFixed(1) }} 秒<template v-if="answer.kind === 'answered'">，把握 {{ Math.round(answer.confidence * 100) }}%</template></span></div>
          <h4 v-if="answer.sources.length">依据</h4><blockquote v-for="s in answer.sources" :key="s.n"><b>{{ [s.title, ...s.path].join(' › ') }}{{ s.locator ? `（${s.locator}）` : '' }}</b><p class="selectable">{{ s.quote }}</p></blockquote>
          <template v-if="answer.dropped?.length"><h4>没有念出来的话（资料里找不到依据）</h4><p v-for="(d, i) in answer.dropped" :key="i" class="muted small selectable">{{ d.text }}（{{ d.why }}）</p></template>
          <details v-if="answer.hits.length"><summary class="muted small">查到的 {{ answer.hits.length }} 段资料</summary><div v-for="h in answer.hits" :key="h.chunkId" class="hit"><b>{{ [h.title, ...h.path].join(' › ') }}</b> <span class="num muted small">{{ h.score.toFixed(2) }}</span><p class="selectable">{{ h.text.slice(0, 220) }}</p></div></details>
          <button v-if="answer.kind === 'unknown' || answer.kind === 'error'" class="link" @click="teach">把这个问题写进标准问答</button>
        </div>
        <p v-else class="muted panel-body hint">问几个真实客户问过的问题，看看答得对不对、依据是哪一段。</p>
      </aside>
    </div>
    <el-dialog v-model="dlg.url" title="抓取网页" width="520"><Form v-model="web" :fields="[{ key: 'url', label: '网址', placeholder: 'https://' }, { key: 'maxPages', label: '最多几页', type: 'number' }]" /><el-checkbox v-model="web.deep">连同这个地址下面的链接一起抓</el-checkbox><template #footer><el-button @click="dlg.url = false">取消</el-button><el-button type="primary" @click="addUrl">抓取</el-button></template></el-dialog>
    <el-dialog v-model="dlg.note" title="写一条" width="600"><Form v-model="note" :fields="[{ key: 'title', label: '标题' }, { key: 'text', label: '内容', type: 'area' }]" /><template #footer><el-button @click="dlg.note = false">取消</el-button><el-button type="primary" @click="addNote">保存</el-button></template></el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ArrowDown, Close, Delete, Plus, Refresh } from '@element-plus/icons-vue';
import type { QaFile } from '@smartpresales/core/pack/schema';
import type { Answer, DocInfo } from '@smartpresales/core/rag/types';
import { ElMessageBox } from 'element-plus';
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import type { Result } from '../../shared/api.ts';
import { api, attempt, bridge, on, when } from '../lib/api.ts';
import { app, currentPack as pack, go } from '../lib/state.ts';
import Form from '../parts/Form.vue';
import { resources, releaseLabel, updateKnowledge } from '../lib/resources.ts';
import PackPicker from '../parts/PackPicker.vue';

const KIND = { answered: { t: '根据资料回答', c: 'ok' }, fixed: { t: '标准问答', c: 'pri' }, sensitive: { t: '固定口径', c: 'warn' }, unknown: { t: '没有依据，没有乱答', c: 'warn' }, error: { t: '出错', c: 'bad' } };
const release = computed(() => resources.releases.find(r => r.pack === pack.value?.id));
watch(() => [release.value?.hash, release.value?.extraHash].join(), () => { void load(); if (!qaDirty.value) void loadQa(); });
async function sync() {
  await updateKnowledge();
  await load();
  if (resources.error) resources.open = true;
}
const tab = ref<'docs' | 'qa'>('docs'), docs = ref<DocInfo[]>([]), stats = ref<Result<'docs'>['stats']>(), over = ref(false), q = ref(''), asking = ref(false), answer = ref<Answer | null>(null), qa = ref<QaFile | null>(null), qaSaved = ref('');
const busy = computed(() => app.tasks.some((t) => t.id === 'kb')), qaDirty = computed(() => !!qa.value && JSON.stringify(qa.value) !== qaSaved.value);
const rows = computed(() => { const id = pack.value?.id; return docs.value.filter((d) => d.origin === 'user' || (id && (d.origin === `pack:${id}` || d.origin === `user:${id}`))); });
const ext = (d: DocInfo) => (/^https?:/.test(d.uri) ? '网页' : (d.uri.split('.').pop() ?? '').slice(0, 5).toUpperCase());
async function load() { const r = await api.docs().catch(() => null); if (r) { docs.value = r.docs; stats.value = r.stats; } }
async function loadQa() { qa.value = pack.value ? JSON.parse(JSON.stringify((await api.pack(pack.value.id)).qa)) : null; qaSaved.value = JSON.stringify(qa.value); }
watch(() => pack.value?.id, () => { answer.value = null; void loadQa(); }, { immediate: true }); void load();
let timer = 0; onUnmounted(on('task', (t) => { if (t.id !== 'kb') return; clearTimeout(timer); timer = window.setTimeout(load, t.state === 'running' ? 1500 : 50); }));

const dlg = reactive({ url: false, note: false }), web = reactive({ url: '', maxPages: 20, deep: false }), note = reactive({ title: '', text: '' });
const added = (r: DocInfo[]) => { void load(); const bad = r.filter((d) => d.status === 'error').length; return r.length ? `处理了 ${r.length} 份资料${bad ? `，${bad} 份没有成功` : ''}` : ''; };
async function add(c: string) { if (c === 'files') await attempt(() => api.addFiles(pack.value?.id), added); else if (c === 'folder') await attempt(() => api.addFolder(pack.value?.id), added); else if (c === 'url') dlg.url = true; else dlg.note = true; }
async function drop(e: DragEvent) { over.value = false; if (app.selected) return; const p = [...(e.dataTransfer?.files ?? [])].map((f) => bridge.pathOf(f)).filter(Boolean); if (p.length) await attempt(() => api.addPaths(p, pack.value?.id), added); }
async function addUrl() { dlg.url = false; await attempt(() => api.addUrl({ url: web.url.trim(), depth: web.deep ? 2 : 0, maxPages: web.deep ? web.maxPages : 1 }, pack.value?.id), added); }
async function addNote() { const r = await attempt(() => api.addNote({ ...note }, pack.value?.id), added); if (r) { dlg.note = false; note.title = note.text = ''; } }
async function remove(d: DocInfo) { if (await ElMessageBox.confirm(`把“${d.title}”从知识库移除？原文件不会删除。`, '移除资料', { confirmButtonText: '移除' }).then(() => true, () => false)) { await attempt(() => api.removeDocs([d.id])); await load(); } }
async function ask() { const t = q.value.trim(); if (!t) return; asking.value = true; const a = await attempt(() => api.askTest(t, pack.value?.id)); asking.value = false; if (a) answer.value = a; }
async function saveQa() { const x = qa.value!; x.sensitive = x.sensitive.filter((s) => s.keywords.length && s.reply.trim()).map((s) => ({ ...s, topic: s.topic.trim() || s.keywords[0]! })); x.answers = x.answers.filter((a) => a.q.length && a.a.trim()); if (await attempt(async () => { await api.saveQa(pack.value!.id, x); return true; }, '已保存')) await loadQa(); }
function teach() { if (!qa.value) return; tab.value = 'qa'; qa.value.answers.push({ id: `qa-${Date.now().toString(36)}`, q: [q.value.trim()], a: '', tags: [] }); }
</script>

<style scoped>
.cols { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 16px; overflow: hidden; padding-bottom: 18px; } .cols > * { min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.docs { overflow: auto; padding: 6px 8px; } .docs li { display: flex; align-items: center; gap: 12px; padding: 8px; border-radius: 8px; } .docs li:hover { background: var(--sp-surface-2); } .docs .act { opacity: 0; } .docs li:hover .act, .docs .act:focus-visible { opacity: 1; }
.ext { width: 46px; text-align: center; font-size: 11px; line-height: 24px; border-radius: 5px; background: var(--sp-surface-3); color: var(--sp-text-2); flex: none; } .name { display: block; max-width: 100%; font-weight: 500; text-align: left; } .name:hover { color: var(--sp-primary); } .bad { color: var(--sp-bad-ink); } .warnline { color: var(--sp-warn-ink); }
.dropzone { margin: 12px; padding: 28px; text-align: center; border: 2px dashed var(--sp-cyan); border-radius: 12px; color: var(--sp-primary); background: var(--sp-primary-soft); }
.qa { overflow: auto; padding: 16px; display: grid; gap: 10px; align-content: start; } .qa h3 { font-size: 15px; margin-top: 8px; } .card { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--sp-border); border-radius: 10px; }
.test form { display: flex; gap: 8px; padding-bottom: 8px; } .answer { overflow: auto; padding: 8px 16px 18px; display: grid; gap: 10px; align-content: start; } .answer > p { font-size: 15.5px; line-height: 1.8; } h4 { font-size: 13px; } blockquote { margin: 0; padding: 8px 12px; border-left: 3px solid var(--sp-cyan); background: var(--sp-surface-2); border-radius: 0 8px 8px 0; font-size: 13px; } blockquote p { color: var(--sp-text-2); } .hit { padding: 8px 0; border-top: 1px solid var(--sp-hairline); font-size: 12.5px; } .hit p { color: var(--sp-text-3); } summary { cursor: pointer; } .hint { padding-top: 4px; }
</style>
