<template>
  <SignIn v-if="started && !signedIn" />
  <Portal v-else-if="started && app.team.user?.role === 'customer'" :key="app.team.user.id" />
  <div v-else-if="started" class="shell" :class="{ sharing }">
    <aside v-if="!sharing" class="side">
      <div class="brand"><BrandMark :size="36" /><div><b>蜂元售前智能体</b><span>SmartPresales · {{ app.version }}</span></div></div>
      <nav>
        <button v-for="n in items" :key="n.page" :class="{ on: nav.page === n.page }" @click="navigate(n.page)">
          <el-icon :size="18"><component :is="n.icon" /></el-icon>{{ n.title }}
          <i v-if="n.page === 'demo' && live || n.page === 'meeting' && app.meeting" class="onair" title="正在演示" />
        </button>
      </nav>
      <div class="foot">
        <UpdateNotice />
        <div v-for="t in app.tasks" :key="t.id" class="job">
          <div class="row"><span class="grow ellipsis" :title="t.detail">{{ t.title }}</span><button class="muted" title="取消" @click="api.cancelTask(t.id)"><el-icon><Close /></el-icon></button></div>
          <div class="track"><i :style="{ width: t.total ? (t.done / t.total) * 100 + '%' : '18%' }" :class="{ wait: !t.total }" /></div>
        </div>
        <button v-if="app.team.user" class="chrome" :title="app.team.online ? app.team.team : '现在连不上团队服务器，演示记录恢复后再上传'" @click="go('settings', 'team')"><span class="dot" :class="app.team.online ? 'ok' : 'warn'" /><span class="grow ellipsis">{{ app.team.user.name }}</span>{{ app.team.user.role === 'admin' ? '管理员' : '员工' }}</button>
        <button v-if="app.team.user" class="chrome" @click="resources.open = true"><el-icon><Download /></el-icon><span>模型与知识库</span></button>
        <button v-if="!app.team.user || app.selected" class="chrome" :title="browserTip" @click="attempt(() => api.openBrowser())">
          <span class="dot" :class="app.browser.connected ? 'ok' : app.browser.launching ? 'warn' : ''" />
          <span class="grow">{{ app.browser.connected ? (app.browser.mode === 'managed' ? '演示窗口已连接' : '我的 Chrome 已连接') : app.browser.launching ? '正在打开演示窗口' : '演示窗口未打开' }}</span>
        </button>
      </div>
    </aside>
    <main>
      <div class="titlebar">
        <template v-if="sharing"><b>演示模式</b><button v-if="staff" class="link" @click="go(nav.page === 'meeting' ? 'demo' : 'meeting')">{{ nav.page === 'meeting' ? '回到讲解' : '会议助理' }}</button><button v-if="!live" class="link" @click="exitSharing">退出演示模式</button></template>
        <template v-else-if="app.selected"><b>当前客户　{{ app.selected.name }}</b><button class="link" @click="go('customers')">回到客户工作台</button></template>
        <span v-else class="section-label">蜂元售前智能体　/　{{ items.find(i => i.page === nav.page)?.title || '工作台' }}</span>
        <div v-if="staff" class="presenter-tools">
          <button v-if="app.meeting" class="running" title="打开会议助理" @click="go('meeting')"><i />{{ app.meeting.paused ? '会议暂停' : app.meeting.mode === 'text' ? '会议中' : '录制中' }}</button>
          <button class="privacy" :class="{ armed: app.settings.hideWhileSharing }" :aria-pressed="app.settings.hideWhileSharing" title="保护本机窗口，并关闭演示页面的回答卡片和朗读。部分采集方式不支持，请先测试。" @click="setPrivacy(!app.settings.hideWhileSharing)"><el-icon><component :is="app.settings.hideWhileSharing ? Lock : Unlock" /></el-icon>{{ app.settings.hideWhileSharing ? '隐蔽模式已开' : '隐蔽模式' }}</button>
        </div>
      </div>
      <MeetingDone v-if="staff" />
      <div class="view">
        <Demo v-if="app.selected || !app.team.user" v-show="nav.page !== 'meeting' && (sharing || nav.page === 'demo')" :key="app.selected?.customerId || app.team.user?.id" />
        <Meeting v-if="staff" v-show="nav.page === 'meeting'" :key="'meeting-' + app.team.user?.id + '-' + (app.selected?.customerId || '')" />
        <template v-if="!sharing">
          <Customers v-if="nav.page === 'customers' && app.team.user" />
          <Questions v-if="nav.page === 'questions' && app.team.user" />
          <Sites v-if="nav.page === 'sites' && app.team.user?.role === 'admin'" />
          <Scripts v-if="nav.page === 'scripts'" />
          <Knowledge v-if="nav.page === 'knowledge'" />
          <Delivery v-if="nav.page === 'delivery'" />
          <Records v-if="nav.page === 'records'" />
          <Publish v-if="nav.page === 'publish'" />
          <SettingsPage v-if="nav.page === 'settings'" />
        </template>
      </div>
    </main>
    <Welcome v-if="greet && !sharing" />
    <KeepVisit v-if="app.team.user && !sharing" />
  </div>
  <div v-else class="loading"><div><BrandMark :size="62" /><h1>蜂元售前智能体</h1><span>SmartPresales</span><div class="load-track"><i /></div><p>正在准备工作台…</p></div></div>
  <Preparation v-if="started && app.team.phase === 'in' && app.team.user" :key="app.team.user.id" />
</template>

<script setup lang="ts">
import { ChatDotSquare, Close, Lock, Unlock, Microphone, Collection, Document, Download, Files, Monitor, OfficeBuilding, Promotion, Setting, Tickets, VideoPlay } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { computed, onMounted, ref, watch } from 'vue';
import { api, attempt, clearNotices } from './lib/api.ts';
import UpdateNotice from './parts/UpdateNotice.vue';
import { app, go, live, nav, staff, setPrivacy, signedIn, type PageName } from './lib/state.ts';
import BrandMark from './parts/BrandMark.vue';
import Preparation from './parts/Preparation.vue';
import MeetingDone from './parts/MeetingDone.vue';
import { resources } from './lib/resources.ts';
import Delivery from './pages/Delivery.vue';
import Demo from './pages/Demo.vue';
import Knowledge from './pages/Knowledge.vue';
import Publish from './pages/Publish.vue';
import Records from './pages/Records.vue';
import Scripts from './pages/Scripts.vue';
import SettingsPage from './pages/Settings.vue';
import SignIn from './pages/SignIn.vue';
import Welcome from './pages/Welcome.vue';
import Portal from './pages/Portal.vue';
import Customers from './pages/Customers.vue';
import Meeting from './pages/Meeting.vue';
import Sites from './pages/Sites.vue';
import Questions from './pages/Questions.vue';
import KeepVisit from './parts/KeepVisit.vue';

const NAV: { page: PageName; title: string; icon: object }[] = [
  { page: 'customers', title: '客户工作台', icon: OfficeBuilding }, { page: 'questions', title: '客户问题库', icon: ChatDotSquare }, { page: 'sites', title: '站点管理', icon: Monitor },
  { page: 'meeting', title: '会议助理', icon: Microphone },
  { page: 'demo', title: '演示', icon: VideoPlay }, { page: 'scripts', title: '脚本', icon: Document }, { page: 'knowledge', title: '知识库', icon: Collection },
  { page: 'delivery', title: '实施', icon: Tickets }, { page: 'records', title: '记录', icon: Files }, { page: 'publish', title: '发布', icon: Promotion }, { page: 'settings', title: '设置', icon: Setting },
];
const sharing = computed(() => nav.sharing || (live.value && !!app.team.user));
watch(sharing, (v) => { if (v) clearNotices(); }, { flush: 'sync' });
const items = computed(() => NAV.filter(({page}) => {
  if (page === 'customers' || page === 'questions') return !!app.team.user;
  if (page === 'meeting') return staff.value;
  if (page === 'sites') return app.team.user?.role === 'admin';
  if (app.selected?.browseOnly && ['scripts', 'publish'].includes(page)) return false;
  if (app.selected) return !['delivery','records'].includes(page);
  return true;
}));
function navigate(page: PageName) {
  if (page === 'demo' && app.team.user && !app.selected) return go('customers', 'choose');
  go(page);
}
watch(live, (v) => { if (v && app.team.user) { nav.sharing = true; go('demo'); } });
async function exitSharing() {
  if (!await ElMessageBox.confirm('请先停止共享屏幕，再返回工作台。', '退出演示模式', { confirmButtonText: '返回工作台', cancelButtonText: '继续演示' }).then(() => true, () => false)) return;
  nav.sharing = false; go('customers');
}
const painted = ref(false);
const started = computed(() => painted.value && app.ready);
onMounted(() => { window.setTimeout(() => { painted.value = true; }, Math.max(0, 760 - performance.now())); });
const greet = computed(() => !app.team.user && !app.settings.welcomed);
const browserTip = computed(() => app.browser.outdated ? '扩展版本旧了，请到设置里更新' : app.browser.tab?.title || '打开演示用的 Chrome 窗口');
onMounted(() => { const stop = watch(() => app.ready, (r) => { if (!r) return; if (app.problem) void ElMessageBox.alert(app.problem, '需要留意', { type: 'warning' }); setTimeout(() => stop()); }, { immediate: true }); });
</script>

<style scoped>
.loading { height:100%; display:flex; align-items:center; padding-left:10%; background: linear-gradient(90deg,#062025cf,#0822260d 85%), #09252a url('./design/images/production.webp') center/cover; color:#fff; -webkit-app-region:drag; }
.loading h1 { margin:18px 0 0; font-size:36px; letter-spacing:.025em; }
.loading span { font-size:16px; letter-spacing:.14em; color:#b9dbd8; }
.load-track { width:250px; margin:36px 0 12px; height:3px; background:#ffffff27; overflow:hidden; border-radius:5px; }
.load-track i { display:block; width:34%; height:100%; background:#ffbc62; animation:slide 1.35s ease-in-out infinite alternate; }
.loading p { color:#dae8e8; font-size:13px; }
.presenter-tools {margin-left:auto; display:flex; align-items:center; gap:12px; margin-right:171px;}
.presenter-tools button {display:flex; align-items:center; gap:6px; white-space:nowrap; font-size:12px; padding:5px 10px; border-radius:6px; color:var(--sp-text-2);}
.presenter-tools .privacy:hover { background:var(--sp-surface-3); }
.presenter-tools .armed {color:var(--sp-primary); background:var(--sp-primary-soft); font-weight:600;}
.presenter-tools .running {color:var(--sp-bad-ink);background:var(--sp-bad-soft);}
.running i { width:7px;height:7px;background:#de6441;border-radius:50%; }
.section-label {font-size:12px;color:var(--sp-text-3);}
.titlebar > b {white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:32%;}
.titlebar button {white-space:nowrap;}
.shell { height: 100%; display: grid; grid-template-columns: 212px minmax(0, 1fr); }
.shell.sharing { grid-template-columns:minmax(0,1fr); }
.titlebar { display:flex; align-items:center; gap:18px; padding-left:28px; color:var(--sp-text-2); font-size:13px; }
.titlebar button { -webkit-app-region:no-drag; }
.side { display: flex; flex-direction: column; background: var(--sp-surface); border-right: 1px solid var(--sp-border); min-height: 0; -webkit-app-region: drag; }
.side button { -webkit-app-region: no-drag; }
.brand { display: flex; align-items: center; gap: 10px; padding: 16px 16px 18px; line-height: 1.3; }
.brand b { display: block; font-size: 15px; } .brand span { font-size: 11.5px; color: var(--sp-text-3); }
nav { display: grid; gap: 2px; padding: 0 10px; }
nav button { position: relative; display: flex; align-items: center; gap: 11px; height: 40px; padding: 0 12px; border-radius: var(--sp-r-md); color: var(--sp-text-2); text-align: left; }
nav button:hover { background: var(--sp-surface-3); }
nav button.on { background: var(--sp-primary-soft); color: var(--sp-primary); font-weight: 600; }
.onair { margin-left: auto; width: 8px; height: 8px; border-radius: 50%; background: var(--sp-amber); animation: air 1.6s ease-in-out infinite; } @keyframes air { 50% { opacity: 0.35; } }
nav { min-height:0; overflow-y:auto; }
.foot { margin-top: auto; padding: 10px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.job { padding: 8px 10px; background: var(--sp-surface-2); border-radius: var(--sp-r-md); font-size: 12.5px; }
.track { height: 3px; margin-top: 6px; border-radius: 3px; background: var(--sp-surface-3); overflow: hidden; } .track i { display: block; height: 100%; background: var(--sp-cyan); transition: width 0.25s; } .track .wait { animation: slide 1.2s ease-in-out infinite alternate; } @keyframes slide { to { margin-left: 82%; } }
.chrome { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px; border-radius: var(--sp-r-md); font-size: 12.5px; color: var(--sp-text-2); text-align: left; } .chrome:hover { background: var(--sp-surface-3); }
main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.titlebar { height: 52px; flex: none; -webkit-app-region: drag; }
.view { flex: 1; min-height: 0; } .view > * { height: 100%; }
.side {background:#092c31;color:#f0f9f7;border:0;box-shadow:inset -1px 0 #163f42;}
.side .brand {padding:22px 16px 21px; border-bottom:1px solid #ffffff12;margin-bottom:14px;}
.side .brand span {display:block;margin-top:4px;font-size:10.5px;letter-spacing:.025em;color:#9abcba;}
.side nav {padding:0 12px;gap:4px;}
.side nav button {height:42px;color:#bfdbd9;gap:13px;padding-left:14px;}
.side nav button .el-icon {color:#92b7b5;}
.side nav button:hover,.side .foot .chrome:hover {background:#ffffff0d;color:#fff;}
.side nav button.on {background:#175154;color:#fff;box-shadow:inset 3px 0 #e9ac52;}
.side nav button.on .el-icon {color:#ffd28a;}
.side .foot {padding:14px 12px;border-top:1px solid #ffffff14;gap:4px;}
.side .chrome {color:#c3d8d6;line-height:1.35;}
.side .job {background:#15454a;}
.side nav::-webkit-scrollbar-thumb{background:#ffffff22;}
@media(max-height:755px){.side .brand{padding:16px;margin-bottom:8px;}.side nav{gap:1px;}.side nav button{height:35px}.side .foot{padding:8px 12px}.titlebar{height:46px}}
</style>
