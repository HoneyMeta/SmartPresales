<template>
  <!-- Instead of the program, until somebody of the team has signed in. -->
  <div class="sign">
    <aside aria-label="蜂元售前智能体">
      <div class="portrait"></div>
      <div class="caption">
        <img class="voice" src="../design/images/voice.gif" alt="" width="74" height="23" />
        <h1>蜂元售前智能体</h1>
        <p>产品演示、实时答疑与试用资料</p>
      </div>
    </aside>
    <main>
      <div class="box">
        <div class="identity"><BrandMark :size="41" /><span>SmartPresales</span></div>
        <template v-if="t.phase === 'password'"><h2>换一个自己的密码</h2><p class="muted">{{ t.user?.name }}，你好。现在用的是管理员给的临时密码，换好就能开始用。</p></template>
        <template v-else-if="t.phase === 'offline'"><h2>请联网验证账号</h2><p class="muted">上次验证时间为 {{ when(t.verifiedAt) }}。恢复联网后点“重新连接”即可。</p></template>
        <template v-else><h2>登录工作台</h2><p class="muted">使用{{ t.team || '蜂元' }}提供的账号登录。</p></template>
        <p v-if="t.reason" class="why" role="alert">{{ t.reason }}</p>
        <div v-if="t.phase === 'offline'" class="row"><el-button type="primary" :loading="busy" @click="retry">重新连接</el-button><button class="link" @click="attempt(() => api.teamLogout())">换个账号</button></div>
        <TeamForm v-else :key="String(other)" :ask-url="other"><button v-if="t.phase === 'password'" type="button" class="link" @click="attempt(() => api.teamLogout())">换个账号</button></TeamForm>
        <p v-if="!t.fixed && t.phase === 'out'" class="more small"><button class="link" @click="other = !other">{{ other ? '用原来的地址' : '换个团队地址' }}</button><button class="link" @click="alone">不用团队账号，自己用</button></p>
        <p class="muted small note">客户登录后可进入试用站点。员工和管理员需使用 Authenticator 验证。忘记密码请联系管理员。</p>
        <UpdateNotice />
      </div>
    </main>
  </div>
</template>
<script setup lang="ts">
import { ElMessageBox } from 'element-plus';
import { computed, ref } from 'vue';
import { api, attempt, when } from '../lib/api.ts';
import { app } from '../lib/state.ts';
import BrandMark from '../parts/BrandMark.vue';
import TeamForm from '../parts/TeamForm.vue';
import UpdateNotice from '../parts/UpdateNotice.vue';

const t = computed(() => app.team), other = ref(false), busy = ref(false);
async function retry() { busy.value = true; await attempt(() => api.teamCheck()); busy.value = false; }
async function alone() { if (await ElMessageBox.confirm('之后的演示记录只存在这台电脑上，不再同步给团队。以后可以在“设置 › 团队账号”里重新登录。', '不用团队账号', { confirmButtonText: '自己用' }).then(() => true, () => false)) await attempt(() => api.teamLeave()); }
</script>
<style scoped>
.box :deep(.tf) { max-width: 100%; }
.box :deep(.tf input) { min-height: 39px; }
.box :deep(.tf .el-button) { min-height: 40px; flex:1; }
.box :deep(.tf .el-button + button) { flex: none; }
.box :deep(.tf .bad) { margin-top: 3px; }
.sign { height: 100%; display: grid; grid-template-columns: minmax(260px, 38%) 1fr; }
aside { display: flex; flex-direction: column; justify-content: center; padding: 0 44px 8vh; background: var(--sp-stage); color: var(--sp-stage-text); -webkit-app-region: drag; } aside h1 { margin-top: 22px; font-size: 26px; font-weight: 650; } aside p { margin-top: 8px; color: var(--sp-stage-text-2); }
main { position: relative; display: grid; align-items: center; padding: 48px; background: var(--sp-surface); overflow: auto; } main::before { content: ''; position: absolute; inset: 0 0 auto; height: 40px; -webkit-app-region: drag; }
.box { width: 100%; max-width: 420px; display: grid; gap: 16px; } h2 { font-size: 21px; } h2 + p { margin-top: -8px; }
.why { padding: 9px 12px; border-radius: var(--sp-r-md); background: var(--sp-warn-soft); color: var(--sp-warn-ink); } .more { display: flex; gap: 18px; } .note { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--sp-hairline); }
.sign { grid-template-columns:minmax(0,52%) 1fr; background:#fff; }
aside { position:relative; isolation:isolate; overflow:hidden; justify-content:flex-end; padding:0 clamp(45px,5.1vw,94px) clamp(44px,9.8vh,116px); border:0; }
.portrait {position:absolute; inset:0; z-index:-2; background:#113e40 url('../design/images/signin.webp') center 41%/cover;}
aside::after{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(0deg,rgba(3,28,32,.94),rgba(3,30,32,.65) 20%,transparent 51%);}
.caption {color:#fff;}
.voice {display:block;margin-bottom:13px;opacity:.94;}
.caption h1 {margin:0;font-size:clamp(29px,2.66vw,50px);font-weight:640;line-height:1.42;letter-spacing:.035em;}
.caption p {font-size:clamp(14px,1.15vw,19px);margin-top:8px;color:#dfeee9;letter-spacing:.04em;}
main { justify-items:center; align-items:safe center; padding:52px clamp(42px,5vw,92px); }
.box {max-width:393px;gap:16px;}
.identity {display:flex;align-items:center;gap:12px;margin-bottom:26px;font-size:19px;font-weight:650;letter-spacing:-.02em;color:#143c40;}
h2 {font-size:27px;color:#122e31;font-weight:650;line-height:1.35;}
.box :deep(.tf){display:grid;gap:18px;margin-top:12px;}
.box :deep(.tf label){display:grid;gap:7px;font-size:13px;font-weight:550;color:#30464b;}
.box :deep(.tf .el-input__wrapper){border-radius:9px;padding:0 14px;min-height:46px;}
.box :deep(.tf input){font-size:15px;}
.box :deep(.tf .el-button--primary){min-height:47px;border-radius:9px;font-weight:600;font-size:15px;margin-top:4px;box-shadow:0 4px 9px #00675d19;}
.box :deep(.tf .qr){width:200px;height:200px;image-rendering:pixelated;}
.box:has(.challenge) .note,.box:has(.challenge) .more {display:none;}
.box:has(.qr) :deep(.tf){gap:12px;margin:0;}
@media(max-height:735px){.box :deep(.tf .qr){width:172px;height:172px;}.box:has(.qr) :deep(.tf){gap:9px;}}
.box:has(.qr) .identity,.box:has(.qr) h2,.box:has(.qr) h2+p {display:none;}
.note{padding-top:17px;line-height:1.8;color:#657a7b;}
@media(max-height:735px){main{padding-block:42px;}.identity{margin-bottom:10px;}.box{gap:12px;}.box :deep(.tf){gap:13px;}.note{margin-top:6px;}}
@media(prefers-reduced-motion:reduce){.voice{display:none;}}
</style>
