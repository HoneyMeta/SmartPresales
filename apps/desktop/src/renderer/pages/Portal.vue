<template>
  <div class="portal">
    <header>
      <BrandMark :size="32" /><b class="grow">蜂元售前智能体</b>
      <span class="muted">客户账号　{{ app.team.user?.username }}</span>
      <UpdateNotice />
      <el-button text @click="resources.open = true">模型与知识库</el-button>
      <el-button text @click="password = true">修改密码</el-button>
      <el-button @click="logout">退出登录</el-button>
    </header>
    <main>
      <div class="row heading">
        <h1 class="grow">我的试用</h1>
        <span v-if="updated && !error" class="muted small">上次更新　{{ when(updated) }}</span>
        <el-button :icon="Refresh" :loading="loading" @click="refresh">立即更新</el-button>
      </div>
      <el-alert v-if="error" :title="error" type="warning" :closable="false" />
      <template v-else-if="data && account && quota">
        <section class="entry" :class="{food: site?.pack === 'smartmom-food'}">
          <div class="grow">
            <p><span class="dot" :class="site ? 'ok' : 'warn'" />{{ site ? '公网试用站点' : account.status === 'pending' ? '网站账号待开通' : '站点暂不可用' }}</p>
            <h2>{{ site?.name || '等待分配站点' }}</h2>
            <div v-if="site" class="account-choice">
              <SiteAccounts :key="account.id + site.id" :refreshed="updated" :customer="account" :site="site" :disabled="opening" @change="v => login = v" @loading="v => loadingAccounts = v" />
            </div>
            <div v-else>请联系负责人确认开通进度</div>
            <SiteOpening v-if="opening" :login="!!login" />
          </div>
          <div class="actions">
            <button class="launch" :disabled="!site || opening || expired || loadingAccounts" @click="open">{{ opening ? '正在打开…' : login ? '自动登录' : '进入站点' }}<el-icon><Right /></el-icon></button>
            <span>试用至 {{ timeOf(quota.expiresAt) }}</span>
          </div>
        </section>
        <div class="body">
          <Materials :files="data.files" :customer-id="account.id" :customer-name="account.name" @refresh="refresh" />
          <section class="panel ask">
            <header><b class="grow">产品问答</b><span class="muted small">今日剩余 <strong>{{ quota.remaining }}</strong> / {{ quota.limit }} 次</span></header>
            <div class="panel-body">
              <p v-if="!canAsk" class="muted">{{ !data.ai ? '智能问答尚未启用' : !quota.remaining ? '今天的额度已用完，次日恢复' : '请等待站点开通' }}</p>
              <form v-else @submit.prevent="ask">
                <el-input v-model="question" type="textarea" :rows="3" maxlength="1500" :placeholder="site?.pack === 'smartmom-food' ? '例如，如何从当前页面查到原料批次？' : '例如，当前页面有哪些操作？'" :disabled="waiting" @keydown.ctrl.enter.prevent="ask" />
                <div class="row"><el-checkbox v-model="includePage" class="grow" title="提到页面时，仅参考已连接试用站点的可见内容。请勿填写密码和保密信息。">参考当前试用页面</el-checkbox><el-button type="primary" native-type="submit" :loading="waiting" :disabled="!question.trim()">提问</el-button></div>
              </form>
              <div v-for="(a,i) in answers" :key="i" class="answer selectable">
                <b>{{ a.question }}</b><p>{{ a.answer }}</p><small v-if="a.sources.length">参考资料　{{ a.sources.join('、') }}</small>
              </div>
            </div>
          </section>
        </div>
      </template>
      <el-skeleton v-else animated />
    </main>
    <el-dialog v-model="password" title="修改密码" width="420" destroy-on-close><TeamForm change @done="password = false" /></el-dialog>
  </div>
</template>
<script setup lang="ts">
import { Refresh, Right } from '@element-plus/icons-vue';
import { computed, onUnmounted, ref, watch } from 'vue';
import { api, attempt, when } from '../lib/api.ts';
import { app } from '../lib/state.ts';
import { resources } from '../lib/resources.ts';
import { timeOf, workspace } from '../lib/workspace.ts';
import BrandMark from '../parts/BrandMark.vue';
import UpdateNotice from '../parts/UpdateNotice.vue';
import Materials from '../parts/Materials.vue';
import TeamForm from '../parts/TeamForm.vue';
import SiteOpening from '../parts/SiteOpening.vue';
import SiteAccounts from '../parts/SiteAccounts.vue';
import type { LoginChoice } from '../../shared/workspace.ts';

const loadingAccounts = ref(false), login = ref<LoginChoice>();

const { data, error, loading, updated, refresh } = workspace(true);
const includePage = ref(true), password = ref(false), opening = ref(false), waiting = ref(false), question = ref(''), now = ref(Date.now());
const answers = ref<{ question: string; answer: string; sources: string[] }[]>([]);
const account = computed(() => data.value?.customers[0]), site = computed(() => data.value?.sites[0]), quota = computed(() => data.value?.quota);
const expired = computed(() => now.value >= (quota.value?.expiresAt ?? Infinity));
const canAsk = computed(() => data.value?.ai && site.value && quota.value?.remaining && !expired.value);
const timer = setInterval(() => { now.value = Date.now(); }, 1000);
onUnmounted(() => clearInterval(timer));
watch(expired, (e) => { if (e) { data.value = null; answers.value = []; void api.teamCheck().catch(() => {}); } });
watch(() => site.value?.id, () => { answers.value = []; question.value = ''; login.value = undefined; });
async function open() {
  if (!account.value || opening.value || expired.value) return;
  opening.value = true; await attempt(() => api.openSite(account.value!.id, login.value)); opening.value = false;
}
async function logout() { await attempt(() => api.teamLogout()); }
async function ask() {
  const q = question.value.trim(), current = site.value?.id;
  if (!canAsk.value || !q || waiting.value) return;
  waiting.value = true;
  const a = await attempt(() => api.workspaceAsk(q, includePage.value));
  if (a && current === site.value?.id) { answers.value.unshift({ question: q, ...a }); question.value = ''; }
  waiting.value = false; await refresh();
}
</script>
<style scoped>
.account-choice { background:var(--sp-surface); color:var(--sp-text); padding:8px; border-radius:var(--sp-r-md); max-width:430px; }
.portal { height: 100%; overflow-y: auto; }
.portal > header { background: var(--sp-surface); border-bottom: 1px solid var(--sp-border); display:flex; gap: 10px; align-items:center; padding: 17px 160px 17px 32px; -webkit-app-region: drag; }
.portal > header b { font-size: 16px; } .portal > header button { -webkit-app-region: no-drag; }
main { max-width: 1240px; padding: 30px 38px; margin:auto; } h1 { font-size: 23px; } .heading { margin-bottom: 18px; }
.entry { color: var(--sp-stage-text-2); background: var(--sp-stage); display:flex; align-items:center; padding: 32px 36px; border-radius: var(--sp-r-lg); gap:28px; }
.entry .dot { margin-right:9px; } h2 { font-size: 26px; color: var(--sp-stage-text); margin: 8px 0 4px; overflow-wrap: anywhere; } .entry b { color: var(--sp-stage-text); }
.actions { display:grid; text-align: center; font-size: 13px; gap:10px; }
.launch { display:flex; align-items:center; justify-content:center; gap: 18px; background:#fca51d; color:var(--sp-stage); font-size:16px; font-weight:650; border-radius:7px; padding: 12px 38px; }
.launch:disabled { opacity: .6; cursor: not-allowed; } .launch:hover:enabled { background: #ffb642; }
.body { display:grid; grid-template-columns:minmax(0,1.25fr) minmax(340px,1fr); align-items:start; gap:20px; margin-top:20px; }
strong { font: 600 18px var(--sp-num); color: var(--sp-primary); } form { display:grid; gap:10px; }
.answer { white-space:pre-wrap; overflow-wrap:anywhere; margin-top:18px; border-top:1px solid var(--sp-border); padding-top:16px; }
.answer p { margin: 6px 0; line-height: 1.8; } .answer small { color:var(--sp-text-3); }
.entry {position:relative;isolation:isolate;overflow:hidden;color:#d8e9e7;box-shadow:0 6px 18px #143d4212;}
.entry::before,.entry::after{content:'';position:absolute;inset:0;z-index:-1;}
.entry::before{background:url('../design/images/production.webp') center 52%/cover;}
.entry.food::before{background-image:url('../design/images/food.webp');}
.entry::after{background:linear-gradient(90deg,#062d32f5,#062e35cf 38%,#13262b66 62%,#07292bc9);}
.entry .actions {padding:14px 0; color:#fff; text-shadow:0 1px 4px #09272a;}
.entry .launch{background:#ffc174;color:#072c31;text-shadow:none;}
.entry h2{margin:8px 0 16px;letter-spacing:.03em;}
.entry :deep(.feedback){color:#dcefed;}
.account-choice{max-width:460px;}
.portal>header{padding-block:13px;box-shadow:0 2px 8px #12303607;}
.heading h1{font-size:25px;}
.portal :deep(.panel>header){padding:16px 20px;}
.portal :deep(.ask .el-checkbox){margin-right:4px;font-size:12px;}
</style>
