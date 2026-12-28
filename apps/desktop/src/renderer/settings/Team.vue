<template>
  <div class="panel panel-body">
    <template v-if="t.phase === 'none'">
      <div class="field"><div class="l"><b>登录团队</b><p>公司搭了团队服务器的，用管理员给的账号登录。自己一个人用，不需要登录。</p></div><div class="c"><TeamForm ask-url /></div></div>
      <div class="field"><div class="l"><b>登录以后</b></div><div class="c"><p class="muted">只显示你的账号开通的产品。{{ SYNC }}</p></div></div>
    </template>
    <template v-else>
      <div class="field"><div class="l"><b>账号</b></div><div class="c"><b>{{ t.user?.name }}</b><span class="muted">{{ t.user?.username }}</span><span v-if="t.user?.role === 'admin'" class="tag pri">管理员</span><span class="grow" /><el-button size="small" @click="pw = true">修改密码</el-button><el-button size="small" @click="out">退出登录</el-button></div></div>
      <div class="field"><div class="l"><b>团队</b></div><div class="c"><span>{{ t.team }}</span><span class="muted selectable">{{ t.url }}</span><span class="grow" /><el-button v-if="t.user?.role === 'admin'" size="small" @click="api.openTeam()">打开管理后台</el-button></div></div>
      <div class="field"><div class="l"><b>开通的产品</b></div><div class="c"><span v-if="!t.packs">全部</span><template v-else><span v-for="p in t.packs" :key="p" class="tag">{{ app.packs.find((x) => x.id === p)?.name ?? p }}</span><span v-if="!t.packs.length" class="muted">还没有开通，请找管理员</span></template></div></div>
      <div class="field"><div class="l"><b>演示记录</b><p>{{ SYNC }}</p></div><div class="c"><span v-if="t.waiting" class="tag warn">{{ t.waiting }} 条等待上传</span><span v-else-if="!t.failed" class="tag ok">已全部同步</span><span v-if="t.failed" class="tag warn">{{ t.failed }} 条没有传上，点“现在同步”再试一次，还不行请告诉管理员</span><span v-if="!t.online" class="muted">现在连不上团队服务器，恢复后会自动上传</span><button class="link small" :disabled="busy" @click="check">{{ busy ? '正在连接' : '现在同步' }}</button></div></div>
      <div v-if="!t.fixed" class="field"><div class="l"><b>退出团队</b><p>回到一个人使用。之后的记录只存在这台电脑上。</p></div><div class="c"><el-button size="small" @click="leave">退出团队</el-button></div></div>
    </template>
    <el-dialog v-model="pw" title="修改密码" width="420" destroy-on-close><TeamForm change @done="done" /></el-dialog>
  </div>
</template>
<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, ref } from 'vue';
import { api, attempt } from '../lib/api.ts';
import { app } from '../lib/state.ts';
import TeamForm from '../parts/TeamForm.vue';

const SYNC = '你演示时的客户名称、客户的提问和回答、讲过的步骤会同步给团队管理员。API Key、演示环境的密码和资料原文不会上传。';
const t = computed(() => app.team), pw = ref(false), busy = ref(false);
const sure = (text: string, title: string) => ElMessageBox.confirm(text, title, { confirmButtonText: title }).then(() => true, () => false);
const late = () => (t.value.waiting ? `还有 ${t.value.waiting} 条演示记录没有上传，下次用这个账号登录后会继续。` : '');
async function out() { if (!t.value.waiting || (await sure(late(), '退出登录'))) await attempt(() => api.teamLogout()); }
async function leave() { if (await sure(`${late()}退出后，这台电脑上的脚本、资料和你填的 API Key 都还在。`, '退出团队')) await attempt(() => api.teamLeave()); }
async function check() { busy.value = true; await attempt(() => api.teamCheck()); busy.value = false; }
const done = () => { pw.value = false; ElMessage.success('密码已修改，其他电脑上的登录已经失效'); };
</script>
