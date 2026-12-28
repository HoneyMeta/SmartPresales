<template>
  <div class="panel panel-body">
    <div class="field"><div class="l"><b>讲解的声音</b><p>讲解词和标准问答提前生成一次，就能反复播放，选音质好的。</p></div><div class="c"><VoicePicker :model-value="app.settings.voice.script" :models="models" text="各位好，我用几分钟带大家看看，一张订单从接单到交货，在系统里是怎么走完的。" @update:model-value="(v) => setVoice({ script: v })" /></div></div>
    <div class="field"><div class="l"><b>答疑的声音</b><p>临场想出来的回答用它念。客户在等，选出声快的。</p></div><div class="c"><VoicePicker quick :model-value="app.settings.voice.answer" :models="models" text="可以的。报工既能在电脑上做，也能用手机扫码完成。" @update:model-value="(v) => setVoice({ answer: v })" /><button class="link small" @click="setVoice({ answer: { ...app.settings.voice.script } })">和讲解用同一个</button></div></div>
    <div class="field"><div class="l"><b>播放速度</b><p>讲解和答疑都按这个速度播，改了马上生效，不用重新生成。演示时在浮窗上也能改。</p></div><div class="c"><el-slider class="w" :model-value="app.settings.player.rate" :min="RATE.min" :max="RATE.max" :step="0.1" :format-tooltip="(v: number) => `${v.toFixed(1)} 倍`" @change="(v: any) => attempt(() => api.setRate(Number(v)))" /><span class="num">{{ app.settings.player.rate.toFixed(1) }} 倍</span></div></div>
    <div class="field"><div class="l"><b>从哪里播放</b><p>线上会议里，选会议软件能收到的虚拟声卡，或者在共享屏幕时勾选“共享电脑声音”。</p></div><div class="c"><el-select :model-value="app.settings.voice.output" class="w" @update:model-value="(v: string) => setVoice({ output: v })"><el-option value="" label="系统默认" /><el-option v-for="d in outs" :key="d.id" :value="d.id" :label="d.name" /></el-select></div></div>
    <div class="field"><div class="l"><b>麦克风</b><p>按一下麦克风按钮或快捷键，说完自动结束。</p></div><div class="c"><el-select :model-value="app.settings.microphone" class="w" @update:model-value="(v: string) => save({ microphone: v })"><el-option value="" label="系统默认" /><el-option v-for="d in ins" :key="d.id" :value="d.id" :label="d.name" /></el-select><el-button :type="mic.phase === 'recording' ? 'warning' : ''" :loading="mic.phase === 'recognizing'" @click="tryMic">{{ mic.phase === 'recording' ? '正在听，说完自动结束' : '说一句试试' }}</el-button><span v-if="heard" class="selectable">听到：{{ heard }}</span></div></div>
    <div class="field"><div class="l"><b>已生成的语音</b><p>同样的内容不会重复生成、重复收费。</p></div><div class="c"><span>{{ cache ? `${Math.floor(cache.files / 2)} 段，${bytes(cache.bytes)}` : '…' }}</span><el-button size="small" @click="clear">清空</el-button></div></div>
  </div>
</template>
<script setup lang="ts">
import { ElMessageBox } from 'element-plus';
import { ref } from 'vue';
import type { Result } from '../../shared/api.ts';
import { RATE } from '../../shared/rate.ts';
import type { Settings } from '../../shared/settings.ts';
import { api, attempt, bytes } from '../lib/api.ts';
import { app, save } from '../lib/state.ts';
import { devices, listen, mic } from '../lib/sound.ts';
import VoicePicker from '../parts/VoicePicker.vue';

const models = ref<Result<'models'>>([]), outs = ref<{ id: string; name: string }[]>([]), ins = ref<{ id: string; name: string }[]>([]), cache = ref<Result<'voiceCache'>>(), heard = ref('');
void api.models().then((m) => { models.value = m; }); void api.voiceCache().then((c) => { cache.value = c; }); void devices('audiooutput').then((d) => { outs.value = d; }); void devices('audioinput').then((d) => { ins.value = d; });
const setVoice = (p: Partial<Settings['voice']>) => attempt(() => save({ voice: { ...app.settings.voice, ...p } }));
async function tryMic() { heard.value = ''; await listen(async (w) => { heard.value = (await api.recognize(w)) || '（没有听清）'; }); }
async function clear() { if (await ElMessageBox.confirm('清空后，下次演示要重新生成语音，在线服务会重新收费。', '清空已生成的语音', { confirmButtonText: '清空' }).then(() => true, () => false)) { await attempt(() => api.clearVoiceCache(), '已清空'); cache.value = await api.voiceCache(); } }
</script>
<style scoped>.w { width: 320px; }</style>
