<template>
  <!-- Vendors on the left, one vendor's key, address and models on the right. -->
  <div class="wrap panel">
    <RelaySettings ref="relay" @saved="selectRelay" />
    <aside>
      <el-button type="primary" plain @click="relay?.show()">配置中转站</el-button>
      <el-input v-model="find" placeholder="搜索" clearable size="small"><template #prefix><el-icon><Search /></el-icon></template></el-input>
      <ul><li v-for="p in shown" :key="p.id"><button :class="{ on: p.id === cur?.id }" @click="id = p.id"><i class="logo" :style="{ background: hue(p.id) }">{{ p.name.slice(0, 1) }}</i><span class="grow ellipsis">{{ p.name }}</span><span v-if="p.enabled" class="dot" :class="usable(p) ? 'ok' : 'warn'" :title="usable(p) ? '已启用' : '还没有填写 Key'" /></button></li></ul>
      <button class="ghost" @click="add"><el-icon><Plus /></el-icon>添加服务商</button>
    </aside>
    <section v-if="cur">
      <header><h2>{{ cur.name }}</h2><a v-if="info?.docUrl" href="#" class="small" @click.prevent="api.openExternal(info.docUrl)">接口文档</a><span class="grow" /><button v-if="cur.preset === 'custom'" class="ghost" @click="remove">删除</button><el-switch :model-value="cur.enabled" aria-label="启用" @update:model-value="(v: any) => change({ enabled: !!v })" /></header>
      <div v-if="cur.id.startsWith('relay-')" class="relay">
        <p class="muted">兼容 OpenAI 对话接口，可在演示中根据知识库回答提问。</p>
        <dl>
          <dt>接口地址</dt><dd>{{ cur.baseUrl }}</dd>
          <dt>API Key</dt><dd>{{ tails.length ? '本机已加密保存' : '当前账号未配置' }}</dd>
          <dt>实时问答模型</dt><dd>{{ app.settings.use.answer?.provider === cur.id ? app.settings.use.answer.model : cur.models[0]?.id }}</dd>
          <dt>问答状态</dt><dd><span v-if="cur.enabled && tails.length && app.settings.use.answer?.provider === cur.id" class="tag ok">已用于实时问答</span><span v-else>{{ !cur.enabled ? '已停用' : !tails.length ? '请填写密钥' : '当前未选用' }}</span></dd>
        </dl>
        <div class="row"><el-button type="primary" @click="relay?.show(cur.id)">修改或测试中转站</el-button><el-button v-if="tails.length" @click="clearKey">清除密钥</el-button></div>
        <p class="small muted">每个账号单独保存密钥。更换中转站地址后，可从左侧列表切回原中转站。</p>
      </div>
      <template v-else>
      <p v-if="info?.hint" class="muted hint">{{ info.hint }}</p>

      <template v-if="cur.preset === 'custom'"><label>名称</label><el-input :model-value="cur.name" @change="(v: string) => change({ name: v.trim() || '自定义服务' })" /></template>
      <template v-if="!info?.local">
        <label>API Key <span v-if="tails.length" class="muted small">已保存 {{ tails.length }} 个：{{ tails.map((t) => '…' + t).join('、') }}</span></label>
        <div class="row"><el-input v-model="key" :type="see ? 'text' : 'password'" autocomplete="off" :placeholder="tails.length ? '输入新的 Key 会替换已保存的' : '粘贴 API Key'" @keyup.enter="saveKey"><template #suffix><button :title="see ? '隐藏' : '显示'" @click="see = !see"><el-icon><component :is="see ? Hide : View" /></el-icon></button></template></el-input><el-button v-if="key.trim()" type="primary" @click="saveKey">保存</el-button><el-button v-else :loading="checking" :disabled="!tails.length" @click="check()">检测</el-button><button v-if="tails.length && !key" class="ghost" @click="clearKey">清除</button></div>
        <p class="small"><a v-if="info?.keyUrl" href="#" @click.prevent="api.openExternal(info.keyUrl)">去获取密钥</a><span class="muted"> 多个 Key 用逗号隔开，一个用完自动换下一个。Key 加密保存在这台电脑上，不会进产品包和日志。</span></p>
      </template>
      <ul v-if="results.length" class="res"><li v-for="r in results" :key="r.tail"><el-icon :class="r.ok ? 'ok' : 'bad'"><component :is="r.ok ? CircleCheckFilled : CircleCloseFilled" /></el-icon><span v-if="r.tail" class="num">…{{ r.tail }}</span>{{ r.message }}</li></ul>

      <label>接口地址 <button v-if="info && info.baseUrl && cur.baseUrl !== info.baseUrl" class="link small" @click="change({ baseUrl: info.baseUrl })">恢复默认</button></label>
      <el-input :model-value="cur.baseUrl" placeholder="https://…/v1" spellcheck="false" @change="(v: string) => change({ baseUrl: v.trim() })" />
      <p v-if="cur.baseUrl && !['volcengine-speech', 'fish'].includes(cur.preset)" class="muted small">实际请求 {{ preview }}</p>

      <label>模型 <span class="muted small">{{ cur.models.length }}</span><span class="grow" /><button class="link small" :disabled="fetching" @click="fetchList">{{ fetching ? '正在拉取…' : '拉取模型列表' }}</button><button class="link small" @click="addModel">手动添加</button></label>
      <div v-for="g in groups" :key="g.kind" class="group"><h4>{{ KIND[g.kind] }}</h4><ul><li v-for="m in g.models" :key="m.id"><span class="grow ellipsis" :title="m.id">{{ m.id }}</span><span v-if="m.vision" class="tag">能看图</span><span v-if="m.note" class="muted small">{{ m.note }}</span><span v-for="u in usedFor(m)" :key="u" class="tag pri">{{ u }}</span><button v-if="m.kind === 'chat'" class="link small" @click="check(m.id)">检测</button><button class="muted" title="移除" @click="change({ models: cur!.models.filter((x) => x !== m) })"><el-icon><Close /></el-icon></button></li></ul></div>
      <p v-if="!cur.models.length" class="muted">填好 Key 后点“拉取模型列表”。</p>
      </template>
    </section>

    <el-dialog v-model="pickOpen" :title="`${cur?.name} 的模型`" width="620"><el-input v-model="pickFind" placeholder="搜索模型" clearable /><ul class="picks"><li v-for="m in pickShown" :key="m.id"><el-checkbox :model-value="picked.has(m.id)" @update:model-value="(v: any) => (v ? picked.add(m.id) : picked.delete(m.id))">{{ m.id }}</el-checkbox><span class="tag">{{ KIND[m.kind] }}</span><span v-if="m.vision" class="tag">能看图</span></li></ul><template #footer><span class="muted small" style="margin-right: 12px">选中 {{ picked.size }} 个</span><el-button @click="pickOpen = false">取消</el-button><el-button type="primary" @click="takePicked">确定</el-button></template></el-dialog>
  </div>
</template>

<script setup lang="ts">
import { CircleCheckFilled, CircleCloseFilled, Close, Hide, Plus, Search, View } from '@element-plus/icons-vue';
import { normalizeBaseUrl } from '@smartpresales/core/llm/client';
import { guessModel, type KeyCheck, type ModelInfo, type ModelKind } from '@smartpresales/core/llm/providers';
import { ElMessageBox } from 'element-plus';
import { computed, reactive, ref, watch } from 'vue';
import type { Result } from '../../shared/api.ts';
import type { ModelRef, ProviderConfig } from '../../shared/settings.ts';
import { api, attempt } from '../lib/api.ts';
import { app, save } from '../lib/state.ts';
import RelaySettings from '../parts/RelaySettings.vue';

const relay = ref<InstanceType<typeof RelaySettings>>();
function selectRelay(provider: string) { find.value = ''; id.value = provider; }

const KIND: Record<ModelKind, string> = { chat: '对话', embed: '向量', rerank: '重排', tts: '语音合成', asr: '语音识别' };
const providers = computed(() => app.settings.providers), tailsOf = (p: ProviderConfig) => app.secrets['provider:' + p.id] ?? [], usable = (p: ProviderConfig) => tailsOf(p).length > 0 || ['ollama', 'lmstudio'].includes(p.preset);
const id = ref(app.settings.use.answer?.provider && providers.value.some(p => p.id === app.settings.use.answer?.provider) ? app.settings.use.answer.provider : providers.value.find((p) => p.enabled)?.id ?? providers.value[0]!.id), find = ref(''), key = ref(''), see = ref(false), info = ref<Result<'presetInfo'>>(), results = ref<KeyCheck[]>([]), checking = ref(false), fetching = ref(false);
const shown = computed(() => { const q = find.value.trim().toLowerCase(); return [...providers.value].filter((p) => !q || p.name.toLowerCase().includes(q)).sort((a, b) => Number(b.enabled) - Number(a.enabled)); });
const cur = computed(() => providers.value.find((p) => p.id === id.value)), tails = computed(() => (cur.value ? tailsOf(cur.value) : []));
watch(id, async () => { key.value = ''; see.value = false; results.value = []; info.value = cur.value ? await api.presetInfo(cur.value.preset) : undefined; }, { immediate: true });
const preview = computed(() => normalizeBaseUrl(cur.value!.baseUrl) + '/chat/completions');
const groups = computed(() => (Object.keys(KIND) as ModelKind[]).map((kind) => ({ kind, models: cur.value!.models.filter((m) => m.kind === kind) })).filter((g) => g.models.length));
const hue = (s: string) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 42% 44%)`; };
const usedFor = (m: ModelInfo) => { const u = app.settings.use, me = (r: ModelRef | string | null) => typeof r === 'object' && r?.provider === cur.value!.id && r.model === m.id; return [me(u.answer) && '答疑', me(u.write) && '写作', me(u.vision) && '看图', me(u.embed) && '向量', me(u.rerank) && '重排', me(app.settings.asr) && '识别'].filter(Boolean) as string[]; };

async function change(p: Partial<ProviderConfig>) { await attempt(() => save({ providers: providers.value.map((x) => (x.id === id.value ? { ...x, ...p } : x)) })); }
async function saveKey() {
  const k = key.value.trim(); if (!k) return;
  const v = await attempt(() => api.setSecret('provider:' + id.value, k)); if (!v) return; app.secrets = v.secrets; key.value = ''; if (!cur.value!.enabled) await change({ enabled: true });
  await firstUse(); if (cur.value!.preset === 'fish' || cur.value!.models.some((m) => m.kind === 'chat')) await check();
}
/** The first vendor with a key is put to work at once, so that asking questions works without a visit to another page. */
async function firstUse() {
  const chat = cur.value!.models.find((m) => m.kind === 'chat'), u = app.settings.use; if (!chat) return;
  const ref = { provider: id.value, model: chat.id }, vis = cur.value!.models.find((m) => m.vision);
  if (!u.answer) await save({ use: { ...u, answer: ref, write: u.write ?? { provider: id.value, model: (cur.value!.models.filter((m) => m.kind === 'chat')[1] ?? chat).id }, vision: u.vision ?? (vis ? { provider: id.value, model: vis.id } : null) } });
}
async function clearKey() { if (await ElMessageBox.confirm(`清除 ${cur.value!.name} 的 Key？`, '清除 Key', { confirmButtonText: '清除' }).then(() => true, () => false)) { const v = await attempt(() => api.setSecret('provider:' + id.value, '')); if (v) app.secrets = v.secrets; results.value = []; } }
async function check(model?: string) {
  const m = model ?? cur.value!.models.find((x) => x.kind === 'chat')?.id ?? (cur.value!.preset === 'fish' ? 's3-pro-free' : undefined);
  if (!m) { results.value = [{ tail: '', ok: false, message: '这个服务商没有对话模型，请到“语音”里用试听来检测' }]; return; }
  checking.value = true; results.value = (await attempt(() => api.checkProvider({ id: id.value, model: m }))) ?? []; checking.value = false;
}
const pickOpen = ref(false), pickFind = ref(''), pickList = ref<ModelInfo[]>([]), picked = reactive(new Set<string>()), pickShown = computed(() => pickList.value.filter((m) => m.id.toLowerCase().includes(pickFind.value.trim().toLowerCase())).slice(0, 300));
async function fetchList() { fetching.value = true; const l = await attempt(() => api.fetchModels({ id: id.value, key: key.value.trim() || undefined })); fetching.value = false; if (!l) return; pickList.value = l; pickFind.value = ''; picked.clear(); for (const m of cur.value!.models) picked.add(m.id); if (!picked.size && l.length <= 12) for (const m of l) picked.add(m.id); pickOpen.value = true; }
async function takePicked() { const old = cur.value!.models, all = new Map([...pickList.value, ...old].map((m) => [m.id, m])); await change({ models: [...picked].map((x) => all.get(x)!).filter(Boolean) }); pickOpen.value = false; if (usable(cur.value!) && cur.value!.enabled) await firstUse(); }
async function addModel() { const r = await ElMessageBox.prompt('模型名称，按服务商文档里的写法填', '添加模型', { inputValidator: (v) => !!v?.trim() || '请填写模型名称' }).catch(() => null); const m = r?.value.trim(); if (m && !cur.value!.models.some((x) => x.id === m)) { await change({ models: [...cur.value!.models, guessModel(m)] }); if (usable(cur.value!)) await firstUse(); } }
async function add() { const r = await ElMessageBox.prompt('给它起个名字，比如“公司内网模型”', '添加服务商').catch(() => null); if (!r) return; const x = await attempt(() => api.addProvider(r.value ?? '')); if (x) { id.value = x; } }
async function remove() { if (!(await ElMessageBox.confirm(`删除“${cur.value!.name}”和它的 Key？`, '删除服务商', { type: 'warning', confirmButtonText: '删除' }).then(() => true, () => false))) return; const x = id.value; id.value = providers.value[0]!.id; await attempt(() => api.removeProvider(x)); }
</script>

<style scoped>
.relay { margin-top: 10px; }
.relay dl { display: grid; grid-template-columns: 124px 1fr; gap: 16px 10px; margin: 22px 0; padding: 18px 22px; border: 1px solid var(--sp-hairline); border-radius: 10px; }
.relay dt { color: var(--sp-text-3); } .relay dd { font-weight: 500; overflow-wrap: anywhere; margin: 0; }
.relay .small { margin-top: 12px; }
.wrap { display: grid; grid-template-columns: 218px minmax(0, 1fr); height: 100%; overflow: hidden; } aside { border-right: 1px solid var(--sp-hairline); padding: 12px; display: flex; flex-direction: column; gap: 8px; min-height: 0; } aside ul { flex: 1; overflow: auto; } aside li button { width: 100%; display: flex; align-items: center; gap: 10px; height: 40px; padding: 0 10px; border-radius: 8px; text-align: left; } aside li button:hover { background: var(--sp-surface-2); } aside .on { background: var(--sp-primary-soft); font-weight: 600; }
.logo { width: 24px; height: 24px; border-radius: 7px; color: #fff; font-style: normal; font-size: 13px; display: grid; place-items: center; flex: none; }
section { overflow: auto; padding: 18px 24px 28px; } section > header { display: flex; align-items: center; gap: 12px; } h2 { font-size: 18px; } .hint { margin-top: 6px; } section > label { display: flex; align-items: center; gap: 12px; font-weight: 600; margin: 20px 0 6px; } section > label .small { font-weight: 400; } section > p.small { margin-top: 6px; }
.res { margin-top: 10px; display: grid; gap: 4px; } .res li { display: flex; gap: 8px; align-items: center; } .ok { color: var(--sp-ok); } .bad { color: var(--sp-bad); }
.group h4 { font-size: 12.5px; font-weight: 500; color: var(--sp-text-3); margin: 10px 0 2px; } .group li { display: flex; align-items: center; gap: 10px; height: 36px; padding: 0 10px; border-radius: 7px; } .group li:nth-child(odd) { background: var(--sp-surface-2); }
.picks { margin-top: 10px; max-height: 52vh; overflow: auto; } .picks li { display: flex; align-items: center; gap: 10px; height: 34px; } .picks .el-checkbox { flex: 1; min-width: 0; }
</style>
