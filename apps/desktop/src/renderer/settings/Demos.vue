<template>
  <div v-if="list !== null" class="panel">
    <header><b>可下载的演示</b><span v-if="fresh" class="tag pri">{{ fresh }} 个还没下载</span><span class="grow" /><button class="ghost" :disabled="reading" @click="load">{{ reading ? '正在读取…' : '刷新' }}</button></header>
    <div class="panel-body">
      <p class="muted">新做好的演示会放在这里，要哪个就下载哪个，不用更新客户端。讲解录音由 AI 合成，下载后不用配置语音、断网也能讲。</p>
      <p v-if="error" class="bad selectable">{{ error }}</p>
      <p v-else-if="list && !list.length" class="muted">{{ app.selected ? '当前客户用的产品没有可下载的演示。' : '现在没有可以下载的演示。' }}</p>
      <div v-for="d in list" :key="d.id" class="field">
        <div class="l"><b>{{ d.name }}</b> <span class="muted small num">{{ d.version }}</span><p>{{ d.scripts.length }} 个脚本，{{ minutes(d) }}</p></div>
        <div class="c col">
          <p>{{ d.desc }}</p>
          <p v-if="d.state === 'update' && d.notes" class="muted small notes">{{ d.notes }}</p>
          <div class="row wrap">
            <template v-if="job(d.id)"><el-progress class="bar" :percentage="job(d.id)!.total ? Math.floor((job(d.id)!.done / job(d.id)!.total) * 100) : 0" /><span class="muted small num">{{ job(d.id)!.detail }}</span><el-button size="small" @click="api.cancelTask('demo:' + d.id)">取消</el-button></template>
            <template v-else>
              <span v-if="d.state === 'program'" class="muted small">要 {{ d.app }} 以上的客户端才能用。<button class="link" @click="go('settings', 'about')">去更新客户端</button></span>
              <el-button v-else-if="d.state === 'new'" type="primary" plain @click="get(d, true, true)">下载 {{ bytes(d.bytes + (d.voice?.bytes ?? 0)) }}</el-button>
              <el-button v-else-if="d.state === 'update'" type="primary" plain @click="get(d, true, !!d.voice && d.voice.state !== 'none')">更新到 {{ d.version }}</el-button>
              <span v-else class="tag ok">已下载</span>
              <template v-if="d.voice && d.had">
                <template v-if="d.voice.state === 'none'"><button v-if="d.state !== 'program'" class="link small" @click="get(d, false, true)">下载讲解录音 {{ bytes(d.voice.bytes) }}</button></template>
                <template v-else><button v-if="d.voice.state === 'old' && d.state === 'have'" class="link small" @click="get(d, false, true)">录音有更新，下载 {{ bytes(d.voice.bytes) }}</button><span class="muted small">讲解用录音：{{ d.voice.by }}</span><button class="link small" @click="drop(d)">删除录音</button></template>
              </template>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { ElMessageBox } from 'element-plus';
import { computed, ref } from 'vue';
import type { Result } from '../../shared/api.ts';
import { api, attempt, bytes } from '../lib/api.ts';
import { app, go, pickPack } from '../lib/state.ts';
type D = NonNullable<Result<'demos'>>[number];
// undefined: not read yet · null: this program knows of no list
const list = ref<D[] | null | undefined>(undefined), error = ref(''), reading = ref(false), job = (id: string) => app.tasks.find((t) => t.id === 'demo:' + id), fresh = computed(() => list.value?.filter((d) => d.state === 'new').length ?? 0);
const minutes = (d: D) => { const n = d.scripts.map((s) => s.minutes), a = Math.min(...n), b = Math.max(...n); return !n.length ? '' : a === b ? `约 ${a} 分钟` : `${a} 到 ${b} 分钟`; };
async function load() { reading.value = true; try { list.value = await api.demos(); error.value = ''; } catch (e) { error.value = (e as Error).message; list.value ??= []; } reading.value = false; }
void load();
const yes = (t: string, title: string, ok: string) => ElMessageBox.confirm(t, title, { type: 'warning', confirmButtonText: ok }).then(() => true, () => false);
async function get(d: D, pack: boolean, voice: boolean) {
  const replace = pack && d.edited;
  if (replace && !(await yes('你在这台电脑上改过它。换成新版后，自己加的脚本、资料和改过的问答会保留，改过的讲解词、读音和术语换成新版的内容。原来的整份留作备份，在产品包文件夹旁边。', `更新 ${d.name}`, '更新'))) return;
  const ok = await attempt(async () => { await api.getDemo(d.id, { pack, voice, replace }); return true; }, pack ? `“${d.name}”可以用了` : '录音已下载，下次讲解就用它');
  if (ok && pack && d.state === 'new') pickPack(d.id);
  await load();
}
async function drop(d: D) { if (await yes('以后讲解改用“语音”设置里选的声音。需要时可以再下载。', `删除 ${d.name} 的录音`, '删除')) { await attempt(() => api.dropDemoVoice(d.id), '已删除'); await load(); } }
</script>
<style scoped>.bar { width: 260px; } .bad { color: var(--sp-bad-ink); margin-top: 8px; } .field { margin-top: 6px; } .col { display: grid !important; justify-items: start; align-content: start; } .wrap { flex-wrap: wrap; } .notes { white-space: pre-wrap; }</style>
