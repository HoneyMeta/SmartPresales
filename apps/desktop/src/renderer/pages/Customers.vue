<template>
  <div class="page">
    <div class="page-head">
      <div class="grow"><h1>客户工作台</h1><p>{{ client ? '准备演示、查看资料和管理试用账号。' : '客户名单默认收起，选择后只显示当前客户的资料。' }}</p></div>
      <el-button :icon="Refresh" :loading="loading" @click="refresh">刷新</el-button>
      <el-button :icon="Plus" :disabled="pending" type="primary" @click="edit()">新建客户</el-button>
    </div>
    <div class="page-body">
      <el-alert v-if="error" :title="error" type="warning" :closable="false" />
      <el-skeleton v-else-if="!data" animated />
      <template v-else>
        <template v-if="!client">
          <section class="start">
            <h2>{{ nav.arg === 'choose' ? '选择本次演示的客户' : '准备一场产品演示' }}</h2>
            <p>选择客户，载入对应的站点、登录账号和讲解脚本。</p>
            <el-button type="primary" size="large" :icon="OfficeBuilding" @click="list = true">选择客户</el-button>
          </section>
          <section class="tools panel">
            <header>会前准备</header>
            <button @click="go('meeting')"><el-icon><Microphone /></el-icon><span><b>会议助理</b><small>实时转写、记录和回答建议</small></span><el-icon><ArrowRight /></el-icon></button>
            <button @click="go('knowledge')"><el-icon><Collection /></el-icon><span><b>知识库</b><small>查阅产品资料，试问业务问题</small></span><el-icon><ArrowRight /></el-icon></button>
            <button @click="resources.open = true"><el-icon><Download /></el-icon><span><b>模型与知识库</b><small>检查语音识别模型和更新</small></span><el-icon><ArrowRight /></el-icon></button>
          </section>
        </template>
        <template v-else>
          <section class="panel summary" :class="{ food: site?.pack === 'smartmom-food' }">
            <div class="row">
              <h2>{{ client.name }}</h2><button class="link" :disabled="pending || !!app.meeting" @click="list = true">切换客户</button><div class="grow" />
              <el-button :icon="Edit" :disabled="pending" @click="edit(client)">编辑客户</el-button>
              <el-button v-if="app.selected" :disabled="pending || !!app.meeting" @click="release">退出客户空间</el-button>
            </div>
            <div class="info">
              <div><label>对接人及联系方式</label><span>{{ client.contact || '暂未填写' }}</span></div>
              <div><label>试用到期时间</label><span>{{ timeOf(client.expiresAt) }}</span></div>
              <div><label>每日问答额度</label><span>{{ client.dailyLimit }} 次</span></div>
            </div>
            <details><summary>内部记录</summary><p class="selectable">{{ client.notes || '暂无内部记录' }}</p></details>
          </section>
          <section class="stage panel">
            <header>
              <el-icon :size="19"><Monitor /></el-icon>
              <span>演示站点</span>
              <RelaySettings ref="relay" />
              <span class="grow" />
              <span v-if="site?.enabled" class="tag ok">{{ site.local ? '本地' : '公网' }}{{ site.browseOnly ? ' · 只读讲解' : '' }}</span>
            </header>
            <div class="setup">
              <div class="site">
                <h2>{{ site?.name || '当前站点不可用' }}</h2>
                <p class="muted">{{ product ? product.name + ' · ' + product.scripts.length + ' 套脚本' : preparing ? '正在加载演示资源…' : site?.enabled ? '可打开站点，讲解需要安装匹配的产品包' : '请检查站点授权' }}</p>
              </div>
              <div v-if="site?.enabled" class="login">
                <label>网站登录账号</label>
                <SiteAccounts :key="client.id + site.id" :refreshed="updated" :site="site" :customer="client" :disabled="!!busy" @change="changeLogin" @loading="v => loadingLogins = v" />
              </div>
            </div>
            <Ready v-if="site?.enabled && product" :pack="site.pack" @answers="relay?.show()" />
            <div v-if="site?.enabled" class="actions row wrap">
              <el-button type="primary" size="large" :icon="VideoPlay" :disabled="pending" :loading="busy === 'demo' || preparing" title="选脚本，助手操作和讲解；可以同时记录会议" @click="launch('demo')">进入演示</el-button>
              <el-button size="large" :icon="Connection" :disabled="pending" :loading="busy === 'open'" title="只打开网站，自己操作，不讲解" @click="launch('open')">{{ login ? '自动登录并打开' : '打开站点' }}</el-button>
              <el-button size="large" :icon="Microphone" :disabled="!app.selected || pending" title="只记录会议和回答提问，不讲解" @click="go('meeting')">只开会议助理</el-button>
              <span class="grow" />
              <template v-if="site.browseOnly">
                <el-button v-if="app.selected?.film" :icon="Film" :disabled="pending" @click="attempt(() => api.siteFilm(false))">播放完整讲解</el-button>
                <el-button v-if="app.selected?.film" :icon="Download" :disabled="pending" @click="attempt(() => api.siteFilm(true), done => done ? '已导出讲解视频' : '')">导出视频</el-button>
              </template>
              <template v-else>
                <el-button :icon="VideoCamera" :disabled="pending" @click="launch('record')">录制操作</el-button>
                <el-button :icon="Download" :disabled="pending" @click="launch('publish')">导出视频</el-button>
              </template>
            </div>
            <SiteOpening v-if="busy === 'open'" :login="!!login" />
          </section>
          <div class="bottom">
            <Materials :key="client.id" :files="data.files" :customer-id="client.id" :customer-name="client.name" staff @refresh="refresh" />
            <section class="panel accounts">
              <header>账号与授权</header>
              <div><label>售前智能体账号</label><b>{{ client.username }}</b></div>
              <div><label>网站账号发放</label><b>{{ client.websiteUser || (client.status === 'manual' ? '在演示站点管理账号' : '待开通') }}</b></div>
              <p v-if="client.status === 'pending'" class="muted small">网站账号尚未发放，请先确认接口或补充可用账号。</p>
              <el-button v-if="client.status === 'pending'" :loading="busy === 'issue'" @click="issue">重试开通</el-button>
            </section>
          </div>
        </template>
      </template>
    </div>
    <el-drawer v-model="list" size="390px" title="选择客户" destroy-on-close @closed="search = ''">
      <el-input v-model="search" placeholder="搜索名称或账号" clearable :prefix-icon="Search" />
      <div class="picker">
        <button v-for="c in matches" :key="c.id" class="row" @click="choose(c.id)">
          <b class="grow ellipsis">{{ c.name }}</b><span>{{ c.username }}</span>
        </button>
        <p v-if="!matches.length" class="muted">{{ search ? '没有匹配的客户' : '尚无可选客户，请先新建客户' }}</p>
      </div>
    </el-drawer>
    <el-dialog v-model="editing" :title="form.id ? '编辑客户' : '新建客户'" width="580" top="6vh" destroy-on-close :close-on-click-modal="false">
      <el-form label-position="top" @submit.prevent="save">
        <div class="two">
          <el-form-item label="客户名称" required><el-input v-model="form.name" maxlength="40" /></el-form-item>
          <el-form-item label="售前智能体登录名" required><el-input v-model="form.username" :disabled="!!form.id" autocomplete="off" placeholder="支持中文、字母、数字" /></el-form-item>
        </div>
        <el-form-item label="对接人及联系方式"><el-input v-model="form.contact" maxlength="160" /></el-form-item>
        <el-form-item label="试用站点" required>
          <el-select v-model="form.siteId" :disabled="locked" placeholder="从可用公网试用站中选择">
            <el-option v-for="s in choices" :key="s.id" :label="s.name + ' · ' + siteModes[s.mode]" :value="s.id" />
          </el-select>
          <span v-if="!choices.length">没有可分配的站点，请联系管理员。</span>
        </el-form-item>
        <div class="two">
          <el-form-item label="到期时间" required><el-date-picker v-model="until" type="datetime" :disabled="locked" :clearable="false" /></el-form-item>
          <el-form-item label="每日问答次数"><el-input-number v-model="form.dailyLimit" :min="0" :max="10000" :precision="0" /></el-form-item>
        </div>
        <p v-if="locked" class="muted small">网站账号已经发放，调整站点或有效期请先联系管理员。</p>
        <el-form-item label="内部记录（客户不可见）"><el-input v-model="form.notes" type="textarea" maxlength="4000" :rows="2" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="editing = false">取消</el-button><el-button type="primary" :loading="busy === 'save'" :disabled="!form.name.trim() || !form.username.trim() || !form.siteId" @click="save">{{ form.id ? '保存' : '创建并生成账号' }}</el-button></template>
    </el-dialog>
    <el-dialog :model-value="!!created" title="账号已生成" :close-on-click-modal="false" width="495" destroy-on-close @close="created = null">
      <template v-if="created">
        <el-alert type="warning" :closable="false" title="智能体初始密码只展示一次。网站密码可在“管理账号”中查看。" />
        <el-button v-if="!reveal" class="reveal" @click="reveal = true">确认已停止共享，查看账号</el-button>
        <div v-else class="credentials selectable">
          <p>智能体账号　{{ created.customer.username }}</p>
          <p v-if="created.password">初始密码　<code>{{ created.password }}</code></p>
          <hr />
          <template v-if="created.websitePassword"><p>网站账号　{{ created.customer.websiteUser }}</p><p>网站密码　<code>{{ created.websitePassword }}</code></p></template>
          <p v-else>{{ created.customer.status === 'manual' ? '沿用现有网站账号，未修改网站密码。' : '网站账号待开通。请检查账号池或开通接口后重试。' }}</p>
        </div>
      </template>
      <template #footer><el-button type="primary" @click="created = null">关闭并清除</el-button></template>
    </el-dialog>
  </div>
</template>
<script setup lang="ts">
import { ArrowRight, Collection, Microphone, Connection, Download, Edit, Film, Monitor, OfficeBuilding, Plus, Refresh, Search, VideoCamera, VideoPlay } from '@element-plus/icons-vue';
import { computed, ref } from 'vue';
import type { Customer, CustomerInput, LoginChoice, NewAccount } from '../../shared/workspace.ts';
import { api, attempt, clearNotices } from '../lib/api.ts';
import { app, go, nav, pickPack } from '../lib/state.ts';
import { daysFromNow, siteModes, timeOf, workspace } from '../lib/workspace.ts';
import Materials from '../parts/Materials.vue';
import { resources } from '../lib/resources.ts';
import SiteOpening from '../parts/SiteOpening.vue';
import SiteAccounts from '../parts/SiteAccounts.vue';
import RelaySettings from '../parts/RelaySettings.vue';
import Ready from '../parts/Ready.vue';
const relay = ref<InstanceType<typeof RelaySettings>>();

const { data, loading, error, refresh, updated } = workspace();
const list = ref(false), search = ref(''), current = ref(app.selected?.customerId || ''), editing = ref(false), busy = ref('');
const client = computed(() => data.value?.customers.find((c) => c.id === current.value));
const site = computed(() => data.value?.sites.find((s) => s.id === client.value?.siteId));
const login = ref<LoginChoice>(), preparing = ref(false), loadingLogins = ref(false);
const pending = computed(() => !!busy.value || preparing.value || loadingLogins.value);
const product = computed(() => app.selected?.customerId === current.value ? app.packs.find(p => p.id === site.value?.pack && !p.error) : undefined);
let activation = 0;
async function changeLogin(value?: LoginChoice) {
  login.value = value;
  const customerId = current.value, seq = ++activation;
  if (!customerId || !site.value?.enabled) return;
  if (app.selected?.customerId === customerId && app.selected.login?.id === value?.id && app.selected.login?.revision === value?.revision && app.selected.siteId === site.value.id) return;
  preparing.value = true;
  try {
    await attempt(async () => {
      const active = await api.selectCustomer(customerId, value);
      const packs = await api.packs();
      if (seq !== activation || customerId !== current.value) return;
      app.selected = active; app.packs = packs;
      nav.arg = '';
      if (active) pickPack(active.pack);
    });
  } finally { if (seq === activation) preparing.value = false; }
}
const matches = computed(() => (data.value?.customers ?? []).filter((c) => (c.name + ' ' + c.username).toLowerCase().includes(search.value.trim().toLowerCase())));
const initial = (): CustomerInput => ({ name: '', username: '', siteId: '', expiresAt: daysFromNow(), dailyLimit: 50, contact: '', notes: '' });
const form = ref(initial()), created = ref<NewAccount | null>(null), reveal = ref(false);
const until = computed({ get: () => new Date(form.value.expiresAt), set: (v: Date) => { form.value.expiresAt = v.getTime(); } });
const locked = computed(() => !!form.value.id && client.value?.status === 'ready');
const choices = computed(() => data.value?.sites.filter((s) => !s.local && s.enabled && (!s.exclusive || s.id === (form.value.id ? client.value?.siteId : '') || (app.team.user?.role === 'admin' && !data.value?.customers.some((c) => c.siteId === s.id)))) ?? []);
async function release() {
  activation++;
  preparing.value = false;
  return attempt(async () => {
    app.selected = await api.selectCustomer(''); app.packs = await api.packs();
    current.value = ''; login.value = undefined; loadingLogins.value = false;
    return true;
  });
}
async function choose(id: string) {
  if (app.selected && id !== app.selected.customerId && !await release()) return;
  clearNotices(); list.value = false;
  if (current.value !== id) login.value = undefined;
  current.value = id;
}
function edit(c?: Customer) { form.value = c ? { ...c } : initial(); editing.value = true; }
async function handle(r?: NewAccount) {
  if (!r) return;
  editing.value = false;
  if (r.password || r.websitePassword) { reveal.value = false; created.value = r; }
  if (app.selected) await release();
  current.value = r.customer.id; await refresh();
}
async function save() {
  if (busy.value) return;
  busy.value = 'save';
  await handle(await attempt(() => api.saveCustomer(form.value), (v) => v.customer.status === 'pending' ? '已保存，网站账号待开通' : '客户已保存'));
  busy.value = '';
}
async function issue() {
  busy.value = 'issue'; await handle(await attempt(() => api.issueWebsite(current.value), (v) => v.customer.status === 'pending' ? '网站账号仍待开通' : '网站账号已开通')); busy.value = '';
}
async function launch(what: 'open' | 'demo' | 'record' | 'publish') {
  if (pending.value) return;
  busy.value = what;
  await attempt(async () => {
    const active = what === 'open' ? await api.openSite(current.value, login.value) : await api.selectCustomer(current.value, login.value);
    app.selected = active; app.packs = await api.packs();
    if (!active || what === 'open') return;
    if (!app.packs.some((p) => p.id === active.pack && !p.error)) throw new Error('尚未安装该站点的产品包，请退出客户空间后检查配置');
    pickPack(active.pack);
    if (what === 'demo') {
      if (!product.value?.scripts.length) throw new Error('当前没有可用的浏览讲解脚本，请联系管理员配置产品包');
      nav.sharing = true;
    }
    go(what === 'record' ? 'scripts' : what, what === 'record' ? 'record' : '');
  });
  if (what === 'open') app.selected = (await attempt(() => api.boot()))?.selected ?? null;
  busy.value = '';
}
</script>
<style scoped>
.start {display:flex;flex-direction:column;justify-content:center;align-items:flex-start;min-height:248px;height:clamp(256px,37vh,400px);padding:38px clamp(34px,4.6vw,76px);color:#fff;border-radius:15px;background:linear-gradient(90deg,rgba(1,30,34,.68),rgba(5,38,39,.15)),url('../design/images/production.webp') 65% 50%/cover;}
.start h2 {font-size:clamp(26px,2.36vw,38px);font-weight:630;letter-spacing:.025em;line-height:1.35;}
.start p {margin:10px 0 28px;color:#d7e8e7;max-width:53%;font-size:14px;}
.start .el-button {height:44px;border:0;background:#ffc578;color:#163536;font-weight:650;padding-inline:23px;}
.start .el-button:hover {background:#ffd69b;}
.tools {margin-top:20px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));overflow:hidden;}
.tools header {grid-column:1/-1;padding:16px 22px;font-size:15px;}
.tools button {display:flex;align-items:center;text-align:left;gap:13px;padding:22px 18px;}
.tools button+button {border-left:1px solid var(--sp-hairline);}
.tools button:hover {background:var(--sp-surface-2);}
.tools button>.el-icon:first-child {flex-shrink:0;font-size:19px;width:39px;height:39px;background:#e3f2ef;color:#136960;border-radius:11px;}
.tools button>.el-icon:last-child {margin-left:auto;color:#789591;}
.tools small {display:block;font-size:12.5px;color:var(--sp-text-3);margin-top:3px;}
.tools b {font-weight:600;}
@media(max-width:1180px){.tools button{gap:9px;padding:18px 14px;}.tools button>.el-icon:last-child{display:none;}.tools small{font-size:12px;}}
.summary { padding: 22px 26px; } h2 { font-size: 21px; overflow-wrap:anywhere; } .info { display:grid; grid-template-columns: 2fr 1.6fr 1fr; gap:18px; margin:20px 0 15px; border-top:1px solid var(--sp-hairline); padding-top:16px; }
label { display:block; color:var(--sp-text-3); font-size:13px; margin-bottom:3px; } .info span { overflow-wrap:anywhere; } details summary { color:var(--sp-primary); cursor:pointer; width: fit-content; } details p { white-space:pre-wrap; margin-top:8px; overflow-wrap:anywhere; }
.stage { margin:16px 0; border-color:var(--sp-border-strong); overflow:hidden; }
.stage > header { gap:9px; color:var(--sp-primary); }
.setup { display:grid; grid-template-columns:minmax(220px,1fr) minmax(300px,0.9fr); gap:18px; padding:18px 24px; align-items:center; }
.site h2 { font-size:19px; margin-bottom:4px; }
.site p { font-size:13px; line-height:1.5; }
.actions { border-top:1px solid var(--sp-hairline); background:var(--sp-surface-2); padding:14px 24px; gap:10px; }
.actions .el-button { margin:0; }
@media(max-width:1160px) { .actions { padding:12px 16px; } .actions .el-button { padding:8px 12px; } }
@media(max-width:980px) { .setup { grid-template-columns:1fr; } }
.bottom { display:grid; grid-template-columns:minmax(0,1.75fr) minmax(255px,1fr); gap:16px; align-items:start; }
.accounts > div { padding: 12px 18px; overflow-wrap:anywhere; } .accounts > p { padding:0 18px; } .accounts > button { margin: 12px 18px; }
.picker { padding-top:14px; } .picker button { width:100%; text-align:left; padding:12px; border-radius:6px; } .picker button:hover { background:var(--sp-primary-soft); } .picker span { color:var(--sp-text-3); }
.two { display:grid; grid-template-columns:1fr 1fr; gap:16px; } .reveal,.credentials { margin-top:16px; } .credentials p { overflow-wrap:anywhere; padding: 3px 0; } .credentials code { font-size:15px; } hr { border:none; border-bottom:1px solid var(--sp-border); margin:12px 0; }
.summary {position:relative;isolation:isolate;overflow:hidden;padding:18px 23px 15px;border:0;color:#f7fbfa;background:#0d3235;}
.summary::before,.summary::after {content:'';position:absolute;inset:0;z-index:-1;}
.summary::before{background:url('../design/images/production.webp') right 51%/cover;}
.summary.food::before {background-image:url('../design/images/food.webp');background-position:center 53%;}
.summary::after{background:linear-gradient(95deg,#063136 0%,#053033ed 32%,#062729bf 63%,#14202170);}
.summary .info {margin:12px 0 10px;border-color:#ffffff24;padding-top:12px;grid-template-columns:minmax(0,1.9fr) minmax(150px,1.4fr) minmax(100px,1fr);max-width:870px;}
.summary .info span {font-weight:550;text-shadow:0 1px 3px #062128;}
.summary label,.summary .link,.summary details summary {color:#d1e6e3;font-size:12px;}
.summary .link {border-bottom:1px dashed #b4d0ce;}
.summary .el-button {--el-button-bg-color:#0a292bc7;--el-button-text-color:#fff;--el-button-border-color:#ffffff63;--el-button-hover-text-color:#fff;--el-button-hover-bg-color:#165e5a;--el-button-hover-border-color:#ffffff88;}
.summary .row h2{min-width:0;max-width:55%;}
.summary .row .link{white-space:nowrap;}
.summary details p {padding:10px 12px;border-radius:8px;background:#052729bd;}
.stage {border-color:var(--sp-border);margin:18px 0;}
.stage>header {padding:13px 22px;color:#1a383a;font-size:15px;}
.stage>header>.el-icon {color:var(--sp-primary);}
.actions {padding-block:15px;gap:9px;}
.actions .el-button--primary {min-width:136px;}
@media(max-width:1250px){.actions {padding:12px 14px;gap:7px;}.actions .el-button {padding:8px 10px;}.actions .el-button--primary{min-width:104px;}.summary .el-button+.el-button{margin-left:0;}}
</style>
