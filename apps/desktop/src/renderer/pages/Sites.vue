<template>
  <div class="page">
    <header class="page-head">
      <div class="grow"><h1>站点管理</h1><p>默认连接公网。独立的本地演练环境只在指定电脑上使用。</p></div>
      <el-button @click="attempt(() => api.openTeam())">成员与验证</el-button>
      <el-button :icon="Plus" type="primary" @click="edit()">新增站点</el-button>
    </header>
    <div class="page-body">
      <el-alert v-if="error" :title="error" :closable="false" type="warning" />
      <section class="panel">
        <header><span class="grow">站点列表</span><el-button :icon="Refresh" :loading="loading" @click="refresh">刷新</el-button></header>
        <el-table :data="data?.sites ?? []" empty-text="尚未登记站点">
          <el-table-column label="名称与产品包" min-width="180"><template #default="{ row }"><b>{{ row.name }}</b><p class="muted small">{{ row.pack }}</p></template></el-table-column>
          <el-table-column label="接入" min-width="100"><template #default="{ row }">{{ row.local ? '本地' : row.exclusive ? '公网专属' : '公网' }}<p v-if="row.browseOnly" class="muted small">只读讲解</p></template></el-table-column>
          <el-table-column label="网站账号" min-width="135"><template #default="{ row }">{{ modeName(row) }}<p v-if="row.mode === 'pool'" class="muted small">可分配 {{ row.available ?? 0 }} 个</p></template></el-table-column>
          <el-table-column label="状态" width="115"><template #default="{ row }"><span class="tag" :class="{ok:row.enabled}">{{ row.enabled ? '已启用' : '已停用' }}</span></template></el-table-column>
          <el-table-column label="操作" width="235"><template #default="{ row }"><el-button link type="primary" @click="manage(row)">网站账号</el-button><el-button link type="primary" @click="edit(row)">编辑</el-button><el-button v-if="row.mode === 'pool'" link type="primary" @click="pool(row.id)">补充账号</el-button></template></el-table-column>
        </el-table>
      </section>
    </div>
    <SiteAccounts v-if="selectedSite" ref="logins" :key="selectedSite.id" :site="selectedSite" :customers="data?.customers" />
    <el-dialog v-model="editing" :title="form.id ? '编辑站点' : '新增站点'" width="530" top="6vh" destroy-on-close :close-on-click-modal="false" @closed="form = initial()">
      <el-form label-position="top">
        <el-form-item label="站点名称" required><el-input v-model="form.name" maxlength="40" /></el-form-item>
        <el-form-item label="入口地址" :required="!form.id">
          <el-input v-model="form.url" type="password" autocomplete="new-password" :placeholder="form.id ? '留空保留原入口，替换时输入完整地址' : '完整网址，含授权路径'" />
          <span class="muted small">入口仅在主进程中用于打开站点，不在列表显示。</span>
        </el-form-item>
        <el-form-item label="产品包编号" required>
          <el-select v-model="form.pack" filterable allow-create default-first-option placeholder="选择或输入编号">
            <el-option v-for="p in app.packs" :key="p.id" :label="p.name + ' · ' + p.id" :value="p.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="网站账号发放方式">
          <el-radio-group v-model="form.mode" :disabled="form.local"><el-radio v-for="(name,key) in siteModes" :key="key" :value="key">{{ name }}</el-radio></el-radio-group>
          <p v-if="form.mode === 'pool'" class="muted small">先在网站开好独立账号，再补充到账号池。已发放的账号不会二次分配。</p>
          <p v-if="form.mode === 'api'" class="muted small">需要在服务端配置开通接口，开通失败会保留待处理状态。</p>
        </el-form-item>
        <el-form-item v-if="editions.length || form.code" label="程序功能说明">
          <el-select v-model="form.code" placeholder="不使用"><el-option label="不使用" value="" /><el-option v-for="e in editions" :key="e.id" :value="e.id" :label="e.version + ' · ' + e.facts + ' 句 · ' + e.by + ' ' + e.at + ' 审核'" /></el-select>
          <span class="muted small">会议中产品资料答不上来时才查，只给有这个站点权限的员工看。请选和站点上线版本一致的一份。</span>
        </el-form-item>
        <el-checkbox v-model="form.browseOnly">只读讲解（只允许浏览脚本，录像使用本地环境）</el-checkbox>
        <br />
        <el-checkbox v-model="form.enabled">启用站点</el-checkbox><el-checkbox v-model="form.exclusive">专属站点（仅一个客户）</el-checkbox><el-checkbox v-model="form.local" @change="form.mode = 'manual'">仅本地</el-checkbox>
      </el-form>
      <template #footer><el-button @click="editing = false">取消</el-button><el-button type="primary" :loading="busy" :disabled="!form.name.trim() || !form.pack || (!form.id && !form.url)" @click="save">保存</el-button></template>
    </el-dialog>
    <el-dialog v-model="poolDialog" @close="entry = blank()" title="补充专属网站账号" width="450" destroy-on-close :close-on-click-modal="false">
      <el-form label-position="top">
        <el-form-item label="网站账号" required><el-input v-model="entry.username" autocomplete="off" /></el-form-item>
        <el-form-item label="网站密码" required><el-input v-model="entry.password" type="password" autocomplete="new-password" /></el-form-item>
        <el-form-item label="网站账号实际到期时间" required><el-date-picker v-model="expiry" type="datetime" :clearable="false" /></el-form-item>
      </el-form>
      <p class="muted small">网站有效期必须覆盖客户授权期。这里只登记已生效的账号，不会修改网站配置。</p>
      <template #footer><el-button @click="poolDialog = false">取消</el-button><el-button type="primary" :loading="busy" :disabled="!entry.username.trim() || !entry.password" @click="add">加入账号池</el-button></template>
    </el-dialog>
  </div>
</template>
<script setup lang="ts">
import { Plus, Refresh } from '@element-plus/icons-vue';
import { computed, nextTick, ref } from 'vue';
import type { Site, SiteInput } from '../../shared/workspace.ts';
import { api, attempt } from '../lib/api.ts';
import { app } from '../lib/state.ts';
import { daysFromNow, siteModes, workspace } from '../lib/workspace.ts';

import SiteAccounts from '../parts/SiteAccounts.vue';

const { data, loading, error, refresh } = workspace();
const selectedSite = ref<Site>(), logins = ref<InstanceType<typeof SiteAccounts>>();
async function manage(s: Site) {
  selectedSite.value = s;
  await nextTick();
  logins.value?.manage();
}
const modeName = (s: Site) => siteModes[s.mode];
const initial = (): SiteInput => ({ name: '', url: '', pack: '', local: false, exclusive: false, browseOnly: false, mode: 'manual', enabled: true, code: '' });
const blank = () => ({ username: '', password: '', expiresAt: daysFromNow(31) });
/** Those of this product, or of the common one that this product was made from. */
const editions = computed(() => (data.value?.code ?? []).filter((e) => e.pack === form.value.pack || form.value.pack.startsWith(e.pack + '-')));
const editing = ref(false), form = ref(initial()), busy = ref(false), poolDialog = ref(false), poolId = ref(''), entry = ref(blank());
const expiry = computed({ get: () => new Date(entry.value.expiresAt), set: (v: Date) => { entry.value.expiresAt = v.getTime(); } });
function edit(s?: Site) { form.value = s ? { ...s, url: '' } : initial(); editing.value = true; }
function pool(id: string) { poolId.value = id; entry.value = blank(); poolDialog.value = true; }
async function save() {
  busy.value = true;
  if (await attempt(() => api.saveSite(form.value), '站点已保存')) { editing.value = false; await refresh(); }
  busy.value = false;
}
async function add() {
  busy.value = true;
  if (await attempt(async () => { await api.poolAdd(poolId.value, entry.value); return true; }, '账号已加入')) { poolDialog.value = false; await refresh(); }
  busy.value = false;
}
</script>
<style scoped>
.panel { overflow:hidden; } .panel :deep(.el-table__cell) { padding:16px 10px; } .panel :deep(.el-table__header-wrapper th) { background:var(--sp-surface-2); }
</style>
