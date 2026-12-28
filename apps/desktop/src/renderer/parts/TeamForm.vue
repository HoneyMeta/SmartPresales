<template>
  <!-- Signing in to the team, and choosing a password of one's own after the first time. -->
  <form class="tf" @submit.prevent="send">
    <template v-if="prompt && !choosing">
      <div class="row challenge"><h3 class="grow">{{ prompt.qr ? '绑定 Authenticator' : '动态验证' }}</h3><span>本次剩余 {{ remaining }}</span></div>
      <template v-if="prompt.qr">
        <div class="tips">
          <p>在手机 Authenticator 里添加其他账户，扫描下方二维码。<strong>重新登录后请重新扫码。</strong></p>
          <p v-if="prompt.label">请认准新条目 <b>{{ prompt.label }}</b></p>
        </div>
        <img class="qr" :src="prompt.qr" width="168" height="168" alt="Authenticator 绑定二维码" />
        <details v-if="prompt.secret"><summary>无法扫码时手动设置，请勿转发密钥</summary><p>选择基于时间的动态码，在手机上输入下面的密钥。二维码和密钥仅供本人使用。</p><code class="selectable">{{ prompt.secret }}</code></details>
      </template>
      <p v-else class="tips">请在手机的 SmartPresales 条目中查找 {{ username }}，使用最新的动态码。</p>
      <label>手机上显示的 6 位动态码<el-input :model-value="code" @update:model-value="digits" inputmode="numeric" maxlength="16" placeholder="请输入动态码" autocomplete="one-time-code" /></label>
      <p class="help"><strong v-if="reference">北京时间 {{ reference }}　</strong>请开启手机自动设置时间。请勿分享二维码、密钥或动态码。</p>
    </template>
    <template v-else-if="choosing">
      <label v-if="needOld">现在的密码<el-input v-model="old" type="password" show-password autocomplete="current-password" /></label>
      <label>新密码<el-input v-model="next" type="password" show-password autocomplete="new-password" /></label>
      <label>再输一遍<el-input v-model="again" type="password" show-password autocomplete="new-password" /></label>
      <p class="muted small">至少 8 位，不能只用数字，也别用太常见的。</p>
    </template>
    <template v-else>
      <label v-if="askUrl">团队地址<el-input v-model="url" placeholder="https://team.example.com" spellcheck="false" autocomplete="off" /></label>
      <label>账号<el-input ref="first" v-model="username" placeholder="请输入账号" spellcheck="false" autocomplete="username" /></label>
      <label>密码<el-input v-model="password" placeholder="请输入密码" type="password" show-password autocomplete="current-password" /></label>
    </template>
    <p v-if="error" class="bad" role="alert">{{ error }}</p>
    <div class="row"><el-button type="primary" native-type="submit" :loading="busy" :disabled="!ready || retry > 0">{{ retry > 0 ? '请等待 ' + retry + ' 秒' : choosing ? '保存新密码' : prompt?.qr ? '确认绑定并登录' : prompt ? '验证并登录' : '登录' }}</el-button><button v-if="prompt && !choosing" type="button" class="link" :disabled="busy" @click="reset">重新登录</button><slot /></div>
  </form>
</template>
<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue';
import { api } from '../lib/api.ts';
import { app } from '../lib/state.ts';

const props = defineProps<{ askUrl?: boolean; /** change the password of somebody who is signed in */ change?: boolean }>(), emit = defineEmits<{ done: [] }>();
const url = ref(app.team.url), username = ref(app.team.user?.username ?? ''), password = ref(''), old = ref(''), next = ref(''), again = ref(''), busy = ref(false), error = ref('');
const prompt = ref<{ qr?: string; secret?: string; label?: string; serverTime?: number } | null>(null), code = ref('');
const choosing = computed(() => props.change || app.team.phase === 'password'), needOld = ref(true);
const ready = computed(() => (choosing.value ? (!needOld.value || old.value) && next.value && again.value : prompt.value ? /^\d{6}$/.test(code.value) : (!props.askUrl || url.value.trim()) && username.value.trim() && password.value));
const left = ref(300), retry = ref(0), reference = ref('');
const beijing = new Intl.DateTimeFormat('zh-CN',{ timeZone:'Asia/Shanghai', hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23' });
const remaining = computed(() => Math.floor(left.value / 60) + ':' + String(left.value % 60).padStart(2,'0'));
let expiresAt = 0, enableAt = 0, timer = 0;
function digits(value:string) { code.value = value.normalize('NFKC').replace(/[\s-]/g,''); }
function tick() {
  retry.value = Math.max(0, Math.ceil((enableAt - performance.now()) / 1000));
  if (prompt.value) {
    reference.value = prompt.value.serverTime ? beijing.format(prompt.value.serverTime + 300000 - expiresAt + performance.now()) : '';
    left.value = Math.max(0, Math.ceil((expiresAt - performance.now()) / 1000));
    if (!left.value && !busy.value) {
      const enroll = !!prompt.value.qr;
      reset(); error.value = '本次验证已到期，请重新登录。' + (enroll ? '重新登录后请扫描新二维码。' : '');
    }
  } else if (!retry.value) { clearInterval(timer); timer = 0; }
}
function clock() { tick(); if (!timer) timer = window.setInterval(tick,500); }
onBeforeUnmount(() => clearInterval(timer));
function reset() { prompt.value = null; code.value = password.value = old.value = error.value = ''; needOld.value = true; }
async function send() {
  if (!ready.value || busy.value || retry.value) return; error.value = '';
  if (choosing.value && next.value !== again.value) { error.value = '两次输入的新密码不一样'; return; }
  busy.value = true;
  try {
    if (choosing.value) { app.team = await api.teamPassword(old.value, next.value); reset(); next.value = again.value = ''; }
    else {
      if (prompt.value) app.team = await api.teamMfa(code.value);
      else {
        old.value = password.value; needOld.value = false;
        const { mfa, ...team } = await api.teamLogin({ url: props.askUrl ? url.value : undefined, username: username.value, password: password.value });
        password.value = '';
        if (mfa) { prompt.value = mfa; expiresAt = performance.now() + 300000; clock(); return; }
        app.team = team;
      }
      prompt.value = null; code.value = '';
      if (app.team.phase !== 'password') reset();
    }
    emit('done');
  } catch (e) {
    code.value = '';
    const message = (e as Error).message;
    if (prompt.value && /验证已失效|验证已过期|请重新输入账号/.test(message)) reset();
    error.value = message;
    const locked = /请\s*(\d+)\s*(秒|分钟)后再试/.exec(message);
    if (locked) { enableAt = performance.now() + Number(locked[1]) * (locked[2] === '秒' ? 1000 : 60000); clock(); }
    if (choosing.value && /原来的密码/.test(error.value)) needOld.value = true;
  }
  finally { busy.value = false; }
}
</script>
<style scoped>
.challenge h3 {font-size:21px;} .challenge span {font-size:12px;color:var(--sp-text-2);font-variant-numeric:tabular-nums;}
.tips,.help,.bad {font-size:13px;line-height:1.65;} .help {color:var(--sp-text-2);font-size:12px;}
.tips b {display:inline-block;color:var(--sp-primary);font-weight:650;overflow-wrap:anywhere;}
.qr { justify-self: center; } details { font-size: 12px; color: var(--sp-text-2); overflow-wrap: anywhere; } summary { color: var(--sp-primary); cursor: pointer; }
.tf { display: grid; gap: 14px; max-width: 360px; } label { display: grid; gap: 5px; font-size: 13px; color: var(--sp-text-2); } .bad { color: var(--sp-bad-ink); }
</style>
