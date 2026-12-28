<template>
  <el-dialog v-model="resources.open" title="模型与知识库" width="630" top="6vh" append-to-body :close-on-click-modal="false" @closed="remember">
    <RelaySettings v-if="!portal" ref="relay" />
    <div class="body">
      <div class="row"><h3 class="grow">推荐组件</h3><el-button link :icon="Refresh" @click="inspect">重新检测</el-button></div>
      <el-skeleton v-if="!checked && !problem" :rows="3" animated />
      <el-alert v-if="problem" :title="problem" type="warning" :closable="false" />
      <ul>
        <li v-for="m in recommended" :key="m.id">
          <div class="grow"><b>{{ m.name }}</b><p>{{ m.note }}</p></div>
          <div v-if="job(m.id)" class="download"><el-progress :percentage="percent(m.id)" /><button class="link" @click="cancel(m.id)">取消</button></div>
          <span v-else-if="m.installed" class="tag ok">已安装</span>
          <el-button v-else plain :disabled="downloading" @click="download([m])">下载 {{ bytes(m.bytes) }}</el-button>
        </li>
        <li v-if="!portal">
          <div class="grow"><b>实时问答</b><p>{{ activeAnswer || '未配置在线模型，目前只使用标准问答和本机资料。' }}</p></div>
          <el-button plain @click="relay?.show()">配置中转站</el-button>
        </li>
        <li v-if="checked">
          <div class="grow"><b>Chrome 与演示扩展</b><p>{{ browser.chrome ? '专用演示窗口会自动加载内置扩展。' : '打开演示站点需要先安装 Google Chrome。' }}</p></div>
          <el-button v-if="!browser.chrome" @click="attempt(() => api.getChrome())">下载 Chrome</el-button>
          <span v-else-if="browser.extension" class="tag ok">已就绪</span>
          <span v-else class="tag warn">请重新安装客户端</span>
        </li>
      </ul>
      <div class="row sub"><h3 class="grow">知识库</h3><el-button link type="primary" :loading="resources.checking" @click="updateKnowledge()">立即检查</el-button></div>
      <p>登录和恢复联网时检查，之后每 5 分钟自动更新。</p>
      <ul>
        <li v-for="r in resources.releases" :key="r.pack">
          <div class="grow"><b>{{ title(r.pack) }}</b>
            <p>{{ r.documents }} 份资料{{ r.checkedAt ? ' · 已检查 ' + when(r.checkedAt) : '' }}</p>
            <p v-if="r.previous">上一版 {{ r.previous }}</p>
          </div>
          <span class="num">{{ releaseLabel(r) }}</span>
        </li>
      </ul>
      <p v-if="resources.error" class="issue">更新未完成，保留当前可用版本。{{ resources.error }}</p>
    </div>
    <template #footer>
      <div class="row">
        <span class="grow note">{{ downloading ? '关闭后仍会继续下载' : missing.length ? '缺少模型时，部分检索或语音功能受限' : '' }}</span>
        <el-button v-if="missing.length" @click="resources.open = false">{{ downloading ? '后台下载' : '稍后再说' }}</el-button>
        <el-button v-if="missing.length" type="primary" :loading="downloading" @click="download(missing)">下载推荐组件 · {{ bytes(total) }}</el-button>
        <el-button v-else type="primary" @click="resources.open = false">完成</el-button>
      </div>
    </template>
  </el-dialog>
</template>
<script setup lang="ts">
import { Refresh } from '@element-plus/icons-vue';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { Result } from '../../shared/api.ts';
import { api, attempt, bytes, when } from '../lib/api.ts';
import { releaseLabel, resetResources, resources, updateKnowledge } from '../lib/resources.ts';
import { activeAnswer, app } from '../lib/state.ts';

import RelaySettings from './RelaySettings.vue';
const relay = ref<InstanceType<typeof RelaySettings>>();
const user = app.team.user!, portal = user.role === 'customer';
const seen = 'resources.v1.' + user.id;
const models = ref<Result<'models'>>([]), checked = ref(false), problem = ref(''), downloading = ref(false);
const browser = ref({ chrome: false, extension: false });
const recommended = computed(() => models.value.filter(m => m.recommended && (!portal || m.kind === 'embed' || m.kind === 'rerank')));
const missing = computed(() => recommended.value.filter(m => !m.installed));
const total = computed(() => missing.value.reduce((n, m) => n + m.bytes, 0));
const job = (id: string) => app.tasks.find(t => t.id === 'model:' + id);
function percent(id: string) { const t = job(id); return t?.total ? Math.min(100, Math.floor(t.done * 100 / t.total)) : 0; }
const title = (id: string) => app.packs.find(p => p.id === id)?.name ?? '产品使用手册';
let active = true, cancelled = false;
async function inspect() {
  try {
    [models.value, browser.value] = await Promise.all([api.models(), api.browserSetup()]);
    checked.value = true; problem.value = '';
  } catch (e) { problem.value = (e as Error).message; }
}
async function download(items: Result<'models'>) {
  if (downloading.value) return;
  cancelled = false; downloading.value = true;
  try {
    for (const m of items) {
      if (cancelled || !active) break;
      if (!job(m.id)) await api.downloadModel(m.id);
      await inspect();
    }
  } catch (e) {
    if (!cancelled) problem.value = '下载未完成，可重新点击下载。' + (e as Error).message;
  } finally { downloading.value = false; }
}
async function cancel(id: string) { cancelled = true; await attempt(() => api.cancelTask('model:' + id)); }
function remember() { localStorage.setItem(seen, '1'); }
function sync() { void updateKnowledge(); }
const timer = setInterval(sync, 300000);
onMounted(() => {
  resources.open = !localStorage.getItem(seen);
  window.addEventListener('online', sync);
  sync();
});
watch(() => resources.open, open => { if (open) void inspect(); });
watch(() => app.selected?.customerId, () => { resources.releases = []; sync(); });
onUnmounted(() => { active = false; clearInterval(timer); window.removeEventListener('online', sync); resetResources(); });
</script>
<style scoped>
.body { max-height:calc(88vh - 130px); overflow:auto; padding:0 5px; }
h3 { color:var(--sp-text); font-size:15px; }
li { display:flex; align-items:center; padding:12px 0; gap:12px; border-bottom:1px solid var(--sp-hairline); }
li b { color:var(--sp-text); font-size:14px; }
p,.note { color:var(--sp-text-2); font-size:13px; margin-top:4px; line-height:1.5; text-align:left; }
.sub { margin-top:18px; }
.download { width:140px; }
.issue { color:var(--sp-bad-ink); }
</style>
