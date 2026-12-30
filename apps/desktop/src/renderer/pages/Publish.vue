<template>
  <div class="page">
    <div class="page-head"><div class="grow"><h1>发布</h1><p>把脚本变成带配音的视频发给客户，或者放到官网上，让客户自己看、自己问、留下联系方式。</p></div><PackPicker /></div>
    <div v-if="pack" class="page-body cols">
      <section class="panel"><header>导出视频</header><div class="panel-body">
        <p class="muted">助手会在演示窗口里把脚本完整走一遍并拍下来，时长和演示一样。期间不要动演示窗口。</p>
        <Form v-model="v" :fields="[{ key: 'scriptId', label: '脚本', options: scripts }, { key: 'height', label: '清晰度', options: SIZES }]" />
        <el-checkbox v-model="v.subtitles">字幕直接印在画面上</el-checkbox><el-checkbox v-model="v.srt">另存一份字幕文件（.srt）</el-checkbox>
        <div class="row" style="margin-top: 14px"><el-button type="primary" :loading="busy === 'video'" :disabled="!!busy || !v.scriptId" @click="video">导出 MP4</el-button><span v-if="t" class="muted small ellipsis">{{ t.detail }} {{ t.total ? Math.round((t.done / t.total) * 100) + '%' : '' }}</span></div>
        <div v-if="made" class="made"><b>导出完成</b>，{{ clock(made.ms) }}，{{ made.width }}×{{ made.height }} <button class="link" @click="api.openFolder('file', made.out)">打开所在文件夹</button><p v-for="n in [...made.notes, ...made.problems]" :key="n" class="small warnline">{{ n }}</p></div>
      </div></section>

      <section v-if="!app.selected" class="panel"><header>发布到官网</header><div class="panel-body">
        <p class="muted">需要商业版的官网服务，装在自己的服务器上。没有改过的脚本不会重拍。</p>
        <el-checkbox-group v-model="site.ids" class="pick"><el-checkbox v-for="s in pack.scripts" :key="s.id" :value="s.id">{{ s.title }} <span class="muted small">{{ s.minutes }} 分钟</span></el-checkbox></el-checkbox-group>
        <div class="f"><label><span>网站地址</span><el-input v-model="site.url" placeholder="https://demo.example.com" @change="save({ site: { url: site.url.trim() } })" /></label>
          <label><span>管理口令</span><el-input v-model="site.token" type="password" show-password :placeholder="app.secrets['site:token'] ? '已保存，留空不改' : '网站启动时设置的 ADMIN_TOKEN'" @change="saveToken" /></label></div>
        <div class="row"><el-button type="primary" :loading="busy === 'upload'" :disabled="!!busy || !site.ids.length" @click="upload">生成并上传</el-button><el-button :loading="busy === 'build'" :disabled="!!busy || !site.ids.length" @click="build">只生成文件</el-button></div>
        <p v-if="result" class="made">{{ result }}</p>
      </div></section>

      <section v-if="!app.selected" class="panel wide"><header><span class="grow">官网线索</span><el-button size="small" :loading="busy === 'leads'" @click="leads">刷新</el-button></header>
        <el-table v-if="rows.length" :data="rows"><el-table-column label="时间" width="150"><template #default="{ row }">{{ when(row.at) }}</template></el-table-column><el-table-column prop="name" label="姓名" width="100" /><el-table-column prop="company" label="公司" min-width="140" /><el-table-column prop="contact" label="联系方式" width="160" class-name="selectable" /><el-table-column label="看过" min-width="160"><template #default="{ row }">{{ row.watched.map((w: any) => `${w.title} ${Math.round(w.share * 100)}%`).join('、') }}</template></el-table-column><el-table-column label="问过" min-width="220"><template #default="{ row }">{{ row.questions.join('；') }}</template></el-table-column><el-table-column prop="note" label="留言" min-width="140" /><el-table-column width="70"><template #default="{ row }"><el-button link size="small" @click="removeLead(row)">删除</el-button></template></el-table-column></el-table>
        <div v-else class="empty"><p>{{ asked ? '还没有人留下联系方式。' : '填好网站地址和管理口令后，点“刷新”查看访客留下的联系方式和问过的问题。' }}</p></div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import type { Lead } from '@smartpresales/core/site/types';
import { ElMessageBox } from 'element-plus';
import { computed, reactive, ref, watch } from 'vue';
import type { Result } from '../../shared/api.ts';
import type { VideoHeight } from '../../shared/encoder.ts';
import { api, attempt, clock, when } from '../lib/api.ts';
import { app, currentPack as pack, save, task } from '../lib/state.ts';
import Form from '../parts/Form.vue';
import PackPicker from '../parts/PackPicker.vue';

const SIZES = [{ value: '2160', label: '4K，在 4K 大屏上放' }, { value: '1440', label: '2K，推荐' }, { value: '1080', label: '1080p' }, { value: '720', label: '720p，文件最小' }];
const scripts = computed(() => (pack.value?.scripts ?? []).map((s) => ({ value: s.id, label: `${s.title}（${s.minutes} 分钟）` })));
const v = reactive({ scriptId: '', height: '1440', subtitles: true, srt: false }), site = reactive({ ids: [] as string[], url: app.settings.site.url, token: '' }), busy = ref(''), made = ref<Result<'exportVideo'>>(null), result = ref(''), rows = ref<Lead[]>([]), asked = ref(false), t = task('export');
watch(() => pack.value?.id, () => { v.scriptId = pack.value?.scripts[0]?.id ?? ''; site.ids = []; }, { immediate: true });
async function run<T>(name: string, f: () => Promise<T>) { busy.value = name; const r = await attempt(f); busy.value = ''; return r; }
async function video() { made.value = null; made.value = (await run('video', () => api.exportVideo({ packId: pack.value!.id, scriptId: v.scriptId, height: Number(v.height) as VideoHeight, subtitles: v.subtitles, srt: v.srt }))) ?? null; }
const opts = () => ({ packId: pack.value!.id, scriptIds: [...site.ids], height: 1080 as const });
const told = (b: Result<'buildSite'>, done: string) => { result.value = `${done}：${b.demos.length} 个演示${b.reused ? `，其中 ${b.reused} 个没有改动、沿用上次的视频` : ''}。${b.problems.length ? '注意：' + b.problems.join('；') : ''}`; };
async function build() { result.value = ''; const b = await run('build', () => api.buildSite(opts())); if (b) told(b, '已生成'); }
async function upload() { result.value = ''; const b = await run('upload', () => api.uploadSite(opts())); if (b) told(b, '已上传'); }
async function saveToken() { if (site.token) { await attempt(() => api.setSecret('site:token', site.token), '已保存'); site.token = ''; } }
async function leads() { const r = await run('leads', () => api.siteLeads()); if (r) { rows.value = r; asked.value = true; } }
async function removeLead(l: Lead) {
  if (!(await ElMessageBox.confirm(`从网站上删除“${l.name || l.contact}”留下的联系方式？删除后不能恢复。`, '删除线索', { type: 'warning', confirmButtonText: '删除' }).then(() => true, () => false))) return;
  await attempt(async () => { await api.removeSiteLead(l.id); rows.value = rows.value.filter((x) => x.id !== l.id); }, '已删除');
}
</script>
<style scoped>
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-content: start; } .wide { grid-column: 1 / -1; } .panel-body > p { margin-bottom: 14px; } .pick { display: grid; margin-bottom: 14px; } .f { display: grid; gap: 10px; margin-bottom: 14px; } .f label { display: grid; grid-template-columns: 90px 1fr; align-items: center; }
.made { margin-top: 14px; padding: 10px 14px; border-radius: 8px; background: var(--sp-ok-soft); color: var(--sp-ok-ink); } .warnline { color: var(--sp-warn-ink); }
</style>
