<template>
  <!-- Floating controls over the demo window, from the click on "start" until the demo is put away: pause, stop, and a place to ask. -->
  <div ref="root" class="wrap">
    <aside v-if="meeting" class="card mc">
      <div class="mc-top"><i :class="{ paused: meeting.paused }" /><strong>{{ meeting.paused ? '会议暂停' : meeting.mode === 'audio' ? '录音中' : meeting.mode === 'video' ? '录屏中' : '会议中' }}</strong>
        <span class="num">{{ timeCode(duration) }}</span><span class="shield">{{ hidden ? '隐蔽模式' : '提示可能被共享' }}</span>
        <button @click="run('meetingCommand','open')">会议助理</button>
        <button @click="run('meetingCommand','pause')">{{ meeting.paused ? '继续会议' : '暂停会议' }}</button>
        <button :aria-expanded="ending" @click="ending = !ending">结束会议</button>
      </div>
      <div v-if="ending" class="mc-line consent"><span>结束后不再听和记录，内容存在本机。{{ phase === 'idle' || phase === 'finished' ? '' : '讲解会继续。' }}</span><button @click="ending = false; run('meetingCommand','finish')">结束并保存</button><button class="follow" @click="ending = false">继续开会</button></div>
      <div class="mc-line">
        <button class="follow" role="switch" :aria-checked="meeting.assist.on" :aria-pressed="meeting.assist.on" title="客户说完问题后，自动给出可以说的话" @click="toggleAssist">自动辅助{{ meeting.assist.on ? '开' : '关' }}</button>
        <span class="ellipsis heard" :title="meeting.lastCustomer"><i v-if="meeting.assist.on" :class="{ ear: !meeting.paused, think: meeting.assist.phase === 'judging' }" />{{ meeting.assist.on || !meeting.lastCustomer || meeting.behind ? assistText(meeting, duration) : '' }}{{ meeting.lastCustomer ? (meeting.assist.on || meeting.behind ? ' · ' : '') + '客户：' + meeting.lastCustomer : '' }}</span>
        <button v-if="meeting.lastCustomer" class="plain" title="这句是我方说的，改过来，不用回答" @click="run('meetingNotCustomer', meeting.id)">不是客户</button>
        <button :disabled="meeting.busy || !meeting.lastCustomer" title="回答客户最近说的那句话" @click="run('meetingCommand','answer')">{{ meeting.busy ? '正在整理…' : '一键回答' }}</button>
      </div>
      <div v-if="asking" class="mc-line consent"><span>{{ asking }}</span><button @click="turnOn">开启</button><button class="follow" @click="asking = ''">取消</button></div>
      <div class="mc-line">
        <button class="follow" :aria-pressed="meeting.context" @click="run('meetingPrefs', meeting.id, {context:!meeting.context,page:meeting.page})">{{ meeting.context ? '已结合上下文' : '结合上下文' }}</button>
        <form v-if="phase === 'idle'" @submit.prevent="ask">
          <input v-model="q" maxlength="1000" :placeholder="meeting.context ? '结合刚才的对话提问' : '向会议助理提问'" />
          <button class="send" :disabled="!q.trim() || meeting.busy">提问</button>
        </form>
        <span v-else>{{ meeting.context ? '演示提问将使用会议发言，回答只在智能体内显示' : '演示提问不使用会议发言' }}</span>
      </div>
      <AssistCard v-if="meeting.assist.shown" dark :cards="meeting.assist.cards" :shown="meeting.assist.shown" :pinned="meeting.assist.pinned" :fresh="meeting.assist.fresh" :busy="meeting.busy" @act="(a, id) => run('meetingPick', meeting!.id, a, id)" />
      <button v-else-if="meeting.assist.cards.length" class="back" @click="run('meetingPick', meeting.id, 'show', meeting.assist.cards.at(-1)!.id)">看刚才的 {{ meeting.assist.cards.length }} 条建议</button>
      <p v-if="meeting.issue || wrong">{{ meeting.issue || wrong }}</p>
    </aside>
    <div v-if="s?.qa && !(meeting && phase === 'idle')" class="card qa">
      <b>{{ s.qa.question }}</b>
      <p v-if="s.qa.busy && s.qa.live">{{ s.qa.now || '我看一下…' }}</p>
      <p v-else>{{ s.qa.answer || '我看一下…' }}</p>
    </div>
    <div v-else-if="open && s?.step" class="card more"><p v-if="s.step.cue" class="cue">{{ s.step.cue }}</p><p>{{ s.step.say }}</p><ul v-if="s.step.points.length"><li v-for="(p, i) in s.step.points" :key="i"><button :class="{ on: i === s.pointIndex }" @click="run('showPoint', i)">{{ p }}</button></li></ul></div>
    <p v-if="note" class="card note">{{ note }}</p>

    <div v-if="agreeing" class="card mc"><div class="mc-line consent first"><span>已告知参会人并获得同意？在本机把发言转成文字，不存录音。</span><button @click="begin">同意，开始记录</button><button class="follow" @click="agreeing = false">取消</button></div></div>
    <div v-if="phase !== 'idle' || !meeting" class="bar">
      <header title="按住这里拖动">
        <i class="dot" :class="look" /><b class="ellipsis">{{ title }}</b><span class="num ellipsis">{{ sub }}</span>
        <button v-if="staff && !meeting && phase !== 'idle'" :class="{ on: agreeing }" title="从现在起记录会议" @click="agreeing = !agreeing">记录会议</button>
        <button v-if="s?.step && phase !== 'finished'" :class="{ on: open }" @click="open = !open">讲解词</button>
        <button v-if="rate" class="num" title="播放速度，点一下换一档" @click="run('setRate', nextRate(rate))">{{ rate.toFixed(1) }} 倍速</button>
        <button @click="run('showMain', 'demo')">控制台</button>
      </header>
      <div class="row">
        <template v-if="phase === 'preparing' && !s?.step"><button class="key stop" @click="run('stopDemo')"><svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" /></svg>取消</button></template>
        <template v-else-if="!s?.interruption && (phase === 'finished' || phase === 'error' || phase === 'idle')">
          <button class="key" :disabled="again" @click="replay"><svg viewBox="0 0 24 24"><path d="M5 12a7 7 0 1 0 2.2-5.1M5 4.5v3.6h3.6" /></svg>再讲一遍</button>
          <button class="key stop" @click="run('stopDemo')">关闭</button>
        </template>
        <template v-else>
          <button v-if="phase !== 'finished' && (!s?.interruption || s.interruption.source === 'answer' || phase !== 'answering')" class="key play" @click="run('toggle')"><svg viewBox="0 0 24 24"><path v-if="going" d="M9 6v12M15 6v12" /><path v-else d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>{{ going ? '暂停' : s?.actionPending ? '操作' : s?.qa && !s.qa.busy ? '接着讲' : '继续' }}</button>
          <button :key="stop.id ?? 'demo'" class="key stop" :class="{ back: stop.id }" :title="stop.hint" @click="run('stopDemo', stop.id)">
            <svg viewBox="0 0 24 24"><path v-if="stop.id" d="M9 5 3 11l6 6M4 11h10c4 0 6 3 6 7" /><rect v-else x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" /></svg>{{ stop.label }}
          </button>
          <template v-if="phase !== 'answering' && phase !== 'finished'"><button class="mini" title="上一步" @click="run('prev')"><svg viewBox="0 0 24 24"><path d="M17 6l-8 6 8 6M6 6v12" /></svg></button><button class="mini" title="下一步" @click="run('next')"><svg viewBox="0 0 24 24"><path d="M7 6l8 6-8 6M18 6v12" /></svg></button></template>
        </template>
        <form v-if="s?.step && phase !== 'error'" @submit.prevent="ask">
          <button type="button" :class="['mic', mic.phase]" :title="mic.phase === 'recording' ? '说完了' : '按一下，说出客户的问题'" @click="run('listen', mic.phase === 'off')"><i :style="{ transform: `scale(${1 + mic.level * 0.8})` }" /><svg viewBox="0 0 24 24"><path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 0 0-7 0v5A3.5 3.5 0 0 0 12 15Zm6-3.5a6 6 0 0 1-12 0M12 17.5V21" /></svg></button>
          <input v-model="q" maxlength="300" :placeholder="mic.phase === 'recording' ? '正在听，说完会自动结束' : mic.phase === 'recognizing' ? '正在识别…' : meeting?.context ? '结合会议提问' : '打字提问，或点麦克风说'" @focus="typing" />
          <button class="send" :disabled="!q.trim()">提问</button>
        </form>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import type { PlayerState } from '@smartpresales/core/engine/types';
import { assistNotice, assistText, timeCode, type MeetingStatus } from '../shared/meeting.ts';
import AssistCard from './AssistCard.vue';
import { computed, onMounted, onBeforeUnmount, reactive, ref } from 'vue';
import { mayMeet, type AppEvents } from '../shared/events.ts';
import { nextRate } from '../shared/rate.ts';
import { stopControl } from '../shared/stop-control.ts';

const b = window.smartpresales, s = ref<PlayerState>(), root = ref<HTMLElement>(), open = ref(false), rate = ref(0), q = ref(''), wrong = ref(''), again = ref(false), mic = reactive<AppEvents['listening']>({ phase: 'off', level: 0 });
const meeting = ref<MeetingStatus|null>(null), hidden = ref(false), now = ref(Date.now());
const duration = computed(() => meeting.value ? Math.max(0,(meeting.value.pausedAt || now.value) - meeting.value.started - meeting.value.pausedMs) : 0);
const ticker = window.setInterval(() => { if (meeting.value) now.value = Date.now(); }, 750);
onBeforeUnmount(() => clearInterval(ticker));
let timer = 0;
const say = (m: string) => { wrong.value = m; clearTimeout(timer); timer = window.setTimeout(() => { wrong.value = ''; }, 6000); };
const run = async (m: string, ...a: unknown[]) => { const r = await b.call(m, a); if (!r.ok && r.error && !/^已取消/.test(r.error)) say(r.error); return r.ok; };
const asking = ref('');
/** Said once in every meeting before anything is sent anywhere. */
const toggleAssist = async () => {
  const m = meeting.value; if (!m) return;
  if (m.assist.on) { asking.value = ''; await run('meetingAssist', m.id, false); return; }
  const r = await b.call('meetingJudge', []); asking.value = assistNotice(r.ok ? (r.value as { by: string; name: string }).name : '');
};
const turnOn = async () => { asking.value = ''; if (meeting.value) await run('meetingAssist', meeting.value.id, true); };
const ending = ref(false), agreeing = ref(false), staff = ref(false);
/** A meeting that nobody thought of before the talk. The main window holds the microphone; it says there why it could not start. */
const begin = async () => {
  agreeing.value = false;
  if (await run('meetingCommand', 'begin')) window.setTimeout(() => { if (!meeting.value) say('会议没有开起来，请到控制台的“会议助理”里看原因'); }, 6000);
};
const member = mayMeet;
const stop = computed(() => stopControl(s.value));
const phase = computed(() => s.value?.phase ?? 'idle'), going = computed(() => ['running', 'preparing'].includes(phase.value) || (phase.value === 'answering' && !s.value!.held));
const look = computed(() => (phase.value === 'error' ? 'bad' : phase.value === 'answering' && !s.value!.held ? 'talk' : going.value ? 'go' : phase.value === 'finished' || phase.value === 'idle' ? '' : 'wait'));
const title = computed(() => { const x = s.value; return !x ? '演示' : x.phase === 'finished' ? '讲完了' : x.phase === 'error' ? '演示中断了' : x.phase === 'preparing' && !x.step ? `正在准备：${x.title}` : x.phase === 'answering' ? (x.interruption?.source === 'voice' ? (mic.phase === 'recognizing' ? '正在识别' : '正在听提问') : x.held ? '回答暂停了' : '正在回答') : x.step?.title ?? x.title; });
const sub = computed(() => {
  const x = s.value; if (!x || x.phase === 'error') return '';
  if (x.phase === 'finished') return '还想看哪儿，接着问'; if (x.phase === 'preparing' && !x.step) return '打开页面、登录'; if (x.phase === 'answering') return '';
  return `${x.phase === 'paused' ? '已暂停 · ' : x.phase === 'waiting' ? '等你继续 · ' : ''}${Math.min(x.index + 1, x.total)}/${x.total}${x.remainingMs ? ` · 还有约 ${Math.max(1, Math.round(x.remainingMs / 60000))} 分钟` : ''}`;
});
const note = computed(() => wrong.value || (s.value?.notice && (s.value.notice.level !== 'info' || phase.value === 'paused') && phase.value !== 'finished' ? s.value.notice.text : ''));
const ask = async () => { const t = q.value.trim(); if (!t) return; q.value = ''; await run('ask', t); };
/** Somebody is writing a question down: the talk waits. */
const typing = () => { if (phase.value === 'running' && s.value?.mode === 'auto') void run('pauseForQuestion'); };
const replay = async () => { again.value = true; await run('replay'); again.value = false; };
b.onEvent((name, d) => { if (name === 'meeting') { if (!d) { q.value = ''; wrong.value = ''; asking.value = ''; ending.value = false; } else agreeing.value = false; meeting.value = d as MeetingStatus | null; }
else if (name === 'team') { staff.value = member(d as AppEvents['team']); if (!staff.value) { meeting.value = null; s.value = undefined; q.value = ''; } }
else if (name === 'player') s.value = d as PlayerState; else if (name === 'listening') Object.assign(mic, d); else if (name === 'settings') { const cfg = (d as AppEvents['settings']).settings; hidden.value = cfg.hideWhileSharing; rate.value = cfg.player.rate; } });
onMounted(async () => {
  const r = await b.call('boot', []); if (r.ok) { const v = r.value as { player: PlayerState; team: AppEvents['team'] } & AppEvents['settings']; s.value = v.player; rate.value = v.settings.player.rate; open.value = s.value.mode === 'assist'; hidden.value = v.settings.hideWhileSharing; staff.value = member(v.team);
    if (staff.value) { const info = await b.call('meetingStatus', []); if (info.ok) meeting.value = info.value as MeetingStatus|null; }
  }
  new ResizeObserver(() => void b.call('barSize', [root.value!.offsetHeight + 16])).observe(root.value!);
});
</script>
<style>body { background: transparent !important; }</style>
<style scoped>
.mc { padding:10px 13px; }
.mc-top,.mc-line{display:flex;gap:10px;align-items:center;}
.mc-top{font-size:12px;color:#b1cdce;cursor:move;-webkit-app-region:drag;}
.mc-top strong{font-size:13px;color:#fafafa;}
.mc-top button {padding:3px 5px;-webkit-app-region:no-drag;}
.mc-top button:hover{color:white;}
.mc-top i{height:7px;width:7px;border-radius:50%;background:#ff9062;}
.mc-top i.paused{background:#ebc968;}
.mc-top .shield{color:#ffcd87;margin-right:auto;}
.mc-line{margin-top:8px;}
.mc-line span{flex:1;font-size:13px;}
.mc-line > button{background:#ffcb80;color:#263533;font-size:13px;border-radius:6px;padding:6px 13px;font-weight:650;}
.mc-line .plain {background:none;color:#a9c4c5;font-weight:400;font-size:12.5px;padding:6px 0;white-space:nowrap;} .mc-line .plain:hover{color:#fff;}
.mc-line .follow {background:#ffffff0d;color:#c0d2d1;border:1px solid #ffffff33;font-weight:500;}
.mc-line .follow[aria-pressed=true] {background:#0e595a;color:#d4ffef;border-color:#2f9990;}
.mc-line .follow + span {color:#b0c9c9;font-size:12px;text-align:right;}
.mc-line form{margin:0;height:34px;padding-left:10px;}
.mc-line .follow + .heard{color:#c5d8d8;display:block;text-align:left;font-size:13px;} .heard i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:7px;background:#5f7f80;} .heard i.ear{background:#2fc6d0;animation:air 1.8s ease-in-out infinite;} .heard i.think{background:#ffcb80;}
.consent.first{margin-top:0;border-top:0;padding-top:0;}
.consent{align-items:flex-start;padding-top:8px;border-top:1px solid #ffffff26;} .consent span{line-height:1.6;color:#ffe3b8;}
.mc .back{margin-top:8px;font-size:12.5px;color:#b0c9c9;} .mc .back:hover{color:#fff;}
.mc > p{border-top:1px solid #ffffff26;max-height:148px;overflow:auto;margin-top:9px;padding-top:8px;line-height:1.6;font-size:15px;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;}
.wrap { max-height:624px; overflow:hidden auto; grid-template-columns:minmax(0,1fr); position: absolute; left: 8px; right: 8px; bottom: 8px; color: var(--sp-stage-text); display: grid; gap: 6px; }
.bar, .card { border-radius: 14px; background: rgba(12, 42, 48, 0.97); box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35); border: 1px solid rgba(255, 255, 255, 0.12); }
header { display: flex; align-items: center; gap: 8px; padding: 8px 8px 0 14px; -webkit-app-region: drag; cursor: move; } header b { font-size: 14px; flex: 0 1 auto; min-width: 0; } header span { flex: 1; min-width: 60px; font-size: 12.5px; color: var(--sp-stage-text-2); }
header button { -webkit-app-region: no-drag; flex: none; height: 26px; padding: 0 9px; border-radius: 7px; font-size: 12.5px; color: var(--sp-stage-text-2); } header button:hover, header .on { background: var(--sp-stage-3); color: #fff; }
.dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--sp-stage-text-3); } .dot.go { background: #2fc6d0; animation: air 1.6s ease-in-out infinite; } .dot.talk { background: #a48bff; animation: air 1.1s ease-in-out infinite; } .dot.wait { background: var(--sp-amber); } .dot.bad { background: var(--sp-bad); } @keyframes air { 50% { opacity: 0.35; } }
.row { display: flex; align-items: center; gap: 6px; padding: 8px 10px 10px; }
svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; position: relative; }
.key { display: flex; align-items: center; justify-content: center; gap: 6px; height: 38px; padding: 0 14px 0 11px; border-radius: 10px; background: var(--sp-stage-3); font-size: 14.5px; font-weight: 600; white-space: nowrap; } .key:hover { filter: brightness(1.18); } .key:disabled { opacity: 0.5; }
.play { background: #0b8a95; min-width: 84px; } .stop { background: #8e3234; color: #fff; } .stop:hover { background: #ac3736; filter: none; }
.stop.back { color: #34220b; background: #ffcb78; } .stop.back:hover { background: #ffdb94; } .mini { width: 32px; height: 38px; border-radius: 9px; display: grid; place-items: center; } .mini:hover { background: var(--sp-stage-3); }
form { flex: 1; min-width: 0; display: flex; align-items: center; gap: 4px; height: 38px; margin-left: 4px; padding: 0 4px; border-radius: 10px; background: #0a2127; border: 1px solid rgba(255, 255, 255, 0.14); } form:focus-within { border-color: var(--sp-cyan); }
input { flex: 1; min-width: 0; height: 100%; border: 0; background: none; color: #fff; font: inherit; font-size: 14px; outline: none; } input::placeholder { color: var(--sp-stage-text-3); }
.send { height: 28px; padding: 0 11px; border-radius: 7px; background: #0b8a95; font-size: 13.5px; } .send:disabled { background: none; color: var(--sp-stage-text-3); }
.mic { position: relative; flex: none; width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; } .mic:hover { background: var(--sp-stage-3); } .mic i { position: absolute; inset: 0; border-radius: 50%; background: var(--sp-amber); opacity: 0; } .mic.recording { background: var(--sp-amber); color: #2b1800; } .mic.recording i { opacity: 0.35; } .mic.recognizing { animation: air 1s ease-in-out infinite; }
.card { max-height: 420px; overflow: auto; padding: 12px 16px; font-size: 15px; line-height: 1.7; } .qa { background: linear-gradient(130deg, #0e5a64, #1c4377 62%, #40378a); } .qa b { font-size: 13.5px; font-weight: 500; color: rgba(255, 255, 255, 0.78); } .qa p { font-size: 16px; } .cue { color: #ffd9a8; margin-bottom: 8px; } .note { padding: 7px 14px; font-size: 13.5px; background: #5a3d12; }
ul { margin-top: 10px; display: grid; gap: 4px; } li button { width: 100%; padding: 5px 10px; border-radius: 9px; text-align: left; font-size: 14px; background: var(--sp-stage-2); } li .on { box-shadow: inset 3px 0 0 var(--sp-amber); }
</style>
