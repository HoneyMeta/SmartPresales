<template>
  <div class="stack">
    <p v-if="customer.access !== 'manage'" class="panel panel-body muted">演示站点、网站账号和试用由负责人管理。需要演示时，请{{ customer.ownerName }}把客户转给你，或者由{{ customer.ownerName }}来演示。</p>
    <template v-else>
      <div v-if="trials.length > 1" class="which"><span class="muted small">试用账号</span><button v-for="t in trials" :key="t.id" :class="{ on: t.id === trial?.id }" :disabled="pending" @click="pickTrial(t.id)">{{ t.name }}<small>{{ siteOf(t)?.name }}</small></button></div>
      <section v-if="!trial" class="panel empty"><h3>还没有试用账号</h3><p>开通后，客户能登录售前智能体查看发布的资料；这里也能打开对应的站点做演示。</p><el-button v-if="!customer.archived" type="primary" :icon="Plus" @click="edit()">开通试用</el-button></section>
      <template v-else>
        <section class="stage panel">
          <header><el-icon :size="19"><Monitor /></el-icon><span>演示站点</span><RelaySettings ref="relay" /><span class="grow" /><span v-if="site?.enabled" class="tag ok">{{ site.local ? '本地' : '公网' }}{{ site.browseOnly ? ' · 只读讲解' : '' }}</span></header>
          <div class="setup">
            <div class="site"><h2>{{ site?.name || '当前站点不可用' }}</h2><p class="muted">{{ product ? product.name + ' · ' + product.scripts.length + ' 套脚本' : preparing ? '正在加载演示资源…' : site?.enabled ? '可打开站点，讲解需要安装匹配的产品包' : '请检查站点授权' }}</p></div>
            <p v-if="elsewhere" class="warnline">正在给“{{ app.selected?.name }}”开会。结束会议后，才能换到这个客户。</p>
            <div v-else-if="site?.enabled" class="login"><label>网站登录账号</label><SiteAccounts :key="trial.id + site.id" :refreshed="updated" :site="site" :customer="trial" :disabled="!!busy" @change="changeLogin" @loading="(v) => loadingLogins = v" /></div>
          </div>
          <template v-if="site?.enabled && !elsewhere">
            <Ready v-if="product" :pack="site.pack" @answers="relay?.show()" />
            <div class="actions row wrap">
              <el-button type="primary" size="large" :icon="VideoPlay" :disabled="pending" :loading="busy === 'demo' || preparing" title="选脚本，助手操作和讲解；可以同时记录会议" @click="launch('demo')">进入演示</el-button>
              <el-button size="large" :icon="Connection" :disabled="pending" :loading="busy === 'open'" title="只打开网站，自己操作，不讲解" @click="launch('open')">{{ login ? '自动登录并打开' : '打开站点' }}</el-button>
              <el-button size="large" :icon="Microphone" :disabled="!app.selected || pending" title="只记录会议和回答提问，不讲解" @click="go('meeting')">只开会议助理</el-button>
              <span class="grow" />
              <template v-if="site.browseOnly">
                <el-button v-if="app.selected?.film" :icon="Film" :disabled="pending" @click="attempt(() => api.siteFilm(false))">播放完整讲解</el-button>
                <el-button v-if="app.selected?.film" :icon="Download" :disabled="pending" @click="attempt(() => api.siteFilm(true), done => done ? '已导出讲解视频' : '')">导出视频</el-button>
              </template>
              <template v-else><el-button :icon="VideoCamera" :disabled="pending" @click="launch('record')">录制操作</el-button><el-button :icon="Download" :disabled="pending" @click="launch('publish')">导出视频</el-button></template>
            </div>
            <SiteOpening v-if="busy === 'open'" :login="!!login" />
          </template>
        </section>
        <section class="panel">
          <header><span class="grow">试用账号</span><el-button :icon="Edit" :disabled="pending" @click="edit(trial)">改试用</el-button><el-button :disabled="pending" @click="moving = true">移到别的客户</el-button><el-button v-if="!customer.archived" :icon="Plus" :disabled="pending" @click="edit()">再开一个</el-button></header>
          <div class="info">
            <div><label>售前智能体登录名</label><b>{{ trial.username }}</b></div><div><label>显示名称</label><b>{{ trial.name }}</b></div>
            <div><label>到期时间</label><b :class="{ over: trial.expiresAt < Date.now() }">{{ timeOf(trial.expiresAt) }}{{ trial.expiresAt < Date.now() ? '，已到期' : '' }}</b></div><div><label>每日问答</label><b>{{ trial.dailyLimit }} 次</b></div>
            <div><label>网站账号</label><b>{{ trial.websiteUser || (trial.status === 'manual' ? '在“管理账号”里维护' : '待开通') }}</b></div>
          </div>
          <p v-if="trial.status === 'pending'" class="pend"><span class="muted small">网站账号还没有发放，请先确认接口或补充可用账号。</span><el-button :loading="busy === 'issue'" @click="issue">重试开通</el-button></p>
        </section>
      </template>
    </template>

    <el-dialog v-model="editing" :title="form.id ? '改试用' : '开通试用'" width="560" append-to-body destroy-on-close :close-on-click-modal="false">
      <el-form label-position="top" @submit.prevent="save">
        <div class="two">
          <el-form-item label="登录名" required><el-input v-model="form.username" :disabled="!!form.id" maxlength="32" autocomplete="off" placeholder="支持中文、字母、数字" /></el-form-item>
          <el-form-item label="显示名称（客户看得到）" required><el-input v-model="form.name" maxlength="40" /></el-form-item>
        </div>
        <el-form-item label="试用站点" required><el-select v-model="form.siteId" :empty-values="['', null, undefined]" :disabled="locked" placeholder="从可用的公网试用站中选择"><el-option v-for="s in choices" :key="s.id" :label="s.name + ' · ' + siteModes[s.mode]" :value="s.id" /></el-select><span v-if="!choices.length" class="muted small">没有可分配的站点，请联系管理员。</span></el-form-item>
        <div class="two">
          <el-form-item label="到期时间" required><el-date-picker v-model="until" type="datetime" :disabled="locked" :clearable="false" /></el-form-item>
          <el-form-item label="每日问答次数"><el-input-number v-model="form.dailyLimit" :min="0" :max="10000" :precision="0" /></el-form-item>
        </div>
        <p v-if="locked" class="muted small">网站账号已经发放，要换站点或改期限，请先联系管理员。</p>
      </el-form>
      <template #footer><el-button @click="editing = false">取消</el-button><el-button type="primary" :loading="busy === 'save'" :disabled="!form.name.trim() || !form.username.trim() || !form.siteId" @click="save">{{ form.id ? '保存' : '开通并生成账号' }}</el-button></template>
    </el-dialog>
    <el-dialog v-model="moving" title="把试用账号移到别的客户" width="460" append-to-body destroy-on-close>
      <p class="muted small gap">同一家公司建了两份时用。只移账号，资料、会议和问题留在原来的客户里。客户登录后看到的资料，换成新客户发布的。</p>
      <el-select v-model="goal" :empty-values="['', null, undefined]" filterable placeholder="选择客户"><el-option v-for="c in others" :key="c.id" :value="c.id" :label="c.name" /></el-select>
      <template #footer><el-button @click="moving = false">取消</el-button><el-button type="primary" :loading="busy === 'move'" :disabled="!goal" @click="move">移过去</el-button></template>
    </el-dialog>
    <el-dialog :model-value="!!created" title="账号已生成" :close-on-click-modal="false" width="495" append-to-body destroy-on-close @close="created = null">
      <template v-if="created">
        <el-alert type="warning" :closable="false" title="智能体初始密码只展示一次。网站密码可在“管理账号”中查看。" />
        <el-button v-if="!reveal" class="reveal" @click="reveal = true">确认已停止共享，查看账号</el-button>
        <div v-else class="credentials selectable">
          <p>智能体账号　{{ created.customer.username }}</p><p v-if="created.password">初始密码　<code>{{ created.password }}</code></p><hr />
          <template v-if="created.websitePassword"><p>网站账号　{{ created.customer.websiteUser }}</p><p>网站密码　<code>{{ created.websitePassword }}</code></p></template>
          <p v-else>{{ created.customer.status === 'manual' ? '沿用现有网站账号，未修改网站密码。' : '网站账号待开通。请检查账号池或开通接口后重试。' }}</p>
        </div>
      </template>
      <template #footer><el-button type="primary" @click="created = null">关闭并清除</el-button></template>
    </el-dialog>
  </div>
</template>
<script setup lang="ts">
import { Connection, Download, Edit, Film, Microphone, Monitor, Plus, VideoCamera, VideoPlay } from '@element-plus/icons-vue';
import { computed, onUnmounted, ref, watch } from 'vue';
import type { CrmCustomer } from '../../shared/crm.ts';
import type { Customer, CustomerInput, LoginChoice, NewAccount, Workspace } from '../../shared/workspace.ts';
import { api, attempt } from '../lib/api.ts';
import { app, go, nav, pickPack } from '../lib/state.ts';
import { daysFromNow, siteModes, timeOf } from '../lib/workspace.ts';
import Ready from './Ready.vue';
import RelaySettings from './RelaySettings.vue';
import SiteAccounts from './SiteAccounts.vue';
import SiteOpening from './SiteOpening.vue';

/** One of these for each customer: the parent makes a new one when another customer is opened. */
const props = defineProps<{ customer: CrmCustomer; others: CrmCustomer[]; data: Workspace; updated: number }>(), emit = defineEmits<{ refresh: [] }>();
const relay = ref<InstanceType<typeof RelaySettings>>(), busy = ref(''), preparing = ref(false), loadingLogins = ref(false), login = ref<LoginChoice>();
const trials = computed(() => props.data.customers.filter((c) => c.crm === props.customer.id)), chosen = ref(trials.value.some((t) => t.id === app.selected?.customerId) ? app.selected!.customerId : '');
const trial = computed<Customer | undefined>(() => trials.value.find((t) => t.id === chosen.value) ?? trials.value[0]), siteOf = (t?: Customer) => props.data.sites.find((s) => s.id === t?.siteId), site = computed(() => siteOf(trial.value));
const pending = computed(() => !!busy.value || preparing.value || loadingLogins.value), elsewhere = computed(() => !!app.meeting && app.selected?.customerId !== trial.value?.id);
const product = computed(() => app.selected && app.selected.customerId === trial.value?.id ? app.packs.find((p) => p.id === site.value?.pack && !p.error) : undefined);
let turn = 0; onUnmounted(() => { turn++; });
function pickTrial(id: string) { turn++; preparing.value = false; login.value = undefined; chosen.value = id; }
async function changeLogin(value?: LoginChoice) {
  login.value = value;
  const id = trial.value?.id, seq = ++turn; if (!id || !site.value?.enabled || elsewhere.value) return;
  if (app.selected?.customerId === id && app.selected.login?.id === value?.id && app.selected.login?.revision === value?.revision && app.selected.siteId === site.value.id) return;
  preparing.value = true;
  try {
    await attempt(async () => {
      const active = await api.selectCustomer(id, value), packs = await api.packs();
      // the main process has the customer open, whether this page is still there or not
      app.selected = active; app.packs = packs;
      if (seq === turn && active) pickPack(active.pack);
    });
  } finally { if (seq === turn) preparing.value = false; }
}
async function leave() { app.selected = await api.selectCustomer(''); app.packs = await api.packs(); }

const blank = (): CustomerInput => ({ name: props.customer.name.slice(0, 40), username: '', siteId: '', expiresAt: daysFromNow(), dailyLimit: 50, contact: '', notes: '', crm: props.customer.id });
const form = ref(blank()), editing = ref(false), created = ref<NewAccount | null>(null), reveal = ref(false), moving = ref(false), goal = ref('');
const until = computed({ get: () => new Date(form.value.expiresAt), set: (v: Date) => { form.value.expiresAt = v.getTime(); } }), locked = computed(() => !!form.value.id && trial.value?.status === 'ready');
const choices = computed(() => props.data.sites.filter((s) => !s.local && s.enabled && (!s.exclusive || s.id === (form.value.id ? trial.value?.siteId : '') || (app.team.user?.role === 'admin' && !props.data.customers.some((c) => c.siteId === s.id)))));
function edit(t?: Customer) { form.value = t ? { ...t, crm: props.customer.id } : blank(); editing.value = true; }
async function handle(r?: NewAccount) {
  if (!r) return;
  editing.value = false; if (r.password || r.websitePassword) { reveal.value = false; created.value = r; }
  // what is open was opened with the data from before
  if (app.selected && !app.meeting) await attempt(leave);
  chosen.value = r.customer.id; emit('refresh');
}
async function save() { if (busy.value) return; busy.value = 'save'; await handle(await attempt(() => api.saveCustomer(form.value), (v) => v.customer.status === 'pending' ? '已保存，网站账号待开通' : '已保存')); busy.value = ''; }
async function issue() { busy.value = 'issue'; await handle(await attempt(() => api.issueWebsite(trial.value!.id), (v) => v.customer.status === 'pending' ? '网站账号仍待开通' : '网站账号已开通')); busy.value = ''; }
async function move() {
  busy.value = 'move'; const to = props.others.find((c) => c.id === goal.value)!;
  const left = await attempt(() => api.crmMoveTrial(trial.value!.id, to.id), (n) => `已移到“${to.name}”${n ? '' : `。“${props.customer.name}”没有试用账号了，不需要的话可以归档`}`); busy.value = '';
  if (left !== undefined) { moving.value = false; goal.value = ''; emit('refresh'); }
}
watch(moving, () => { goal.value = ''; });
async function launch(what: 'open' | 'demo' | 'record' | 'publish') {
  if (pending.value || !trial.value) return;
  const id = trial.value.id; busy.value = what;
  await attempt(async () => {
    const active = what === 'open' ? await api.openSite(id, login.value) : await api.selectCustomer(id, login.value);
    app.selected = active; app.packs = await api.packs();
    if (!active || what === 'open') return;
    if (!app.packs.some((p) => p.id === active.pack && !p.error)) throw new Error('尚未安装该站点的产品包，请退出客户空间后检查配置');
    pickPack(active.pack);
    if (what === 'demo') { if (!product.value?.scripts.length) throw new Error('当前没有可用的浏览讲解脚本，请联系管理员配置产品包'); nav.sharing = true; }
    go(what === 'record' ? 'scripts' : what, what === 'record' ? 'record' : '');
  });
  if (what === 'open') app.selected = (await attempt(() => api.boot()))?.selected ?? null;
  busy.value = '';
}
</script>
<style scoped>
.which { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; } .which button { padding: 7px 13px; border: 1px solid var(--sp-border); border-radius: 9px; background: var(--sp-surface); font-weight: 550; } .which button.on { border-color: var(--sp-primary); color: var(--sp-primary); background: var(--sp-primary-soft); } .which small { margin-left: 8px; font-weight: 400; font-size: 12px; color: var(--sp-text-3); }
label { display: block; color: var(--sp-text-3); font-size: 13px; margin-bottom: 3px; } h2 { font-size: 19px; margin-bottom: 4px; overflow-wrap: anywhere; }
.stage { overflow: hidden; } .stage > header > .el-icon { color: var(--sp-primary); }
.setup { display: grid; grid-template-columns: minmax(200px, 1fr) minmax(290px, 0.95fr); gap: 18px; padding: 18px 22px; align-items: center; } .site p { font-size: 13px; line-height: 1.5; } .warnline { padding: 10px 13px; border-radius: 8px; background: var(--sp-warn-soft); color: var(--sp-warn-ink); font-size: 13px; }
.actions { border-top: 1px solid var(--sp-hairline); background: var(--sp-surface-2); padding: 15px 22px; gap: 9px; } .actions .el-button { margin: 0; } .actions .el-button--primary { min-width: 128px; }
.info { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 16px 18px; padding: 16px 20px; } .info b { font-weight: 550; overflow-wrap: anywhere; } .over { color: var(--sp-bad-ink); } .pend { display: flex; align-items: center; gap: 12px; padding: 0 20px 16px; }
.two { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; } .gap { margin-bottom: 13px; } .reveal, .credentials { margin-top: 16px; } .credentials p { overflow-wrap: anywhere; padding: 3px 0; } .credentials code { font-size: 15px; } hr { border: none; border-bottom: 1px solid var(--sp-border); margin: 12px 0; }
@media (max-width: 1250px) { .setup { grid-template-columns: 1fr; } .actions { padding: 12px 14px; gap: 7px; } .actions .el-button { padding: 8px 10px; } .actions .el-button--primary { min-width: 104px; } }
</style>
