<template>
  <!-- The live console: what is being said now, large enough to read at arm's length; what comes next; and the questions. -->
  <div class="stage">
    <header>
      <span class="phase" :class="s.phase">{{ s.interruption?.source === 'voice' ? '语音提问' : s.held ? '回答暂停' : PHASE[s.phase] }}</span>
      <span class="grow ellipsis">{{ s.title }} <em v-if="s.section">{{ s.section }}</em></span>
      <span class="num left" v-if="s.total">{{ Math.min(s.index + 1, s.total) }} / {{ s.total }}<template v-if="s.remainingMs"> · 剩 {{ Math.max(1, Math.round(s.remainingMs / 60000)) }} 分钟</template></span>
    </header>
    <div class="ticks" role="group" aria-label="步骤">
      <div v-for="sec in outline" :key="sec.id" class="sec" :style="{ flexGrow: sec.steps.length }">
        <button v-for="t in sec.steps" :key="t.id" :class="{ past: t.i < s.index, now: t.i === s.index }" :title="`${t.i + 1}. ${t.title}`" :aria-label="t.title" @click="attempt(() => api.goto(t.id))" />
      </div>
    </div>

    <div class="body">
      <section class="prompt">
        <div v-if="s.notice" class="notice" :class="s.notice.level">{{ s.notice.text }}</div>
        <template v-if="s.phase === 'finished' || !s.step">
          <div class="end"><h2>{{ s.phase === 'finished' ? '讲完了' : '正在准备' }}</h2><SiteOpening v-if="app.selected && s.phase === 'preparing'" :login="!!app.selected.login" />
            <p v-else>{{ s.phase === 'finished' ? '演示记录已经保存。可以继续提问，或返回演示页。' : '打开页面、登录…' }}</p>
            <div v-if="s.phase === 'finished'" class="row"><button v-if="!app.selected" class="big pri" @click="close(); go('records')">看演示记录</button><button class="big" @click="attempt(() => api.replay())">再讲一遍</button><button class="big" @click="close">{{ app.selected ? '返回演示页' : '关闭' }}</button></div>
            <button v-else class="big" @click="attempt(() => api.stopDemo())">取消</button></div>
        </template>
        <template v-else>
          <h2>{{ s.step.title }}<span v-if="s.step.must" class="must">必讲</span></h2>
          <p v-if="s.step.cue" class="cue">{{ s.step.cue }}</p>
          <p class="say selectable"><template v-for="(l, i) in lines" :key="i"><span :class="{ cur: l === s.subtitle }">{{ l }}</span></template></p>
          <ol v-if="s.step.points.length"><li v-for="(p, i) in s.step.points" :key="i"><button :class="{ on: i === s.pointIndex }" @click="attempt(() => api.showPoint(i))">{{ p }}</button></li></ol>
          <p v-if="s.next" class="next">下一步　{{ s.next.title }}</p>
        </template>
      </section>

      <aside>
        <div v-if="app.meeting && (app.meeting.context || app.meeting.result || app.meeting.issue)" class="qa advice">
          <b>{{ app.meeting.context ? '结合会议上下文' : '会议助理' }}</b>
          <p class="selectable">{{ app.meeting.issue || (app.meeting.busy ? '正在整理答复…' : app.meeting.result?.text || '可以用下方输入框追问。') }}</p>
          <small>不朗读、不在演示网页展示。{{ app.settings.hideWhileSharing ? '请确认共享预览。' : '共享屏幕可能包含此窗口。' }}</small>
          <button class="link" @click="go('meeting')">回到会议助理</button>
        </div>
        <div v-if="s.qa && !app.meeting?.context" class="qa" :class="{ busy: s.qa.busy }"><b>{{ s.qa.question }}</b><p class="selectable">{{ s.qa.answer || '我看一下…' }}</p><small v-if="s.qa.sources.length">依据：{{ s.qa.sources.join('；') }}</small><small v-else-if="s.qa.kind === 'unknown' && !app.settings.hideWhileSharing">资料里没有找到，已记入待跟进</small></div>
        <h4 v-if="s.step?.qa.length">客户可能会问</h4>
        <details v-for="(q, i) in s.step?.qa ?? []" :key="s.step!.id + i"><summary>{{ q.q }}</summary><p class="selectable">{{ q.a }}</p></details>
        <h4>步骤</h4>
        <ul ref="list" class="list"><template v-for="sec in outline" :key="sec.id"><li class="cap">{{ sec.title }}</li><li v-for="t in sec.steps" :key="t.id"><button :class="{ now: t.i === s.index, past: t.i < s.index }" @click="attempt(() => api.goto(t.id))">{{ t.title }}</button></li></template></ul>
      </aside>
    </div>

    <footer>
      <form class="ask" @submit.prevent="ask"><button type="button" class="mic" :class="mic.phase" :title="`按一下说出客户的问题（${app.settings.hotkeys.ask}）`" @click="speak"><i class="pulse" :style="{ transform: `scale(${1 + mic.level * 0.9})` }" /><el-icon :size="19"><component :is="mic.phase === 'recognizing' ? Loading : Microphone" /></el-icon></button>
        <input v-model="q" maxlength="300" :placeholder="mic.phase === 'recording' ? '正在听…说完会自动结束' : app.meeting?.context ? '结合会议提问，回车发送' : '输入客户的提问，回车'" /></form>
      <div class="keys">
        <button title="上一步" :disabled="!live" @click="api.prev()"><el-icon :size="20"><DArrowLeft /></el-icon></button>
        <button class="play" :disabled="!live || (s.phase === 'answering' && s.interruption?.source !== 'answer')" @click="api.toggle()"><el-icon :size="24"><component :is="running ? VideoPause : CaretRight" /></el-icon><span>{{ running ? '暂停' : s.actionPending ? '操作' : '继续' }}</span></button>
        <button title="下一步" :disabled="!live" @click="api.next()"><el-icon :size="20"><DArrowRight /></el-icon></button>
      </div>
      <div class="ends"><button class="quiet" @click="api.showBar(true)">浮窗</button><button :key="stop.id ?? 'demo'" class="halt" :class="{ back: stop.id }" :title="stop.hint" :disabled="!live && !stop.id" @click="halt(stop.id)">{{ stop.label }}</button></div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import SiteOpening from './SiteOpening.vue';
import { CaretRight, DArrowLeft, DArrowRight, Loading, Microphone, VideoPause } from '@element-plus/icons-vue';
import { splitCues } from '@smartpresales/core/speech/text';
import { computed, nextTick, ref, watch } from 'vue';
import type { Result } from '../../shared/api.ts';
import { api, attempt } from '../lib/api.ts';
import { app, go, live } from '../lib/state.ts';
import { listen, mic } from '../lib/sound.ts';
import { stopControl } from '../../shared/stop-control.ts';

const emit = defineEmits<{ close: [] }>();
const PHASE = { idle: '未开始', preparing: '准备中', running: '讲解中', paused: '已暂停', waiting: '等你继续', answering: '回答中', finished: '讲完了', error: '已中断' };
const s = computed(() => app.player), q = ref(''), list = ref<HTMLElement>(), pack = ref<Result<'pack'> | null>(null);
const stop = computed(() => stopControl(s.value));
const halt = (id?: number) => attempt(() => api.stopDemo(id));
const running = computed(() => ['running', 'preparing'].includes(s.value.phase) || (s.value.phase === 'answering' && !s.value.held)), lines = computed(() => splitCues(s.value.step?.say ?? ''));
watch(() => s.value.packId, async (id) => { if (id) pack.value = await api.pack(id).catch(() => null); }, { immediate: true });
const outline = computed(() => { let i = 0; const x = pack.value?.scripts.find((y) => y.id === s.value.scriptId); return (x?.sections ?? []).map((sec) => ({ id: sec.id, title: sec.title, steps: sec.steps.map((t) => ({ id: t.id, title: t.title, i: i++ })) })); });
watch(() => s.value.index, () => void nextTick(() => list.value?.querySelector('.now')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })));
const ask = () => { const t = q.value.trim(); if (!t) return; q.value = ''; void attempt(() => api.ask(t)); };
const speak = async () => { if (mic.phase === 'off') await api.listen(true); else await listen(); };
/** Puts the finished demo away, the floating controls with it. */
const close = () => { emit('close'); void attempt(() => api.stopDemo()); };
</script>

<style scoped>
.stage { height: 100%; display: flex; flex-direction: column; margin: 0 14px 14px; height: calc(100% - 14px); border-radius: 16px; background: var(--sp-stage); color: var(--sp-stage-text); overflow: hidden; }
.stage > header { display: flex; align-items: center; gap: 14px; padding: 16px 24px 12px; } .stage em { font-style: normal; color: var(--sp-stage-text-2); margin-left: 8px; } .left { color: var(--sp-stage-text-2); }
.phase { padding: 2px 12px; border-radius: 99px; background: var(--sp-stage-3); font-size: 13px; } .phase.running { background: #0b8a95; } .phase.paused, .phase.waiting { background: var(--sp-amber); color: #2b1800; } .phase.answering { background: var(--sp-ai); } .phase.error { background: var(--sp-bad); }
.ticks { display: flex; gap: 10px; padding: 0 24px; } .sec { display: flex; gap: 2px; flex-basis: 0; min-width: 0; } .sec button { flex: 1; height: 16px; min-width: 2px; position: relative; } .sec button::after { content: ''; position: absolute; inset: 6px 0; border-radius: 2px; background: var(--sp-stage-3); transition: background 0.2s, inset 0.15s; } .sec button:hover::after { inset: 3px 0; background: #3b7580; } .sec .past::after { background: #2f8d97; } .sec .now::after { background: var(--sp-amber); inset: 4px 0; }
.body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 320px; }
.prompt { padding: 22px 34px 24px 24px; overflow: auto; } h2 { font-size: 30px; line-height: 1.3; font-weight: 650; margin-bottom: 14px; } .must { font-size: 13px; font-weight: 500; vertical-align: middle; margin-left: 12px; padding: 2px 10px; border-radius: 99px; background: var(--sp-amber); color: #2b1800; }
.say { font-size: 22px; line-height: 1.85; color: var(--sp-stage-text-2); max-width: 42em; } .say span { transition: color 0.25s; } .say .cur { color: #fff; }
.cue { border-left: 3px solid var(--sp-amber); padding-left: 14px; margin-bottom: 14px; font-size: 17px; color: #ffd9a8; max-width: 46em; }
.prompt ol { margin-top: 20px; display: grid; gap: 6px; max-width: 60em; } .prompt ol button { width: 100%; text-align: left; padding: 9px 14px; border-radius: 9px; background: var(--sp-stage-2); font-size: 16px; line-height: 1.6; } .prompt ol button:hover { background: var(--sp-stage-3); } .prompt ol .on { box-shadow: inset 3px 0 0 var(--sp-amber); background: var(--sp-stage-3); }
.next { margin-top: 22px; color: var(--sp-stage-text-3); } .notice { padding: 9px 14px; border-radius: 9px; background: var(--sp-stage-3); margin-bottom: 16px; } .notice.warn { background: #5a3d12; } .notice.error { background: #6d2621; }
.end { display: grid; place-content: center; justify-items: center; gap: 10px; height: 100%; color: var(--sp-stage-text-2); } .end h2 { color: #fff; margin: 0; } .end .row { margin-top: 12px; } .big { padding: 10px 22px; border-radius: 10px; background: var(--sp-stage-3); color: #fff; } .big.pri { background: #0b8a95; }
aside { border-left: 1px solid var(--sp-stage-line); padding: 18px 18px 18px 20px; overflow: auto; min-height: 0; } h4 { font-size: 12.5px; font-weight: 500; color: var(--sp-stage-text-3); margin: 16px 0 6px; } h4:first-child { margin-top: 0; }
.qa.advice {background:#073f42;border:1px solid #417e79;margin-bottom:12px;} .qa.advice .link{color:#9aebde;margin-top:8px;font-size:13px;}
.qa { padding: 14px; border-radius: 12px; background: linear-gradient(130deg, #0e5a64, #1c4377 62%, #40378a); } .qa p { margin-top: 6px; line-height: 1.7; } .qa small { display: block; margin-top: 8px; color: rgba(255, 255, 255, 0.72); } .qa.busy { animation: glow 1.6s ease-in-out infinite; } @keyframes glow { 50% { filter: brightness(1.16); } }
details { border-radius: 9px; background: var(--sp-stage-2); padding: 8px 12px; margin-bottom: 6px; } summary { cursor: pointer; } details p { margin-top: 6px; color: var(--sp-stage-text-2); }
.list button { width: 100%; text-align: left; padding: 4px 10px; border-radius: 7px; color: var(--sp-stage-text); font-size: 13.5px; } .list button:hover { background: var(--sp-stage-2); } .list .past { color: var(--sp-stage-text-3); } .list .now { background: var(--sp-stage-3); font-weight: 600; } .cap { padding: 10px 10px 2px; font-size: 12px; color: var(--sp-stage-text-3); }
footer { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 20px; padding: 14px 24px 16px; border-top: 1px solid var(--sp-stage-line); }
.ask { display: flex; gap: 10px; } .ask input { flex: 1; max-width: 420px; min-width: 0; height: 42px; border-radius: 10px; border: 1px solid transparent; background: var(--sp-stage-2); color: #fff; padding: 0 14px; font: inherit; } .ask input:focus { outline: none; border-color: var(--sp-cyan); } .ask input::placeholder { color: var(--sp-stage-text-3); }
.mic { position: relative; width: 42px; height: 42px; flex: none; border-radius: 50%; background: var(--sp-stage-3); display: grid; place-items: center; } .mic .pulse { position: absolute; inset: 0; border-radius: 50%; background: var(--sp-amber); opacity: 0; } .mic .el-icon { position: relative; } .mic.recording { background: var(--sp-amber); color: #2b1800; } .mic.recording .pulse { opacity: 0.35; transition: transform 0.08s; } .mic.recognizing .el-icon { animation: spin 1s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
.keys { display: flex; align-items: center; gap: 10px; } .keys button { height: 48px; min-width: 56px; border-radius: 12px; background: var(--sp-stage-3); display: grid; place-items: center; } .keys button:hover:not(:disabled) { filter: brightness(1.15); } .keys button:disabled { opacity: 0.4; cursor: default; } .keys .play { grid-auto-flow: column; place-content: center; gap: 8px; min-width: 132px; background: #0b8a95; font-size: 16px; font-weight: 600; }
.ends { display: flex; justify-content: flex-end; gap: 6px; } .quiet { height: 38px; padding: 0 14px; border-radius: 9px; color: var(--sp-stage-text-2); } .quiet:hover:not(:disabled) { background: var(--sp-stage-2); color: #fff; } .quiet:disabled { opacity: 0.4; } .halt { height: 48px; min-width: 96px; border-radius: 12px; background: var(--sp-stage-3); color: #fff; font-size: 16px; font-weight: 600; } .halt { background:#8e3234; }
.halt:hover:not(:disabled) { background: #ac3736; } .halt.back { color:#34220b; background:#ffcb78; } .halt.back:hover { background:#ffdb94; } .halt:disabled { opacity: 0.4; } .ends { align-items: center; }
</style>
