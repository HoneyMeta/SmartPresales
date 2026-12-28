<template>
  <div v-if="customer" class="chooser">
    <el-select v-model="selected" :loading="loading" :disabled="disabled" aria-label="网站登录账号" placeholder="选择网站账号" @change="manualChoice">
      <el-option v-for="r in entries" :key="r.id" :value="r.id" :disabled="expired(r)" :label="r.username + (expired(r) ? '（已到期）' : '')">
        <span>{{ r.username }}</span><span class="hint">{{ expired(r) ? '已到期' : kind(r) }}</span>
      </el-option>
      <el-option value="" label="手动登录" />
    </el-select>
    <el-button :disabled="disabled" :icon="Key" @click="manage">{{ portal ? '查看账号' : '管理账号' }}</el-button>
    <p v-if="error" class="feedback">{{ error }} <button class="link" @click="load()">重试</button></p>
    <p v-else-if="!loading && !entries.length" class="feedback">{{ portal ? '可使用已提供的网站账号手动登录' : '可在“管理账号”中添加已有的网站账号' }}</p>
  </div>
  <el-drawer v-model="visible" :title="site.name + ' · 网站账号'" size="540px" destroy-on-close append-to-body @close="clear">
    <div class="row toolbar">
      <span class="grow">{{ customer ? customer.name : '站点账号' }}</span>
      <el-button :icon="Refresh" :loading="loading" @click="load()">刷新</el-button>
      <el-button v-if="!portal" :icon="Plus" type="primary" @click="edit()">添加账号</el-button>
    </div>
    <el-alert v-if="error" :title="error" type="warning" :closable="false" />
    <p v-if="!portal" class="tip">登记网站上已有的账号。共享屏幕时请保持密码隐藏。</p>
    <el-skeleton v-if="loading" animated :rows="3" />
    <el-empty v-else-if="!entries.length" :description="portal ? '暂无共享账号' : '尚未登记网站账号'" />
    <section v-for="r in entries" v-else :key="r.id" class="record">
      <div class="row"><b class="grow selectable">{{ r.username }}</b><span class="tag" :class="{ ok: !expired(r) }">{{ kind(r) }}</span></div>
      <p>{{ expired(r) ? '已到期' : '有效至' }}　{{ timeOf(r.expiresAt) }}</p>
      <div class="row">
        <code class="grow selectable">{{ secret?.id === r.id ? secret.value : '••••••••' }}</code>
        <el-button v-if="secret?.id === r.id" link @click="hide">隐藏密码</el-button>
        <el-button v-else link type="primary" :disabled="expired(r)" :loading="showing === r.id" @click="reveal(r)">查看密码</el-button>
      </div>
      <div v-if="customer || r.editable" class="row actions">
        <el-button v-if="customer" type="primary" plain size="small" :disabled="expired(r)" @click="selectRow(r)">{{ r.id === selected ? '已选用' : '选用此账号' }}</el-button>
        <span class="grow" />
        <el-button v-if="r.editable" link @click="edit(r)">更新密码与授权</el-button>
        <el-button v-if="r.editable" link type="danger" @click="remove(r)">移除</el-button>
      </div>
    </section>
  </el-drawer>
  <el-dialog v-model="editing" :title="form.id ? '更新网站账号' : '添加网站账号'" width="458" destroy-on-close append-to-body :close-on-click-modal="false" @close="form = blank()">
    <el-form label-position="top" @submit.prevent="save">
      <el-form-item label="网站登录名"><el-input v-model="form.username" :disabled="!!form.id" autocomplete="off" maxlength="120" /></el-form-item>
      <el-form-item label="网站当前密码"><el-input v-model="form.password" type="password" show-password autocomplete="new-password" maxlength="512" /></el-form-item>
      <el-form-item label="网站账号到期时间"><el-date-picker v-model="expiry" type="datetime" :clearable="false" /></el-form-item>
      <el-checkbox v-if="bound" v-model="form.shared">允许该客户查看密码并自动登录</el-checkbox>
      <p class="muted small">{{ bound ? '默认仅负责员工和管理员可用。' : '此账号仅供有该站点权限的员工演示。' }}保存只更新智能体中的记录。</p>
    </el-form>
    <template #footer><el-button @click="editing = false">取消</el-button><el-button type="primary" :disabled="!form.username.trim() || !form.password" :loading="saving" @click="save">加密保存</el-button></template>
  </el-dialog>
</template>
<script setup lang="ts">
import { Key, Plus, Refresh } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { Customer, LoginChoice, LoginInput, Site, SiteLogin } from '../../shared/workspace.ts';
import { api, attempt } from '../lib/api.ts';
import { app } from '../lib/state.ts';
import { daysFromNow, timeOf } from '../lib/workspace.ts';

const props = defineProps<{ site: Site; customer?: Customer; customers?: Customer[]; disabled?: boolean; refreshed?: number }>();
const emit = defineEmits<{ change: [choice?: LoginChoice]; loading: [busy: boolean] }>();
const scope = { siteId: props.site.id, customerId: props.customer?.id };
const portal = app.team.user?.role === 'customer';
const entries = ref<SiteLogin[]>([]), loading = ref(true), visible = ref(false), error = ref('');
const selected = ref(app.selected?.customerId === props.customer?.id ? app.selected?.login?.id ?? '' : '');
const secret = ref<{ id: string; value: string } | null>(null), showing = ref('');
const blank = (): LoginInput => ({ username: '', password: '', expiresAt: props.customer?.expiresAt || daysFromNow(), shared: false });
const form = ref(blank()), editing = ref(false), saving = ref(false), bound = ref(false);
const expiry = computed({ get: () => new Date(form.value.expiresAt), set: (v: Date) => { form.value.expiresAt = v.getTime(); } });
const expired = (r: SiteLogin) => r.expiresAt <= Date.now();
function kind(r: SiteLogin) {
  if (r.pool) return '账号池 · 待分配';
  if (portal) return '我的网站账号';
  const who = !props.customer && r.customerId ? props.customers?.find(c => c.id === r.customerId)?.name : '';
  return (who ? who + ' · ' : '') + (r.shared ? '已共享' : '内部演示');
}
let timer: ReturnType<typeof setTimeout> | undefined;
let request = 0, view = 0, manual = false;
function manualChoice(id: string) { manual = !id; choose(id); }
function hide() { view++; clearTimeout(timer); secret.value = null; showing.value = ''; }
function clear() { hide(); form.value = blank(); editing.value = false; }
function choose(id: string) {
  const r = entries.value.find(x => x.id === id && !expired(x));
  selected.value = r?.id ?? '';
  if (r) manual = false;
  emit('change', r ? { id: r.id, revision: r.revision } : undefined);
}
function selectRow(r: SiteLogin) { choose(r.id); visible.value = false; }
async function load(preferred?: string) {
  hide();
  const token = ++request;
  loading.value = true; emit('loading', true); error.value = '';
  try {
    const items = await api.siteLogins(scope);
    if (token !== request) return;
    entries.value = items;
    const valid = items.filter(x => !expired(x));
    if (props.customer) {
      // Prefer the one staff demo login, even if a customer has an additional personal login.
      const internal = valid.filter(r => !r.shared);
      const options = !portal && internal.length === 1 ? internal : valid;
      const next = preferred || selected.value || (!manual && options.length === 1 ? options[0]!.id : '');
      choose(next);
    }
  } catch (e) {
    if (token !== request) return;
    entries.value = []; error.value = (e as Error).message;
    if (props.customer) choose('');
  } finally {
    if (token === request) { loading.value = false; emit('loading', false); }
  }
}
function manage() { visible.value = true; void load(); }
defineExpose({ manage });
async function reveal(r: SiteLogin) {
  hide();
  const turn = view;
  if (!await ElMessageBox.confirm('请先停止屏幕共享。密码将在 20 秒后或切换窗口时隐藏。', '查看网站密码', { confirmButtonText: '显示密码', cancelButtonText: '取消' }).then(() => true, () => false)) return;
  if (turn !== view || !visible.value) return;
  showing.value = r.id;
  const value = await attempt(() => api.revealSiteLogin(scope, { id: r.id, revision: r.revision }));
  if (turn !== view || !visible.value) return;
  showing.value = '';
  if (value) { secret.value = { id: r.id, value }; timer = setTimeout(hide, 20000); }
}
function edit(r?: SiteLogin) {
  hide();
  if (r?.pool || (r && !r.editable)) return;
  bound.value = r ? !!r.customerId : !!props.customer;
  form.value = r ? { id: r.id, revision: r.revision, username: r.username, password: '', expiresAt: r.expiresAt, shared: r.shared } : blank();
  editing.value = true;
}
async function save() {
  if (saving.value) return;
  saving.value = true;
  const saved = await attempt(() => api.saveSiteLogin(scope, form.value), '网站账号已保存');
  saving.value = false;
  if (saved) { editing.value = false; await load(saved.id); }
}
async function remove(r: SiteLogin) {
  hide();
  if (await ElMessageBox.confirm('移除后智能体将无法使用该账号自动登录。网站上的账号仍可用。', '移除网站账号', { confirmButtonText: '移除', cancelButtonText: '取消' }).then(() => true, () => false)) {
    await attempt(() => api.removeSiteLogin(scope, { id: r.id, revision: r.revision }), '已移除');
    await load();
  }
}
watch(() => props.refreshed, () => { if (!props.disabled && props.customer) void load(); });
onMounted(() => { window.addEventListener('blur', hide); if (props.customer) void load(); });
onUnmounted(() => { request++; clear(); window.removeEventListener('blur', hide); });
</script>
<style scoped>
.chooser { display:grid; grid-template-columns:minmax(160px, 1fr) auto; align-items:center; gap:6px 10px; }
.feedback { grid-column:1/-1; font-size:12px; color:var(--sp-text-2); }
.hint { margin-left:18px; font-size:12px; color:var(--sp-text-3); }
.toolbar { padding-bottom:12px; }
.tip, .record p { color:var(--sp-text-2); font-size:13px; margin:8px 0; }
.record { padding:16px 0; border-top:1px solid var(--sp-border); }
.record b, code { overflow-wrap:anywhere; font-size:15px; }
.actions { margin-top:12px; }
</style>
