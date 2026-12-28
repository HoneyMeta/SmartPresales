<template>
  <Console v-if="live || showEnd" @close="ended = 0" />
  <div v-else class="page">
    <div class="page-head">
      <div class="grow"><h1>演示</h1><p v-if="app.selected">{{ app.selected.login ? '选好脚本和讲解方式，开始时将使用所选账号自动登录。' : '请先在演示窗口手动登录，然后选择脚本开始演示。' }}</p><p v-else>选好脚本，做一次自检，就可以对着客户开始了。</p></div>
      <PackPicker v-if="!nav.sharing && !app.selected" />
    </div>
    <div v-if="!pack" class="page-body"><div class="empty panel"><h3>还没有产品包</h3><p>产品包里装着一款软件的演示脚本、资料和问答口径。可以导入别人给的，也可以自己新建。</p><div class="row"><el-button type="primary" @click="attempt(() => api.importPack())">导入产品包</el-button><el-button @click="go('settings', 'packs')">新建产品包</el-button></div></div></div>
    <div v-else class="page-body cols">
      <section>
        <ul class="scripts">
          <li v-for="s in pack.scripts" :key="s.id"><button class="script" :class="{ on: s.id === chosen?.id }" @click="scriptId = s.id">
            <span class="min num">{{ minutesAt(s.minutes, app.settings.player.rate) }}<small>分钟</small></span>
            <span class="grow"><b>{{ s.title }}</b><span class="muted">{{ s.desc || `${s.steps} 步` }}</span></span>
            <span v-if="s.audience" class="tag">{{ s.audience }}</span>
          </button></li>
        </ul>
        <div v-if="!pack.scripts.length" class="empty panel"><h3>这个产品还没有演示脚本</h3><p>打开软件照平时那样操作一遍，助手会录下来，再起草讲解词。</p><el-button type="primary" @click="go('scripts')">录制第一个脚本</el-button></div>
        <details v-if="outline.length" :open="!!app.selected" class="outline panel"><summary>讲解大纲 <span class="muted">共 {{ chosen?.steps }} 步，已选 {{ sections.length }} / {{ outline.length }} 章</span></summary>
          <div class="row pick">
            <button class="link small" :disabled="sections.length === outline.length" @click="sections = outline.map(s => s.id)">全选</button>
            <button class="link small" :disabled="!sections.length" @click="sections = []">清空选择</button>
            <span v-if="!sections.length" class="small warn">请至少选择一章</span>
          </div>
          <el-checkbox v-for="(s, i) in outline" :key="s.id" v-model="sections" :value="s.id"><b>{{ i + 1 }}. {{ s.title }}</b>
            <span v-if="s.steps.length > 1 || s.steps[0]?.title !== s.title" class="muted small">　{{ s.steps.map(x => x.title).join('、') }}</span>
          </el-checkbox>
        </details>
      </section>

      <aside v-if="chosen" class="start panel">
        <div class="cover" :class="{food:app.selected?.pack === 'smartmom-food'}"><span>本次讲解</span><b class="ellipsis">{{ chosen.title }}</b></div>
        <div class="panel-body">
          <div class="modes" role="radiogroup" aria-label="演示方式">
            <button role="radio" :aria-checked="mode === 'auto'" :class="{ on: mode === 'auto' }" @click="mode = 'auto'"><b>自动讲解</b><span>助手操作、配音、答疑</span></button>
            <button role="radio" :aria-checked="mode === 'assist'" :class="{ on: mode === 'assist' }" @click="mode = 'assist'"><b>陪我讲</b><span>助手操作和提词，我来讲</span></button>
          </div>
          <el-input v-if="!app.selected && !nav.sharing" v-model="customer" placeholder="客户名称（写进演示记录，可以不填）" maxlength="60" />
          <div class="services small">
            <div><span>实时问答</span><span v-if="activeAnswer" class="ellipsis">{{ nav.sharing ? '已配置在线问答' : activeAnswer }}</span>
              <template v-else><span class="muted">仅本机资料</span><button v-if="!nav.sharing" class="link" @click="relay?.show()">配置中转站</button></template>
            </div>
            <div v-if="mode === 'auto'"><span>讲解语音</span><span v-if="nav.sharing" class="ellipsis">{{ voiceLabel }}</span><button v-else class="link ellipsis" :title="voiceLabel" @click="go('settings', 'voice')">{{ voiceLabel }}</button></div>
          </div>
          <RelaySettings v-if="!nav.sharing" ref="relay" />
          <div v-if="staff" class="with small">
            <p v-if="app.meeting" class="row"><i class="dot ok" /><span class="grow">会议助理{{ app.meeting.paused ? '暂停中' : '正在记录' }}</span><button class="link" @click="go('meeting')">去看看</button></p>
            <template v-else>
              <el-checkbox v-model="options.consent" class="consent"><b>同时记录会议</b>　已告知参会人并获得同意</el-checkbox>
              <template v-if="options.consent">
                <p class="row"><span class="grow muted">{{ how }}</span><button v-if="!room.installed" class="link" @click="showModels()">下载识别模型</button><button class="link" @click="go('meeting')">改设置</button></p>
                <div v-if="options.transcribe" class="row assist"><span class="grow"><b>AI 自动辅助</b><small v-if="!room.assist">客户说完问题，浮窗里给出可以说的话</small></span><el-switch v-model="room.assist" aria-label="开会时打开 AI 自动辅助" /></div>
                <small v-if="options.transcribe && room.assist">{{ assistNotice(room.judge.name) }}</small>
                <p v-if="!app.settings.hideWhileSharing" class="row"><span class="grow muted">整屏共享会露出浮窗</span><button class="link" @click="setPrivacy(true)">开隐蔽模式</button></p>
              </template>
              <p v-if="room.problem" class="warn" role="alert">会议没有开起来：{{ room.problem.replace(/。$/, '') }}。可以先开始演示，之后在浮窗里再开。</p>
            </template>
          </div>
          <el-button class="go" type="primary" size="large" :loading="starting" :disabled="checking || !sections.length" @click="start()">{{ options.consent && !app.meeting ? '开始会议和演示' : '开始演示' }}</el-button>
          <button v-if="left && sections.length" :disabled="checking || starting" class="link small resume" @click="start(left.id)">接着上次的讲：第 {{ left.index + 1 }} 步 {{ left.title }}</button>
          <p v-if="app.badHotkeys.length && nav.sharing" class="muted small keys">部分快捷键被占用，请用悬浮控制条暂停或提问。</p>
          <p v-else-if="app.badHotkeys.length" class="small keys taken"><kbd>{{ app.badHotkeys.join('、') }}</kbd> 被别的程序占用，按了没反应。<button class="link" @click="go('settings', 'general')">换一个</button></p>
          <p v-else class="muted small keys">暂停 <kbd>{{ hk.pause }}</kbd>　下一步 <kbd>{{ hk.next }}</kbd></p>
        </div>
        <header><span class="grow">演示前自检</span><el-button size="small" :loading="checking" :disabled="starting" @click="check">{{ checks.length ? '重新检查' : '开始检查' }}</el-button></header>
        <ul class="checks">
          <li v-for="c in checks" :key="c.id"><el-icon :class="c.status" :size="17"><component :is="ICON[c.status]" /></el-icon><div class="grow"><b>{{ c.title }}</b><p>{{ app.selected && c.fix === 'login' && c.status === 'fail' ? '请回到客户工作台选择有效的网站账号，或先在演示窗口手动登录。' : c.detail || '正在检查…' }}</p></div><button v-if="c.fix && c.status !== 'ok' && (!nav.sharing || ['browser','voice'].includes(c.fix)) && (!app.selected || !['login','address'].includes(c.fix))" class="link small" @click="fix(c.fix)">{{ FIX[c.fix] }}</button></li>
          <li v-if="!checks.length" class="muted small">检查演示地址、登录、语音、大模型和知识库，约需十几秒。建议客户到之前做一次。</li>
        </ul>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { CircleCheckFilled, CircleCloseFilled, Loading, WarningFilled } from '@element-plus/icons-vue';
import { presetOf } from '@smartpresales/core/llm/providers';
import type { CheckItem } from '@smartpresales/core/engine/preflight';
import { ElMessageBox } from 'element-plus';
import { computed, onUnmounted, ref, watch } from 'vue';
import type { Result } from '../../shared/api.ts';
import { assistNotice } from '../../shared/meeting.ts';
import { minutesAt } from '../../shared/rate.ts';
import { api, attempt, on } from '../lib/api.ts';
import { controls, room } from '../lib/meeting-room.ts';
import { activeAnswer, app, currentPack as pack, go, live, nav, setPrivacy, showModels, staff } from '../lib/state.ts';
import Console from '../parts/Console.vue';
import PackPicker from '../parts/PackPicker.vue';
import RelaySettings from '../parts/RelaySettings.vue';

const relay = ref<InstanceType<typeof RelaySettings>>();
const options = room.options;
const how = computed(() => {
  const from = [options.mic && '麦克风', options.system && '电脑声音'].filter(Boolean).join('和'), keep = { text: '只存文字', audio: '保存录音', video: '保存录屏' }[options.mode];
  return options.transcribe ? `听${from}，${keep}` : options.mode === 'text' ? '没有识别模型，只能手动补录发言' : keep;
});
const voiceLabel = computed(() => {
  const c = app.settings.voice.script;
  if (c.kind === 'system') return '系统语音';
  if (c.kind === 'local') return '离线语音';
  const p = app.settings.providers.find(x => x.id === c.provider);
  if (!p) return '请重新选择语音';
  const voice = presetOf(p.preset).voices?.find(x => x.id === c.voice);
  const missing = !app.secrets['provider:' + p.id]?.length && p.preset !== 'custom';
  const provider = nav.sharing ? (p.preset === 'custom' ? '自定义语音' : presetOf(p.preset).name) : p.name;
  return provider + (voice ? ' · ' + voice.name : '') + (missing ? '（未配置密钥）' : '');
});

const ICON = { ok: CircleCheckFilled, warn: WarningFilled, fail: CircleCloseFilled, running: Loading };
const FIX: Record<string, string> = { login: '填写账号', browser: '打开', voice: '生成语音', provider: '去配置', knowledge: '去添加', address: '改地址' };
const scriptId = ref(''), mode = ref<'auto' | 'assist'>((localStorage.getItem('mode') as 'auto') || 'auto'), customer = ref(''), starting = ref(false), checking = ref(false), checks = ref<CheckItem[]>([]);
const detail = ref<Result<'pack'> | null>(null), sections = ref<string[]>([]);
const chosen = computed(() => pack.value?.scripts.find((s) => s.id === scriptId.value) ?? pack.value?.scripts[0]), hk = computed(() => app.settings.hotkeys);
const outline = computed(() => detail.value?.scripts.find((s) => s.id === chosen.value?.id)?.sections ?? []);
watch(() => [pack.value?.id, app.packs], async () => { checks.value = []; detail.value = pack.value ? await api.pack(pack.value.id).catch(() => null) : null; }, { immediate: true });
watch(() => [outline.value, chosen.value?.id], () => { sections.value = outline.value.map((s) => s.id); }, { immediate: true });
watch(() => chosen.value?.id, () => { checks.value = checks.value.filter((c) => c.id !== 'voice'); });
watch(mode, (m) => localStorage.setItem('mode', m));
onUnmounted(on('check', (c) => { const i = checks.value.findIndex((x) => x.id === c.id); if (i < 0) checks.value.push(c); else checks.value[i] = c; }));

const ended = ref(0), showEnd = computed(() => ended.value > 0);
watch(() => app.player?.phase, (p, before) => { if (p === 'finished' && before) ended.value = Date.now(); else if (p && p !== 'finished') ended.value = 0; });

async function check() { checking.value = true; checks.value = []; await attempt(() => api.check(pack.value!.id, chosen.value?.id)); checking.value = false; }
/** Where a demo that was stopped halfway can be taken up again. */
const stopped = ref<{ pack: string; script: string; id: string; index: number; title: string } | null>(null), left = computed(() => (stopped.value && stopped.value.pack === pack.value?.id && stopped.value.script === chosen.value?.id ? stopped.value : null));
watch(() => app.player, (p, was) => { if (p?.phase === 'idle' && was?.step && live.value === false && !['idle', 'finished'].includes(was.phase)) stopped.value = was.index > 0 ? { pack: was.packId, script: was.scriptId, id: was.step.id, index: was.index, title: was.step.title } : null; else if (p?.phase === 'finished') stopped.value = null; });
async function start(from?: string) {
  if (checking.value || starting.value || !sections.value.length) return;
  const packId = pack.value!.id, scriptId = chosen.value!.id;
  if (mode.value === 'auto') {
    // a voice that needs ten seconds and more for a sentence cannot keep up with the talk
    const e = await api.estimateVoice(packId, scriptId).catch(() => null);
    if (e?.slow && e.missing) {
      const go = await ElMessageBox.confirm(`还有 ${e.missing} 段语音没有生成。${e.engine}每段要十几秒，边讲边生成会卡住。先生成好再讲，大约 ${Math.max(1, Math.ceil((e.missing * 20) / 4 / 60))} 分钟，以后不用再等。`, '先把声音准备好', { confirmButtonText: '先生成', cancelButtonText: '直接开始', distinguishCancelAndClose: true }).then(() => 'make', (a) => (a === 'cancel' ? 'start' : ''));
      if (!go) return;
      if (go === 'make') { await attempt(() => api.prepareVoice(packId, scriptId), '语音已生成，可以开始了'); return; }
    }
  }
  starting.value = true; const all = sections.value.length === outline.value.length;
  // Did not come about: said on the page, and the next click starts the demo alone.
  if (staff.value && options.consent && !app.meeting && !await controls.start()) { starting.value = false; return; }
  await attempt(() => api.startDemo({ packId, scriptId, from, mode: mode.value, customer: customer.value.trim(), sections: all ? undefined : [...sections.value] })); starting.value = false;
}
async function fix(what: NonNullable<CheckItem['fix']>) {
  if (what === 'browser') { await attempt(() => api.openBrowser()); return check(); }
  if (what === 'voice') { if (checks.value.find((c) => c.id === 'voice')?.status === 'warn') { await attempt(() => api.prepareVoice(pack.value!.id, chosen.value!.id), '讲解语音已生成'); return check(); } return go('settings', 'voice'); }
  if (what === 'knowledge') return go('knowledge');
  go('settings', what === 'provider' ? 'models' : `packs:${pack.value!.id}`);
}
</script>

<style scoped>
.cols { display: grid; grid-template-columns: minmax(0, 1fr) 372px; gap: 20px; align-items: start; }
.scripts { display: grid; gap: 8px; }
.script { width: 100%; display: flex; align-items: center; gap: 18px; padding: 14px 18px; text-align: left; background: var(--sp-surface); border: 1px solid var(--sp-border); border-radius: var(--sp-r-lg); transition: border-color 0.15s, box-shadow 0.15s; }
.script:hover { border-color: var(--sp-border-strong); } .script.on { border-color: var(--sp-primary); box-shadow: inset 0 0 0 1px var(--sp-primary); }
.script b { display: block; font-size: 15.5px; } .script .muted { display: block; font-size: 13px; }
.min { width: 52px; text-align: right; font-size: 26px; line-height: 1; color: var(--sp-primary); } .min small { display: block; font-size: 11px; color: var(--sp-text-3); margin-top: 4px; }
.outline { margin-top: 14px; padding: 12px 18px; } .outline summary { cursor: pointer; font-weight: 600; } .outline summary .muted { font-weight: 400; margin-left: 6px; }
.outline .pick { margin:10px 0 2px; gap:14px; }
.pick button:disabled { color:var(--sp-text-3); cursor:default; }
.outline :deep(.el-checkbox) { margin:8px 0 0; height: auto; align-items: flex-start; white-space: normal; width: 100%; } .outline :deep(.el-checkbox__label) { line-height: 1.6; } .outline :deep(.el-checkbox__input) { margin-top: 4px; }
.services { display: grid; gap: 6px; min-width: 0; }
.services > div { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.services > div > :first-child { color: var(--sp-text-3); flex: none; }
.services > div > :last-child { margin-left: auto; min-width: 0; }
.start { position: sticky; top: 0; } .start .panel-body { display: grid; gap: 12px; }
.modes { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } .modes button { padding: 10px 12px; text-align: left; border: 1px solid var(--sp-border); border-radius: var(--sp-r-md); } .modes b { display: block; } .modes span { font-size: 12px; color: var(--sp-text-3); }
.modes .on { border-color: var(--sp-primary); background: var(--sp-primary-soft); } .modes .on b { color: var(--sp-primary); }
.resume { justify-self: center; max-width: 100%; } .go { width: 100%; height: 46px; font-size: 16px; } .keys { text-align: center; } kbd { font: 11.5px var(--sp-num); padding: 1px 6px; border: 1px solid var(--sp-border); border-bottom-width: 2px; border-radius: 5px; background: var(--sp-surface-2); }
.with { display:grid; gap:7px; padding:9px 12px; border:1px solid var(--sp-border); border-radius:var(--sp-r-md); background:var(--sp-surface-2); }
.with .row { gap:10px; } .with small { font-size:12px; line-height:1.55; color:var(--sp-text-3); } .with .assist small { display:block; } .with .link { white-space:nowrap; } .with .warn { line-height:1.55; }
.with :deep(.el-checkbox) { height:auto; margin:0; white-space:normal; } .with :deep(.el-checkbox__label) { line-height:1.5; font-size:13px; color:var(--sp-text-2); }
.start > header { border-top: 1px solid var(--sp-hairline); }
.checks { padding: 8px 16px 16px; display: grid; gap: 10px; } .checks li { display: flex; gap: 10px; align-items: flex-start; } .checks p { color: var(--sp-text-3); font-size: 12.5px; line-height: 1.5; overflow-wrap: anywhere; } .checks .el-icon { margin-top: 2px; }
.ok { color: var(--sp-ok); } .warn { color: var(--sp-amber); } .fail { color: var(--sp-bad); } .running { color: var(--sp-cyan); animation: spin 1s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
@media (max-width: 1180px) { .cols { grid-template-columns: minmax(0, 1fr) 330px; } }
.cover{border-radius:13px 13px 0 0;padding:17px 20px;background:linear-gradient(90deg,#0c3436f5,#0c292e6b),url('../design/images/production.webp') center 48%/cover;color:white;}
.cover.food{background-image:linear-gradient(90deg,#0c3436f5,#0c292e80),url('../design/images/food.webp');}
.cover span{font-size:12px;color:#cce3de;}
.cover b{display:block;font-size:17px;margin-top:3px;}
.script.on{background:#f4fcf9;border-color:#438b84;box-shadow:inset 3px 0 #14756e;}
.script .min{color:#18665e;}
.script .min small{margin-top:3px;}
.modes .on{background:#e9f6f2;}
@media(max-height:755px){.cover{display:none;}.start{top:0;}}
</style>
