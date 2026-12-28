<template>
  <div class="v">
    <el-select :model-value="source" class="src" @update:model-value="pickSource"><el-option value="system" label="系统语音（免费、离线）" /><el-option v-for="m in local" :key="m.id" :value="'local|' + m.id" :label="`${m.name}（离线）`" /><el-option v-for="o in online" :key="o.value" :value="o.value" :label="o.label" /></el-select>
    <el-select v-if="model.kind !== 'local' || voices.length" :model-value="voice" class="who" filterable :allow-create="model.kind === 'api'" placeholder="音色" :loading="loading" @update:model-value="pickVoice"><el-option v-if="model.kind === 'system'" value="" label="自动选择中文语音" /><el-option v-for="x in voices" :key="x.id" :value="x.id" :label="x.name"><span>{{ x.name }}</span> <span class="muted small">{{ x.note ?? (x.lang && !x.lang.startsWith('zh') ? x.lang : '') }}</span></el-option></el-select>
    <el-button :loading="playing" @click="hear">试听</el-button>
    <p v-if="quick && slow" class="slow">这个声音每句要十几秒才出来，客户会等着。答疑请换一个出声快的；讲解和标准问答提前生成好以后，照样用讲解的声音。</p>
  </div>
</template>
<script setup lang="ts">
import type { Voice } from '@smartpresales/core/speech/types';
import { computed, ref, watch } from 'vue';
import type { Result } from '../../shared/api.ts';
import type { VoiceChoice } from '../../shared/settings.ts';
import { api, attempt } from '../lib/api.ts';
import { app, currentPack } from '../lib/state.ts';
import { playSample } from '../lib/sound.ts';

const props = defineProps<{ text: string; models: Result<'models'>; /** somebody waits while it is made */ quick?: boolean }>(), model = defineModel<VoiceChoice>({ required: true });
const voices = ref<Voice[]>([]), loading = ref(false), playing = ref(false);
const slow = computed(() => model.value.kind === 'api' && /-free$/.test(model.value.model));
const local = computed(() => props.models.filter((m) => m.kind === 'tts' && m.installed));
const online = computed(() => app.settings.providers.filter((p) => p.enabled).flatMap((p) => p.models.filter((m) => m.kind === 'tts').map((m) => ({ value: `api|${p.id}|${m.id}`, label: `${p.name}　${m.id}` }))));
const source = computed(() => { const m = model.value; return m.kind === 'system' ? 'system' : m.kind === 'local' ? `local|${m.model}` : `api|${m.provider}|${m.model}`; }), voice = computed(() => (model.value.kind === 'local' ? String(model.value.sid) : model.value.voice));
/** The voices of 豆包 belong to one generation of the model and are refused by the others. */
const fits = (id: string, m: string) => !/_uranus_bigtts$/.test(id) || /_v3_/.test(id) === /3\.0/.test(m);
async function load() { const m = model.value; loading.value = true; voices.value = await api.voices(m.kind === 'system' ? { kind: 'system' } : m.kind === 'local' ? { kind: 'local', model: m.model } : { kind: 'api', provider: m.provider }).then((all) => (m.kind === 'api' ? all.filter((x) => fits(x.id, m.model)) : all), () => []); loading.value = false; }
watch(source, load, { immediate: true });
async function pickSource(v: string) {
  const [kind, a, b] = v.split('|') as [string, string, string], speed = model.value.speed;
  model.value = kind === 'system' ? { kind: 'system', voice: '', speed } : kind === 'local' ? { kind: 'local', model: a, sid: 0, speed } : { kind: 'api', provider: a, model: v.slice(kind.length + a.length + 2), voice: '', speed };
  await load(); const first = voices.value[0]; if (first && kind !== 'system') pickVoice(first.id); void b;
}
const pickVoice = (id: string) => { const m = model.value; model.value = m.kind === 'local' ? { ...m, sid: Number(id) } : { ...m, voice: id }; };
async function hear() { playing.value = true; await attempt(async () => { const c = await api.previewVoice(model.value, props.text, currentPack.value?.id); await playSample(c.audio, c.mime); }); playing.value = false; }
</script>
<style scoped>.slow { flex-basis: 100%; font-size: 12.5px; color: var(--sp-warn-ink); } .v { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; } .src { width: 270px; } .who { width: 200px; }</style>
