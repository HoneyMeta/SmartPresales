<template>
  <!-- First start: three things that make everything else work, each of which may be skipped. -->
  <div class="veil" role="dialog" aria-modal="true" aria-label="开始使用">
    <div class="box">
      <aside><BrandMark :size="52" /><h1>三步准备好</h1><p>之后都能在设置里改。</p><ol><li v-for="(t, i) in ['大模型', '离线模型', '演示环境']" :key="t" :class="{ on: i === step, done: i < step }"><i>{{ i < step ? '✓' : i + 1 }}</i>{{ t }}</li></ol><button v-if="app.team.phase === 'none'" class="team" @click="finish().then(() => go('settings', 'team'))">公司给了团队账号？去登录</button></aside>
      <section>
        <template v-if="step === 0"><h2>用哪家的大模型回答客户提问？</h2><p class="muted">没有 Key 也能演示，只是不能回答脚本以外的问题。</p>
          <div class="choices"><button v-for="p in vendors" :key="p.id" :class="{ on: id === p.id }" @click="id = p.id; res = null">{{ p.name }}</button></div>
          <div class="row"><el-input v-model="key" type="password" show-password autocomplete="off" placeholder="粘贴 API Key" @keyup.enter="saveKey" /><el-button :loading="busy" :disabled="!key.trim()" @click="saveKey">保存并检测</el-button></div>
          <p class="small"><a href="#" @click.prevent="openKey">去获取密钥</a> <span class="muted">Key 加密保存在这台电脑上。</span></p>
          <p v-if="res" :class="res.ok ? 'good' : 'bad'">{{ res.message }}</p></template>
        <template v-else-if="step === 1"><h2>下载离线模型</h2><p class="muted">用来检索资料、听懂语音提问，在这台电脑上运行，不花钱。约 {{ bytes(size) }}，可以在后台下载。</p>
          <ul class="mods"><li v-for="m in need" :key="m.id"><span class="grow"><b>{{ m.name }}</b><span class="muted small">{{ m.note }}</span></span><span v-if="m.installed" class="tag ok">已下载</span><span v-else-if="job(m.id)" class="num">{{ job(m.id)!.total ? Math.floor((job(m.id)!.done / job(m.id)!.total) * 100) : 0 }}%</span><span v-else class="muted small">{{ bytes(m.bytes) }}</span></li></ul>
          <el-button v-if="need.some((m) => !m.installed && !job(m.id))" type="primary" plain @click="getAll">全部下载</el-button></template>
        <template v-else><h2>演示环境在哪里？</h2><p class="muted">准备一套专门用来演示的系统，别连客户的正式环境。</p>
          <template v-if="pack"><Form v-model="env" :fields="[{ key: 'baseUrl', label: `${pack.name} 地址`, placeholder: pack.baseUrl }]" /><template v-if="pack.needsLogin"><div class="acc"><span>演示账号</span><el-input v-model="env.user" placeholder="账号" /><el-input v-model="env.password" type="password" show-password placeholder="密码" autocomplete="new-password" /></div><p v-if="pack.loginNote" class="muted small">{{ pack.loginNote }}</p></template></template></template>
        <footer><button class="muted" @click="finish">跳过，直接进入</button><span class="grow" /><el-button v-if="step" @click="step--">上一步</el-button><el-button type="primary" @click="next">{{ step < 2 ? '下一步' : '完成' }}</el-button></footer>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { Result } from '../../shared/api.ts';
import { api, attempt, bytes } from '../lib/api.ts';
import { app, currentPack as pack, go, save } from '../lib/state.ts';
import BrandMark from '../parts/BrandMark.vue';
import Form from '../parts/Form.vue';
const step = ref(0), id = ref('deepseek'), key = ref(''), busy = ref(false), res = ref<{ ok: boolean; message: string } | null>(null), models = ref<Result<'models'>>([]), env = reactive({ baseUrl: '', user: '', password: '' });
const vendors = computed(() => app.settings.providers.filter((p) => ['deepseek', 'dashscope', 'volcengine', 'zhipu', 'moonshot', 'minimax'].includes(p.preset)));
const need = computed(() => models.value.filter((m) => m.recommended)), size = computed(() => need.value.filter((m) => !m.installed).reduce((n, m) => n + m.bytes, 0)), job = (x: string) => app.tasks.find((t) => t.id === 'model:' + x);
const load = async () => { models.value = await api.models(); }; void load();
const openKey = async () => { const u = (await api.presetInfo(id.value)).keyUrl; if (u) await api.openExternal(u); };
async function saveKey() {
  const p = app.settings.providers.find((x) => x.id === id.value)!, chat = p.models.filter((m) => m.kind === 'chat'), model = chat[0]!.id; busy.value = true;
  await attempt(async () => { const v = await api.setSecret('provider:' + p.id, key.value.trim()); app.secrets = v.secrets; res.value = (await api.checkProvider({ id: p.id, model })).find((r) => r.ok) ?? (await api.checkProvider({ id: p.id, model }))[0]!; const vis = chat.find((m) => m.vision);
    await save({ providers: app.settings.providers.map((x) => (x.id === p.id ? { ...x, enabled: true } : x)), use: { ...app.settings.use, answer: { provider: p.id, model }, write: { provider: p.id, model: (chat[1] ?? chat[0]!).id }, vision: vis ? { provider: p.id, model: vis.id } : null } }); });
  busy.value = false; if (res.value?.ok) key.value = '';
}
const getAll = () => { for (const m of need.value) if (!m.installed) void attempt(() => api.downloadModel(m.id)).then(load); };
async function next() { if (step.value === 0 && key.value.trim() && !res.value) { await saveKey(); return; } if (step.value < 2) { step.value++; return; } await finish(); }
async function finish() {
  await attempt(async () => { const p = pack.value; if (p && step.value === 2) { if (env.password) app.secrets = (await api.setSecret(`pack:${p.id}:password`, env.password)).secrets; if (env.baseUrl || env.user) await save({ packs: { ...app.settings.packs, [p.id]: { ...app.settings.packs[p.id], ...(env.baseUrl ? { baseUrl: env.baseUrl.trim() } : {}), ...(env.user ? { user: env.user.trim() } : {}) } } }); app.packs = await api.packs(); } await save({ welcomed: true, greeted: app.team.user ? [...app.settings.greeted, app.team.user.id] : app.settings.greeted }); });
}
</script>
<style scoped>
.veil { position: fixed; inset: 0; z-index: 1000; display: grid; place-items: center; background: rgba(12, 42, 48, 0.55); -webkit-app-region: no-drag; } .box { width: 860px; max-width: calc(100vw - 48px); min-height: 470px; display: grid; grid-template-columns: 236px 1fr; border-radius: 18px; overflow: hidden; background: var(--sp-surface); box-shadow: var(--sp-e3); }
aside { display: flex; flex-direction: column; align-items: flex-start; background: var(--sp-stage); color: var(--sp-stage-text); padding: 34px 26px; } aside h1 { font-size: 22px; margin-top: 18px; } aside p { color: var(--sp-stage-text-2); } .team { margin-top: auto; color: var(--sp-stage-text-2); font-size: 13px; text-decoration: underline; text-underline-offset: 3px; } .team:hover { color: #fff; } ol { margin-top: 30px; display: grid; gap: 14px; } li { display: flex; align-items: center; gap: 10px; } aside li { color: var(--sp-stage-text-3); } aside li.on { color: #fff; font-weight: 600; } aside i { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; font-style: normal; font-size: 12.5px; background: var(--sp-stage-3); } .on i { background: var(--sp-amber); color: #2b1800; } .done i { background: #0b8a95; color: #fff; }
section { display: flex; flex-direction: column; gap: 14px; padding: 36px 36px 24px; } h2 { font-size: 19px; } footer { margin-top: auto; display: flex; align-items: center; } .choices { display: flex; flex-wrap: wrap; gap: 8px; } .choices button { padding: 7px 14px; border: 1px solid var(--sp-border); border-radius: 9px; } .choices .on { border-color: var(--sp-primary); background: var(--sp-primary-soft); color: var(--sp-primary); font-weight: 600; }
.mods { display: grid; gap: 2px; } .mods li { padding: 9px 0; border-bottom: 1px solid var(--sp-hairline); } .mods b, .mods .grow .small { display: block; } .good { color: var(--sp-ok-ink); } .bad { color: var(--sp-bad-ink); } .acc { display: grid; grid-template-columns: 110px 1fr 1fr; gap: 12px; align-items: center; }
</style>
