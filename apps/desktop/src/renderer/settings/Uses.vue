<template>
  <div class="panel panel-body">
    <div v-for="u in USES" :key="u.key" class="field"><div class="l"><b>{{ u.title }}</b><p>{{ u.help }}</p></div>
      <div class="c"><el-select :model-value="value(u.key)" class="sel" filterable :placeholder="options(u.kind, u.vision).length ? '请选择' : '先到“模型服务”填写 Key'" clearable @update:model-value="(v: string) => set(u.key, v)">
        <el-option v-if="u.local" value="local" :label="u.local" /><el-option v-if="u.key === 'rerank'" value="off" label="不重排" />
        <el-option-group v-for="g in options(u.kind, u.vision)" :key="g.name" :label="g.name"><el-option v-for="m in g.models" :key="m.id" :value="`${g.id}|${m.id}`" :label="m.id"><span>{{ m.id }}</span> <span class="muted small">{{ m.note }}</span></el-option></el-option-group>
      </el-select><span v-if="u.local && value(u.key) === 'local' && !has(u.need)" class="tag warn">还没有下载 <button class="link" @click="go('settings', 'offline')">去下载</button></span></div></div>
  </div>
</template>
<script setup lang="ts">
import type { ModelKind } from '@smartpresales/core/llm/providers';
import { ref } from 'vue';
import type { Result } from '../../shared/api.ts';
import type { ModelRef } from '../../shared/settings.ts';
import { api, attempt } from '../lib/api.ts';
import { app, go, save } from '../lib/state.ts';

type Key = 'answer' | 'judge' | 'write' | 'vision' | 'embed' | 'rerank' | 'asr';
const USES: { key: Key; title: string; help: string; kind: ModelKind; vision?: boolean; local?: string; need?: string }[] = [
  { key: 'answer', title: '回答客户提问', help: '优先选择响应快的模型。中转站只使用指定接口，其他服务商可自动切换备用模型。未配置时使用标准问答和本机资料。', kind: 'chat' },
  { key: 'judge', title: '会议自动辅助：判断要不要帮忙', help: '开启自动辅助后，客户每说完一段话都会问它一次，请选免费的小模型。它只判断，不写答案。不选时用团队提供的；都没有时只提示标准答案。', kind: 'chat' },
  { key: 'write', title: '写讲解词和总结', help: '起草脚本、整理演示记录，可以选能力强一些的。', kind: 'chat' },
  { key: 'vision', title: '看图', help: '读扫描件里的文字；按钮换了位置时帮忙找回来。', kind: 'chat', vision: true },
  { key: 'embed', title: '按意思检索', help: '换模型后会自动重建索引。', kind: 'embed', local: '离线模型（推荐）', need: 'bge-small-zh-v1.5' },
  { key: 'rerank', title: '检索结果重排', help: '把最相关的资料排到前面，回答更准。', kind: 'rerank', local: '离线模型（推荐）', need: 'bge-reranker-base' },
  { key: 'asr', title: '听懂提问', help: '把麦克风里的话变成文字。', kind: 'asr', local: '离线模型（推荐）', need: 'sense-voice' },
];
const models = ref<Result<'models'>>([]); void api.models().then((m) => { models.value = m; });
const has = (id?: string) => !id || !models.value.length || models.value.find((m) => m.id === id)?.installed;
const options = (kind: ModelKind, vision?: boolean) => app.settings.providers.filter((p) => p.enabled && (app.secrets['provider:' + p.id]?.length || ['ollama', 'lmstudio', 'custom'].includes(p.preset))).map((p) => ({ id: p.id, name: p.name, models: p.models.filter((m) => m.kind === kind && (!vision || m.vision)) })).filter((g) => g.models.length);
const raw = (k: Key): ModelRef | string | null => (k === 'asr' ? app.settings.asr : app.settings.use[k]);
const value = (k: Key) => { const r = raw(k); return !r ? undefined : typeof r === 'string' ? r : `${r.provider}|${r.model}`; };
async function set(k: Key, v: string) {
  const at = v?.indexOf('|') ?? -1, r = !v ? (['embed', 'rerank', 'asr'].includes(k) ? 'local' : null) : at < 0 ? v : { provider: v.slice(0, at), model: v.slice(at + 1) };
  await attempt(() => (k === 'asr' ? save({ asr: r as ModelRef | 'local' }) : save({ use: { ...app.settings.use, [k]: r } })));
}
</script>
<style scoped>.sel { width: 340px; }</style>
