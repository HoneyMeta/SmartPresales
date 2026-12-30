<template>
  <div class="page">
    <div class="page-head"><div class="grow"><h1>记录</h1><p>每场演示讲了什么、客户问了什么、哪些还没答上来。{{ app.team.user ? '会同步给团队管理员。' : '只存在这台电脑上。' }}</p></div></div>
    <div class="page-body cols">
      <aside class="panel list"><button v-for="s in list" :key="s.id" :class="{ on: s.id === id }" @click="open(s.id)"><b class="ellipsis">{{ s.customer || s.title }}</b><span class="muted small">{{ when(s.at) }}，{{ Math.max(1, Math.round(s.ms / 60000)) }} 分钟</span><span class="row small"><span v-if="s.questions" class="tag">提问 {{ s.questions }}</span><span v-if="s.unanswered" class="tag warn">待跟进 {{ s.unanswered }}</span></span></button>
        <div v-if="!list.length" class="empty"><h3>还没有演示记录</h3><p>演示结束后会自动出现在这里。</p></div></aside>
      <section v-if="r" class="panel detail">
        <header><div class="grow"><b class="big">{{ r.meta.title }}</b><span class="muted small"> {{ when(r.meta.at) }}{{ kept[id] ? `　已存到“${kept[id]}”的档案` : '' }}</span></div><el-button v-if="app.team.user" type="primary" title="把要点和客户的提问存到客户名下，有权限的同事都能看" @click="keeping.draft = demoDraft(r)">存到客户档案</el-button><el-button @click="attempt(() => api.copySession(id), '已复制')">复制</el-button><el-button @click="attempt(() => api.exportSession(id, 'docx'), (f) => (f ? '已导出' : ''))">导出 Word</el-button><button class="ghost" title="删除记录" @click="remove"><el-icon><Delete /></el-icon></button></header>
        <div class="body">
          <div class="row"><el-input v-model="r.meta.customer" placeholder="客户名称" style="width: 220px" @change="(v: string) => update({ customer: v })" /><el-input v-model="r.meta.note" placeholder="备注" class="grow" @change="(v: string) => update({ note: v })" /></div>
          <div class="sum"><template v-if="r.summary"><p class="selectable">{{ r.summary.text }}</p><div class="three"><div v-if="r.summary.interests.length"><h4>关注</h4><ul><li v-for="x in r.summary.interests" :key="x">{{ x }}</li></ul></div><div v-if="r.summary.concerns.length"><h4>顾虑</h4><ul><li v-for="x in r.summary.concerns" :key="x">{{ x }}</li></ul></div><div v-if="r.summary.next.length"><h4>下一步</h4><ul><li v-for="x in r.summary.next" :key="x">{{ x }}</li></ul></div></div></template><template v-else><span class="muted grow">根据客户的提问，整理关注点、顾虑和下一步。</span></template><el-button size="small" :loading="busy" :disabled="!r.questions.length" @click="summarize">{{ r.summary ? '重新整理' : 'AI 整理跟进要点' }}</el-button></div>
          <template v-if="r.followUps.length"><h3>待跟进</h3><ul class="todo"><li v-for="q in r.followUps" :key="q" class="selectable">{{ q }}</li></ul></template>
          <h3>问答 <span class="muted small">{{ r.questions.length }}</span></h3>
          <p v-if="!r.questions.length" class="muted">这场演示没有提问。</p>
          <div v-for="(q, i) in r.questions" :key="i" class="qa"><b class="selectable">{{ q.question }}</b><p class="selectable">{{ q.answer || '没有回答' }}</p><span v-if="q.sources.length" class="muted small">依据：{{ [...new Set(q.sources.map((s) => [s.title, ...s.path].join(' › ')))].join('；') }}</span></div>
          <template v-if="r.heals.length || bad.length"><h3>脚本要修的地方</h3><ul class="fix"><li v-for="b in bad" :key="b.id">“{{ b.title }}”没有操作成功<button class="link small" @click="go('scripts')">去看脚本</button></li><li v-for="(h, i) in r.heals" :key="i"><span class="grow">步骤 {{ h.stepId }} 的按钮换了位置，现在是：{{ h.desc }}</span><button class="link small" @click="attempt(() => api.applyHeal(r!.meta.packId, r!.meta.scriptId, h.stepId, h.action, h.suggestion as any), '脚本已更新')">更新脚本</button></li></ul></template>
          <h3>讲过的步骤</h3><p class="steps"><span v-for="s in r.steps" :key="s.id" class="tag" :class="{ warn: s.degraded }" :title="clock(s.ms)">{{ s.title }}{{ s.skipped ? '（跳过）' : '' }}</span></p>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { Delete } from '@element-plus/icons-vue';
import type { SessionMeta, SessionReport } from '@smartpresales/core/engine/session';
import { ElMessageBox } from 'element-plus';
import { computed, onUnmounted, ref } from 'vue';
import { api, attempt, clock, on, when } from '../lib/api.ts';
import { app, go } from '../lib/state.ts';
import { demoDraft } from '../../shared/crm.ts';
import { keeping, kept } from '../lib/crm.ts';

const list = ref<SessionMeta[]>([]), id = ref(''), r = ref<SessionReport | null>(null), busy = ref(false), bad = computed(() => r.value?.steps.filter((s) => s.degraded) ?? []);
async function load() { list.value = await api.sessions(); const next = list.value.find((s) => s.id === id.value) ?? list.value[0]; if (next) await open(next.id); else r.value = null; }
async function open(x: string) { id.value = x; r.value = (await attempt(() => api.session(x))) ?? null; }
void load(); onUnmounted(on('sessions', () => void load()));
async function update(p: { customer?: string; note?: string }) { await attempt(() => api.updateSession(id.value, p)); list.value = await api.sessions(); }
async function summarize() { busy.value = true; if (await attempt(() => api.summarize(id.value))) await open(id.value); busy.value = false; }
async function remove() { if (await ElMessageBox.confirm(app.team.user ? '只删除这台电脑上的，团队后台里已经同步的那份还在。' : '删除这条演示记录？', '删除记录', { type: 'warning', confirmButtonText: '删除' }).then(() => true, () => false)) { await attempt(() => api.removeSession(id.value)); await load(); } }
</script>
<style scoped>
.cols { display: grid; grid-template-columns: 270px minmax(0, 1fr); gap: 16px; overflow: hidden; padding-bottom: 18px; } .cols > * { min-height: 0; } .list { overflow: auto; padding: 8px; } .list button { width: 100%; display: grid; gap: 3px; text-align: left; padding: 10px 12px; border-radius: 8px; } .list button:hover { background: var(--sp-surface-2); } .list .on { background: var(--sp-primary-soft); }
.detail { display: flex; flex-direction: column; } .big { font-size: 16px; } .body { overflow: auto; padding: 16px 20px 24px; } h3 { font-size: 15px; margin: 22px 0 8px; } h4 { font-size: 13px; }
.sum { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 14px; padding: 14px 16px; border-radius: 10px; background: linear-gradient(120deg, rgba(15, 179, 191, 0.1), rgba(31, 128, 214, 0.07) 55%, rgba(122, 92, 240, 0.1)); } .sum > p { width: 100%; } .three { width: 100%; display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 16px; } .three li { list-style: disc; margin-left: 18px; }
.todo li { padding: 8px 12px; background: var(--sp-warn-soft); border-radius: 8px; margin-bottom: 6px; } .qa { padding: 12px 0; border-top: 1px solid var(--sp-hairline); } .qa p { color: var(--sp-text-2); margin: 4px 0; } .fix li { display: flex; gap: 10px; padding: 4px 0; } .steps { display: flex; flex-wrap: wrap; gap: 6px; }
</style>
