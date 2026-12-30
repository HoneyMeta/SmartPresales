<template>
  <div class="about">
    <section class="panel">
      <header><span class="grow">基本情况</span><el-button v-if="manage" :icon="Edit" @click="emit('edit')">修改</el-button></header>
      <dl><dt>行业</dt><dd>{{ c.industry || '没有填' }}</dd><dt>对接人</dt><dd class="selectable">{{ c.contact || '没有填' }}</dd><dt>内部记录</dt><dd class="selectable notes">{{ c.notes || '没有填' }}</dd></dl>
    </section>
    <section class="panel">
      <header><span class="grow">谁能看</span></header>
      <ul class="who">
        <li><b>{{ c.ownerName }}</b><span class="tag pri">负责人</span><span v-if="c.ownerGone" class="tag warn">账号已停用</span><span class="grow" /><button v-if="admin" class="link small" @click="handing = true">转交</button></li>
        <li v-for="m in detail.members" :key="m.id"><b>{{ m.name }}</b><span class="muted small">协作{{ m.disabled ? '，账号已停用' : '' }}</span><span class="grow" /><button v-if="manage" class="link small" @click="member(m.id, m.name, false)">移出</button></li>
      </ul>
      <div v-if="manage && !c.archived" class="add"><el-select v-model="extra" :empty-values="['', null, undefined]" filterable placeholder="加一位协作员工" :loading="!people.length" @visible-change="load" @change="(id: string) => member(id, '', true)"><el-option v-for="p in free" :key="p.id" :value="p.id" :label="p.name" /></el-select></div>
      <p class="muted small foot">协作员工能看档案、上传下载资料、加问题。网站密码、试用账号和发布给客户只有负责人和管理员能管。管理员能看所有客户。</p>
    </section>
    <section class="panel wide">
      <header><span class="grow">最近</span></header>
      <div class="recent">
        <button @click="emit('go', 'files')"><i class="num">{{ detail.files.length }}</i><span>份资料<small>{{ detail.files[0] ? '最近：' + detail.files[0].name : '还没有' }}</small></span></button>
        <button @click="emit('go', 'questions')"><i class="num">{{ detail.questions.length }}</i><span>个问过的问题<small>{{ c.pending ? c.pending + ' 个等着整理' : detail.questions[0]?.question || '还没有' }}</small></span></button>
        <button @click="emit('go', 'visits')"><i class="num">{{ detail.meetings.length }}</i><span>场会议和演示<small>{{ detail.meetings[0] ? '最近：' + day(detail.meetings[0].startedAt) : '还没有' }}</small></span></button>
        <button @click="emit('go', 'stage')"><i class="num">{{ detail.trials.length }}</i><span>个试用账号<small>{{ detail.trials[0] ? detail.trials[0].site + (detail.trials[0].expiresAt < Date.now() ? '，已到期' : '，' + day(detail.trials[0].expiresAt) + '到期') : '还没有开通' }}</small></span></button>
      </div>
    </section>
    <el-dialog v-model="handing" title="转交给另一位员工" width="440" append-to-body destroy-on-close>
      <p class="muted small gap">客户的资料、会议、问题和试用账号都归新负责人。{{ c.ownerName }}不再能看，需要的话再加为协作。</p>
      <el-select v-model="heir" :empty-values="['', null, undefined]" filterable placeholder="选择员工"><el-option v-for="p in people.filter((x) => x.id !== c.owner)" :key="p.id" :value="p.id" :label="p.name" /></el-select>
      <template #footer><el-button @click="handing = false">取消</el-button><el-button type="primary" :disabled="!heir" @click="hand">转交</el-button></template>
    </el-dialog>
  </div>
</template>
<script setup lang="ts">
import { Edit } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { computed, ref, watch } from 'vue';
import type { CrmDetail } from '../../shared/crm.ts';
import { api, attempt } from '../lib/api.ts';
import { day, type book } from '../lib/crm.ts';
import { app } from '../lib/state.ts';

const props = defineProps<{ detail: CrmDetail }>(), emit = defineEmits<{ refresh: []; edit: []; go: [tab: typeof book.tab] }>();
const c = computed(() => props.detail.customer), manage = computed(() => c.value.access === 'manage'), admin = computed(() => app.team.user?.role === 'admin');
const people = ref<{ id: string; name: string }[]>([]), extra = ref(''), handing = ref(false), heir = ref('');
const free = computed(() => people.value.filter((p) => p.id !== c.value.owner && !props.detail.members.some((m) => m.id === p.id)));
async function load() { if (!people.value.length) people.value = (await attempt(() => api.crmPeople())) ?? []; }
watch(handing, (on) => { heir.value = ''; if (on) void load(); });
async function member(id: string, name: string, on: boolean) {
  extra.value = ''; if (!id || (!on && !await ElMessageBox.confirm('移出后马上看不到这个客户的资料。已经下载的副本不受影响。', `把${name}移出协作`, { type: 'warning', confirmButtonText: '移出' }).then(() => true, () => false))) return;
  await attempt(() => api.crmMember(c.value.id, id, on), on ? '已加为协作' : '已移出'); emit('refresh');
}
async function hand() { if (await attempt(async () => { await api.crmOwner(c.value.id, heir.value); return true; }, '已转交')) { handing.value = false; emit('refresh'); } }
</script>
<style scoped>
.about { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(250px, 1fr); gap: 16px; align-items: start; } .wide { grid-column: 1 / -1; }
dl { display: grid; grid-template-columns: 74px minmax(0, 1fr); gap: 11px 14px; padding: 16px 20px 18px; } dt { color: var(--sp-text-3); font-size: 13px; } dd { margin: 0; overflow-wrap: anywhere; } .notes { white-space: pre-wrap; line-height: 1.75; max-height: 260px; overflow: auto; }
.who { padding: 8px 20px; } .who li { display: flex; align-items: center; gap: 9px; padding: 7px 0; } .who b { font-weight: 550; } .add { padding: 0 20px 6px; } .foot { padding: 6px 20px 16px; line-height: 1.6; } .gap { margin-bottom: 13px; }
.recent { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); } .recent button { display: flex; align-items: center; gap: 13px; padding: 16px 20px; text-align: left; min-width: 0; } .recent button:hover { background: var(--sp-surface-2); } .recent i { font-style: normal; font-size: 25px; font-weight: 600; color: var(--sp-primary); } .recent span { min-width: 0; font-weight: 550; } .recent small { display: block; font-weight: 400; font-size: 12.5px; color: var(--sp-text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 1180px) { .about { grid-template-columns: 1fr; } }
</style>
