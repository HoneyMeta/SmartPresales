<template>
  <div class="page meeting">
    <div class="page-head">
      <div class="grow"><h1>会议助理</h1><p>{{ app.selected?.name || (app.team.user ? '未关联客户，演示前请先选择客户' : '答案从所选产品的资料里找') }}　·　记录保存在本机{{ app.team.user ? '，按账号和客户分开' : '' }}</p></div>
      <PackPicker v-if="!session && !app.selected && !app.team.user" />
      <el-button v-if="!session" :icon="Clock" @click="openLibrary">会议记录<span v-if="history.length">（{{ history.length }}）</span></el-button>
      <template v-else>
        <b class="timer num" :class="{ paused: session.paused }"><i />{{ session.paused ? '已暂停' : session.mode === 'text' ? '会议中' : session.mode === 'audio' ? '录音中' : '录屏中' }}　{{ timeCode(elapsed) }}</b>
        <el-button :disabled="pending" @click="pause">{{ session.paused ? '继续' : '暂停' }}</el-button>
        <el-button type="danger" plain :loading="finishing" :disabled="pending" @click="finish()">结束并保存</el-button>
      </template>
    </div>
    <div class="page-body split">
      <section v-if="!session" class="panel setup">
        <div class="photo"><b>准备会议</b><p>可边演示边做记录，也可以只用文字提问。</p></div>
        <div class="pad">
          <label class="topic">会议主题<el-input v-model="options.title" maxlength="90" placeholder="填写本次讨论的主题（选填）" /></label>
          <h3>保存内容</h3>
          <div class="formats">
            <button v-for="m in modes" :key="m.id" :class="{ picked: options.mode === m.id }" :disabled="m.id === 'video' && !canVideo" :title="m.id === 'video' && !canVideo ? '专属站点不允许录屏' : m.note" @click="selectMode(m.id)"><el-icon><component :is="m.icon" /></el-icon>{{ m.name }}</button>
          </div>
          <p v-if="!canVideo" class="small muted">此专属站点不支持画面录制。</p>
          <div v-if="options.mode === 'video'" class="row source">
            <el-select v-model="options.sourceId" :empty-values="['', null, undefined]" placeholder="选择窗口或屏幕" class="grow" filterable><el-option v-for="s in sources" :key="s.id" :value="s.id" :label="s.name" /></el-select>
            <el-button :icon="Refresh" aria-label="刷新录制来源" @click="listSources" />
          </div>
          <div class="row trans"><b class="grow">实时转写</b><button v-if="!installed" class="link" @click="showModels()">下载本地语音识别模型</button><span v-else class="muted small">本地识别</span><el-switch v-model="options.transcribe" aria-label="实时转写" :disabled="!installed" /></div>
          <template v-if="options.transcribe || options.mode !== 'text'">
            <div v-for="item in channels" :key="item.id" class="row channel">
              <el-checkbox v-model="options[item.id]" class="grow">{{ item.name }}</el-checkbox>
              <span v-if="options.transcribe" class="muted small">标记为</span>
              <el-select v-if="options.transcribe" v-model="options[item.role]" :aria-label="item.name+'的说话人'" :disabled="!options[item.id]" style="width:134px"><el-option v-for="(label,role) in roles" :key="role" :value="role" :label="label" /></el-select>
            </div>
            <p class="small muted">{{ options.system ? '电脑声音包含其他应用。建议戴耳机并关闭通知。' : '仅使用勾选的音源。' }}{{ options.transcribe ? '同一音源内的不同说话人可逐句调整。' : '' }}</p>
          </template>
          <p v-else class="muted small">手动记录，不采集声音或画面。可为每条发言标明角色。</p>
          <div v-if="options.transcribe" class="row trans"><span class="grow"><b>AI 自动辅助</b><small>{{ assist ? assistNotice(judge.name) : '客户说完问题后，自动给出可以说的话。会中随时能开关。' }}</small></span><el-switch v-model="assist" aria-label="开会时打开 AI 自动辅助" /></div>
          <el-checkbox v-model="options.consent" class="consent">已告知参会人并获得同意</el-checkbox>
          <el-button class="start" type="primary" size="large" :disabled="!allowed" :loading="pending" @click="start">{{ options.mode === 'text' ? '开始会议' : '开始会议并录制' }}</el-button>
          <p v-if="problem" role="alert" class="problem">{{ problem }}</p>
        </div>
      </section>
      <section v-else class="panel transcript">
        <header><b class="grow ellipsis">{{ current?.title || '会议转写' }}</b><span class="small muted">{{ backlog ? '正在识别 ' + backlog + ' 段' : turns.length + ' 条发言' }}</span></header>
        <div v-if="session.transcribe || session.mode !== 'text'" class="levels">
          <template v-for="item in channels" :key="item.id"><div v-if="options[item.id]">{{ item.name }}{{ session.transcribe ? ' · ' + roles[options[item.role]] : '' }} <span><i :style="{ transform: 'scaleX(' + (session.paused ? 0 : volume[item.id]) + ')' }" /></span></div></template>
          <small v-if="session.transcribe">可逐句纠正</small>
        </div>
        <p v-if="problem" role="alert" class="problem">{{ problem }}</p>
        <div ref="stream" class="turns selectable">
          <p v-if="!turns.length" class="placeholder">{{ session.transcribe ? '等待发言。停顿片刻后，这里会显示转写内容。' : '可在下方补充发言，或开启新会议并启用本地转写。' }}</p>
          <article v-for="t in turns" :key="t.id">
            <div class="row"><span class="person" :class="t.role">{{ roleName(t) }}</span><time class="num">{{ timeCode(t.at) }}</time><button class="link" @click="edit(t)">纠正</button><button class="link" :disabled="working" @click="ask('turn', t.id)">答这一句</button></div>
            <p>{{ t.text }}</p>
          </article>
        </div>
        <form class="entry row" @submit.prevent="append">
          <el-select v-model="manual.role" aria-label="补录角色" style="width:112px"><el-option v-for="(label,role) in roles" :key="role" :value="role" :label="label" /></el-select>
          <el-input v-model="manual.text" class="grow" maxlength="1500" placeholder="补录发言，回车保存" /><el-button native-type="submit" :disabled="!manual.text.trim()">补录</el-button>
        </form>
      </section>
      <section class="panel assistant" :class="{during: !!session}">
        <header><el-icon><ChatLineRound /></el-icon><b class="grow">回答建议</b><span class="small muted">{{ activeAnswer || service }}</span></header>
        <div class="pad">
          <label class="row pref"><span class="grow"><b>结合会议上下文</b><small>{{ prefs.context ? '会议与演示提问均可参考最近 16 条发言。' : '普通提问不附带转写。一键回答只取客户原话。' }}</small></span><el-switch :model-value="prefs.context" aria-label="结合会议上下文" @update:model-value="changePref('context',!!$event)" /></label>
          <label class="row pref"><span class="grow"><b>参考当前页面</b><small>{{ !app.browser.connected ? '打开演示站点后可使用。' : app.selected?.browseOnly ? '只匹配获准讲解的页面名称。' : '提问时读取演示窗口可见的标题、控件与状态。' }}</small></span><el-switch :model-value="prefs.page" aria-label="参考当前页面" @update:model-value="changePref('page',!!$event)" /></label>
          <label class="row pref"><span class="grow"><b>隐蔽模式</b><small>保护智能体窗口，关闭网页答复和朗读。部分共享方式仍可见，请只共享演示窗口并检查预览。</small></span><el-switch :model-value="app.settings.hideWhileSharing" aria-label="隐蔽模式" @update:model-value="setPrivacy(!!$event)" /></label>
          <div v-if="session" class="row pref assist" :class="{ on: session.assist.on }">
            <span class="grow"><b>AI 自动辅助</b><small>{{ session.assist.on ? assistText(session, elapsed) : assistNotice(judge.name) }}</small></span>
            <el-switch :model-value="session.assist.on" aria-label="AI 自动辅助" :loading="switching" @update:model-value="(v: any) => toggleAssist(!!v)" />
          </div>
          <div v-if="session" class="last">
            <span>最近的客户发言{{ prefs.context ? ' · 已结合上下文' : '' }}</span><p class="selectable">{{ session.lastCustomer || '等待客户提问，也可以在左侧手动补录。' }}</p>
            <el-button :icon="MagicStick" type="primary" :disabled="pending || working || finishing" @click="ask('quick')">一键回答</el-button>
          </div>
          <form class="ask" @submit.prevent="ask('question')">
            <el-input v-model="question" type="textarea" maxlength="1000" :rows="2" :placeholder="app.selected?.pack === 'smartmom-food' ? '例如，怎么从这批成品查到原料？' : '例如，当前页面的这个功能怎么用？'" @keydown.ctrl.enter.prevent="ask('question')" />
            <div class="row"><small class="grow">按 Ctrl + Enter 提问</small><el-button :loading="working" :disabled="!question.trim() || pending" :icon="Position" @click="ask('question')">提问</el-button></div>
          </form>
          <p v-if="issue" class="problem" role="alert">{{ issue }}</p>
          <AssistCard v-if="session?.assist.shown" :cards="session.assist.cards" :shown="session.assist.shown" :pinned="session.assist.pinned" :fresh="session.assist.fresh" :busy="session.busy" @act="pick" />
          <button v-else-if="session?.assist.cards.length" class="link again" @click="pick('show', session.assist.cards.at(-1)!.id)">看刚才的 {{ session.assist.cards.length }} 条建议</button>
          <div v-if="!session && working" class="waiting"><i />正在整理答复…</div>
          <div v-else-if="!session && advice" class="advice selectable" aria-live="polite">
            <span>{{ advice.kind === 'summary' ? '会议小结' : advice.from || advice.question }}</span><p>{{ advice.text }}</p>
            <small>{{ advice.engine === 'local' ? '本地资料' : advice.engine === 'team' ? '团队问答' : '所选模型' }} · {{ advice.used ? advice.used + ' 条发言' : '未附加对话' }} · {{ advice.page || '未使用页面' }}</small>
            <small v-if="advice.sources.length">参考　{{ advice.sources.join(' / ') }}</small>
          </div>
          <p v-else class="muted small tip">语音在本机转写。提问时，所选模型会收到问题和开启的参考内容。建议仅在本机显示，不会自动发给客户。</p>
        </div>
      </section>
    </div>
    <el-dialog v-model="editing" width="480px" title="纠正发言" append-to-body destroy-on-close>
      <div class="row editor"><el-select v-model="edited.role" aria-label="修正角色"><el-option v-for="(label,role) in roles" :key="role" :value="role" :label="label" /></el-select><el-input v-model="edited.speaker" placeholder="称呼（选填）" maxlength="24" /></div>
      <el-input v-model="edited.text" type="textarea" :rows="4" maxlength="1500" />
      <template #footer><el-button text type="danger" @click="correct(true)">删除此句</el-button><el-button @click="editing = false">取消</el-button><el-button type="primary" :disabled="!edited.text.trim()" @click="correct(false)">保存</el-button></template>
    </el-dialog>
    <el-drawer v-model="library" :title="archived ? archived.title : '本机会议记录'" size="min(730px, 85%)" destroy-on-close @closed="archived=null">
      <div v-if="!archived" class="library">
        <p v-if="!history.length" class="muted">当前客户空间还没有会议记录。</p>
        <button v-for="m in history" :key="m.id" class="row" @click="read(m.id)"><div class="grow"><b>{{ m.title }}</b><p>{{ when(m.started) }} · {{ timeCode(m.duration) }} · {{ m.lines }} 条发言{{ !m.ended ? ' · 上次中断' : '' }}</p></div><span v-if="m.mediaBytes">{{ bytes(m.mediaBytes) }}</span><el-icon><ArrowRight /></el-icon></button>
      </div>
      <template v-else>
        <div class="row wrap files"><button class="link" @click="archived=null">全部记录</button><span class="grow" />
          <el-button v-if="archived.turns.length" :loading="working" @click="summarize">生成小结</el-button>
          <el-button v-if="app.team.user && archived.turns.length" type="primary" title="把纪要和客户问的问题存到客户名下，有权限的同事都能看" @click="keep">存到客户档案</el-button>
          <el-button title="只有会议转写，可以发给客户" @click="exportFile('notes')">导出客户版</el-button><el-button v-if="archived.advice.length" title="带 AI 建议和参考资料，只给自己人看" @click="exportFile('internal')">导出内部版</el-button><el-button v-if="archived.mediaBytes" @click="exportFile('media')">导出录制</el-button><el-button text type="danger" @click="remove">删除</el-button>
        </div>
        <p class="muted small detail">{{ when(archived.started) }} · {{ timeCode(archived.duration) }}　客户版只有参会人的原话；内部版带 AI 建议和跟进事项，不要发给客户。<template v-if="kept[archived.id]">　已存到“{{ kept[archived.id] }}”的档案。</template></p>
        <div v-if="later.length" class="advice later"><span>会后要跟进 {{ later.length }} 件<small>按会上给过的建议整理，只在内部版里</small></span><ul class="selectable"><li v-for="x in later" :key="x.question"><time class="num">{{ timeCode(x.at) }}</time>{{ x.question }}<em>{{ x.why }}</em></li></ul></div>
        <video v-if="archived.mode === 'video' && archived.mediaBytes" :src="'spmeeting://local/' + archived.id" controls preload="metadata" disablepictureinpicture />
        <audio v-else-if="archived.mediaBytes" :src="'spmeeting://local/' + archived.id" controls preload="metadata" />
        <div v-for="a in [...archived.advice].reverse()" :key="a.at + a.question" class="advice selectable"><span>{{ a.kind === 'summary' ? '会议小结' : a.question }}<small>AI 建议，未经参会人确认{{ a.auto ? ' · 自动给出' : '' }}</small></span><p>{{ a.text }}</p></div>
        <div class="turns selectable"><article v-for="t in archived.turns" :key="t.id"><div class="row"><b class="person" :class="t.role">{{ roleName(t) }}</b><time>{{ timeCode(t.at) }}</time><button class="link" @click="edit(t)">纠正</button></div><p>{{ t.text }}</p></article></div>
      </template>
    </el-drawer>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, toRefs, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import { ArrowRight, ChatLineRound, Clock, Document, Headset, MagicStick, Position, Refresh, VideoCamera } from '@element-plus/icons-vue';
import { assistNotice, assistText, BEHIND, durationOf, followUps, roles, roleName, timeCode, type Advice, type CardAction, type CaptureMode, type MeetingBrief, type MeetingRecord, type PromptOptions, type Role, type Utterance } from '../../shared/meeting.ts';
import { api, attempt, bytes, on, when } from '../lib/api.ts';
import { MeetingCapture } from '../lib/meeting-capture.ts';
import { controls, looked, resetRoom, room, wasSeen } from '../lib/meeting-room.ts';
import { app, activeAnswer, currentPack, go, nav, setPrivacy, showModels, staff } from '../lib/state.ts';
import { resources } from '../lib/resources.ts';
import { keeping, kept } from '../lib/crm.ts';
import { meetingDraft } from '../../shared/crm.ts';
import AssistCard from '../AssistCard.vue';
import PackPicker from '../parts/PackPicker.vue';

const modes = [
  { id:'text', name:'仅文字', note:'不保留音频和画面', icon:Document },
  { id:'audio', name:'会议录音', note:'保留所选音源的录音和文字', icon:Headset },
  { id:'video', name:'录屏与声音', note:'录制指定窗口或屏幕', icon:VideoCamera },
] as const;
const channels = [{ id:'mic', role:'micRole', name:'麦克风' }, { id:'system', role:'systemRole', name:'电脑声音' }] as const;
// The demo page starts meetings too. This page is made anew for every customer, and what was set for the last one goes.
resetRoom();
const { installed, service, pending, problem, assist, judge } = toRefs(room), options = room.options;
const prefs = reactive<PromptOptions>({ page:true, context:false });
const session = computed(() => app.meeting), current = ref<MeetingRecord | null>(null);
const turns = computed(() => current.value?.turns ?? []);
const canVideo = ref(false);
const library = ref(false), archived = ref<MeetingRecord | null>(null), history = ref<MeetingBrief[]>([]);
const sources = ref<{id:string; name:string}[]>([]), finishing = ref(false), working = ref(false), issue = ref('');
const now = ref(Date.now()), backlog = ref(0), stream = ref<HTMLElement>(), volume = reactive({ mic:0,system:0 });
const elapsed = computed(() => session.value ? Math.max(0,(session.value.pausedAt || now.value) - session.value.started - session.value.pausedMs) : 0);
const question = ref(''), advice = ref<Advice | null>(null), manual = reactive({ role:'customer' as Role, speaker:'', text:'' });
const editing = ref(false), edited = reactive({ id:'', role:'customer' as Role, speaker:'', text:'' });
const allowed = computed(() => options.consent && (!options.transcribe || installed.value) &&
  (options.mode !== 'video' || canVideo.value && !!options.sourceId) &&
  (options.mic || options.system || (!options.transcribe && options.mode !== 'audio')));
// off for every new meeting until somebody switches it on
const switching = ref(false);
const findJudge = async () => { const j = await api.meetingJudge().catch(() => null); if (disposed) return; if (j) Object.assign(room.judge, j); room.asked = true; };
async function toggleAssist(on: boolean) {
  const s = session.value; if (!s || switching.value) return;
  switching.value = true; await attempt(() => api.meetingAssist(s.id, on)); switching.value = false;
}
const pick = (action: CardAction, card: string) => { const s = session.value; if (s) void attempt(() => api.meetingPick(s.id, action, card)); };
let capture: MeetingCapture | undefined, interval = 0, disposed = false, quitting = false;
const message = (e: unknown) => (e as Error).message || '操作未完成，请重试';
async function refresh() {
  if (!staff.value || disposed) return;
  try {
    const v = await api.meetingInfo(); if (disposed) return;
    if (v.installed !== installed.value && !session.value) options.transcribe = v.installed;
    void findJudge();
    installed.value = v.installed; room.known = true; service.value = v.ai; canVideo.value = v.canVideo;
    history.value = v.history.filter(m => v.status?.id !== m.id);
    if (v.status && !session.value) app.meeting = v.status;
    if (v.status) { prefs.context = v.status.context; prefs.page = v.status.page; }
    // cut off by a crash or a power failure in the last few days: said once, so that nobody thinks it is lost
    const cut = v.history.find((m) => !m.ended && m.id !== v.status?.id && m.lines > 0 && Date.now() - m.started < 3 * 86_400_000 && !wasSeen(m.id));
    if (cut && !room.last) room.last = { id: cut.id, duration: cut.duration, lines: cut.lines, cut: true };
  } catch (e) { if (!disposed) problem.value = message(e); }
}
async function listSources() {
  problem.value = '';
  const list = await attempt(() => api.meetingSources());
  if (disposed || nav.page !== 'meeting' || options.mode !== 'video') return;
  sources.value = list ?? [];
  if (list && !list.length) problem.value = '没有检测到可录制的窗口。请在已登录的 Windows 桌面打开演示窗口后点刷新，或改用会议录音。';
  if (!sources.value.some(s => s.id === options.sourceId)) options.sourceId = '';
}
async function selectMode(mode: CaptureMode) {
  options.mode = mode; problem.value = '';
  if (mode === 'video') await listSources(); else { sources.value = []; options.sourceId = ''; }
}
function scroll() { void nextTick(() => { if (stream.value) stream.value.scrollTop = stream.value.scrollHeight; }); }
function insert(t: Utterance) {
  if (disposed || !current.value || current.value.turns.some(x => x.id === t.id)) return;
  current.value.turns.push(t); current.value.turns.sort((a,b) => a.at - b.at); scroll();
}
async function start(): Promise<boolean> {
  if (pending.value || session.value) return !!session.value;
  if (!allowed.value) { problem.value = '会议设置还不完整，请到会议助理里检查音源和录制窗口'; options.consent = false; return false; }
  pending.value = true; problem.value = issue.value = ''; advice.value = null;
  const config = { ...options, pack: app.selected || app.team.user ? undefined : currentPack.value?.id };
  if (config.mode === 'text' && !config.transcribe) config.mic = config.system = false;
  let id = '';
  try {
    const s = await api.meetingStart(config,prefs);
    id = s.id;
    if (disposed) throw new Error('已切换账号');
    app.meeting = s; now.value = Date.now(); current.value = await api.meetingRead(id);
    if (disposed || app.meeting?.id !== id) throw new Error('会议已结束');
    capture = new MeetingCapture(id, config, {
      elapsed: () => session.value ? durationOf(session.value) : 0,
      level: (k,v) => { volume[k] = v; },
      backlog: n => { backlog.value = n; const late = n >= BEHIND ? n : 0; if (session.value && session.value.behind !== late) void api.meetingBehind(id, late).catch(() => {}); }, heard: insert, listening: () => !!session.value?.assist.on,
      error: (m,fatal) => { problem.value = m; if (fatal && !finishing.value) void finish(); },
    });
    await capture.start(app.settings.microphone);
    if (assist.value && config.transcribe) await toggleAssist(true);
    if (!disposed) assist.value = false;
    return true;
  } catch (e) {
    capture?.dispose(); capture = undefined;
    if (id) await api.meetingFinish(id,true).catch(() => {});
    current.value = null; if (!disposed) problem.value = message(e);
    return false;
  } finally { if (!disposed) { pending.value = false; options.consent = false; } if (quitting && session.value) void finish(); }
}
async function pause() {
  const s = session.value; if (!s || pending.value || finishing.value) return;
  await attempt(() => capture ? capture.pause(!s.paused) : api.meetingPause(s.id,!s.paused));
}
async function finish() {
  const s = session.value; if (!s || finishing.value || pending.value) return;
  finishing.value = true;
  try {
    await capture?.stop();
    const saved = await api.meetingFinish(s.id);
    capture = undefined; current.value = null; advice.value = null; question.value = ''; manual.text = ''; options.title = ''; editing.value = false;
    volume.mic = volume.system = 0;
    if (!disposed && !quitting) {
      await refresh();
      if (nav.page === 'meeting' && !nav.sharing) { archived.value = saved; library.value = true; looked(saved.id); }
      else room.last = { id: saved.id, duration: saved.duration, lines: saved.turns.length, cut: false };
    }
  } catch (e) { problem.value = message(e); }
  finally { finishing.value = false; }
}
async function changePref(k: keyof PromptOptions, v:boolean) {
  const next = { ...prefs, [k]:v };
  try {
    if (session.value) await api.meetingPrefs(session.value.id,next);
    prefs[k] = v; advice.value = null;
  } catch (e) { issue.value = message(e); }
}
async function append() {
  const s = session.value; if (!s || !manual.text.trim()) return;
  const t = await attempt(() => api.meetingAdd(s.id,manual));
  if (t) { insert(t); manual.text = ''; }
}
function edit(t: Utterance) { Object.assign(edited,t); editing.value = true; }
async function correct(drop: boolean) {
  const id = archived.value?.id || current.value?.id;
  if (!id) return;
  if (drop && !await ElMessageBox.confirm('要移除这条发言吗？已保存的录制文件不会被剪辑。','删除发言').then(() => true,() => false)) return;
  const r = await attempt(() => api.meetingCorrect(id,edited.id,drop ? null : edited));
  if (!r) return;
  if (archived.value) archived.value = r; else current.value = r;
  editing.value = false; advice.value = null;
}
async function ask(kind:'quick'|'turn'|'question', turn?: string) {
  if (working.value || pending.value || finishing.value || kind === 'question' && !question.value.trim()) return;
  working.value = true; issue.value = ''; advice.value = null;
  const id = session.value?.id || '';
  try {
    if (app.player.phase === 'running' && app.player.mode === 'auto') await api.pause();
    if (kind === 'quick' || prefs.context) await capture?.drain();
    if (disposed || id !== (session.value?.id || '')) return;
    const result = await api.meetingAsk(id,{ ...prefs, question: kind === 'question' ? question.value : undefined, turn, quick: kind === 'quick' });
    if (!disposed && id === (session.value?.id || '')) {
      advice.value = result;
      if (kind === 'question') question.value = '';
    }
  } catch (e) { issue.value = message(e); }
  finally { working.value = false; }
}
async function openLibrary() { await refresh(); archived.value = null; library.value = true; }
async function read(id:string) { archived.value = await attempt(() => api.meetingRead(id)) ?? null; if (archived.value) looked(id); }
watch(() => room.open, async (id) => { if (!id) return; room.open = ''; await read(id); library.value = !!archived.value; });
function keep() { keeping.draft = meetingDraft(archived.value!, app.selected?.pack ?? ''); }
const later = computed(() => archived.value ? followUps(archived.value) : []);
async function summarize() {
  const id = archived.value?.id;
  if (!id || !await ElMessageBox.confirm('本次会将脱敏后的转写文本交给问答模型整理。音频与画面保留在本机。','生成会议小结',{confirmButtonText:'生成小结',cancelButtonText:'取消'}).then(() => true,() => false)) return;
  working.value = true;
  try {
    const a = await attempt(() => api.meetingAsk(id,{ context:true, page:false, summary:true }));
    if (a && archived.value?.id === id) await read(id);
  } finally { working.value = false; }
}
async function exportFile(kind:'notes'|'internal'|'media') { const id = archived.value?.id; if (id) await attempt(() => api.meetingExport(id,kind), v => v ? '已导出' : ''); }
async function remove() {
  const id = archived.value?.id;
  if (!id || !await ElMessageBox.confirm('转写、内部回答和录制文件会一同删除，无法恢复。','删除本机会议记录',{type:'warning',confirmButtonText:'删除',cancelButtonText:'取消'}).then(() => true,() => false)) return;
  await attempt(async () => { await api.meetingDelete(id); archived.value = null; await refresh(); });
}
const un = on('meetingCommand', c => {
  if (c === 'answer') void ask('quick');
  if (c === 'open') go('meeting');
  if (c === 'pause') void pause();
  if (c === 'begin' && !session.value) { options.consent = true; void start(); }
  if (c === 'quit') quitting = true;
  if (c === 'quit' || c === 'finish') void finish();
});
watch(() => app.meeting, s => {
  if (!s) return;
  prefs.context = s.context; prefs.page = s.page;
  advice.value = s.result; issue.value = s.issue;
});
watch(() => app.meeting?.id, id => {
  if (!id && capture) { capture.dispose(); capture = undefined; }
  clearInterval(interval);
  if (id) interval = window.setInterval(() => { now.value = Date.now(); },500);
});
watch(() => [nav.page,resources.open] as const, ([p,b]) => {
  if (['meeting', 'demo', 'customers'].includes(p) && !b) void refresh();
  if (p !== 'meeting') { library.value = false; editing.value = false; sources.value = []; options.sourceId = ''; }
});
controls.start = start;
onMounted(() => void refresh());
onBeforeUnmount(() => { disposed = true; if (controls.start === start) controls.start = async () => false; clearInterval(interval); un(); capture?.dispose(); });
</script>
<style scoped>
.meeting .page-head {align-items:center;}
.split {display:grid;grid-template-columns:minmax(0,1.18fr) minmax(333px,1fr);gap:18px;align-items:start;}
.pad {padding:18px 22px 22px;}
.setup {overflow:hidden;}
.photo {background:linear-gradient(90deg,#09252be6,transparent),url('../design/images/meeting.webp') center 54%/cover;color:#fff;padding:27px 22px;min-height:119px;display:flex;flex-direction:column;justify-content:center;}
.photo b{font-size:22px;letter-spacing:.03em;}
.photo p{font-size:13px;color:#e0f0eb;margin-top:4px;max-width:60%;}
.topic {display:grid;gap:6px;font-size:13px;font-weight:550;}
.setup h3{font-size:13px;font-weight:550;margin:15px 0 7px;}
.formats {display:flex;gap:8px;}
.formats button {flex:1;height:44px;display:flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;border-radius:8px;border:1px solid var(--sp-border);font-size:13px;}
.formats button:hover:not(:disabled){border-color:var(--sp-primary);}
.formats .picked {color:var(--sp-primary);background:var(--sp-primary-soft);border-color:var(--sp-primary);font-weight:600;}
.formats button:disabled {opacity:.45;}
.source {margin-top:10px;}
.trans {padding:14px 0 7px;font-size:13px;}
.channel {margin:0 0 6px;}
.channel :deep(.el-checkbox){margin-right:0;}
.consent{display:flex;padding:17px 0 15px;height:auto;border-top:1px solid var(--sp-hairline);margin-top:14px;}
.start {width:100%;}
.assistant>header {padding:16px 22px;}
.assistant>header .el-icon {color:var(--sp-primary);font-size:19px;}
.assistant>header span {font-weight:400;font-size:12px;max-width:56%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.assistant .pad {padding-top:3px;}
.during .pad {display:flex;flex-direction:column;}
.during .last {order:-4;display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:12px;align-items:center;}
.during .last span,.during .last p {grid-column:1;}
.during .last p {margin-bottom:0;}
.during .last .el-button {grid-column:2;grid-row:1/3;min-width:100px;}
.during .advice,.during .waiting,.during .problem,.during .ac,.during .again {order:-3;}
.during .assist {order:-5;} .assist.on b {color:var(--sp-primary);} .again {margin-top:12px;font-size:13px;text-align:left;}
.trans small {font-weight:400;}
.during .advice {max-height:230px;overflow:auto;}
.during .ask {order:-2;padding-bottom:12px;border-bottom:1px solid var(--sp-hairline);}
.during .pref {padding:10px 0;}
.pref{border-bottom:1px solid var(--sp-hairline);padding:12px 0;gap:15px;}
.pref b{font-size:13.5px;}
small {display:block;line-height:1.55;font-size:12px;color:var(--sp-text-3);margin-top:2px;}
.last {margin-top:16px;padding:15px 16px;background:#eaf5f1;border-radius:10px;color:#154f4a;}
.last span,.advice span {font-weight:600;font-size:12px;}
.last p{margin:5px 0 12px;font-size:14px;max-height:90px;overflow:auto;overflow-wrap:anywhere;}
.ask {margin-top:17px;}
.ask .row {margin-top:9px;}
.tip{margin-top:20px;border-top:1px solid var(--sp-hairline);padding-top:13px;}
.advice {margin-top:16px;padding:16px;border-radius:9px;background:#f6f5ee;color:#3e433b;overflow-wrap:anywhere;}
.advice>span{color:#875315;}
.advice p {white-space:pre-wrap;margin:6px 0;font-size:15px;line-height:1.8;}
.problem {margin:12px 0;font-size:13px;padding:10px;color:var(--sp-bad-ink);background:var(--sp-bad-soft);border-radius:7px;}
.waiting {margin-top:14px;font-size:13px;color:var(--sp-primary);}
.transcript {display:flex;flex-direction:column;min-height:395px;height:calc(100vh - 182px);position:sticky;top:0;overflow:hidden;}
.levels {display:flex;align-items:center;flex-wrap:wrap;gap:12px;padding:10px 16px;font-size:12px;background:var(--sp-surface-2);}
.levels div {display:flex;align-items:center;gap:8px;}
.levels span {width:44px;background:#d8e2de;border-radius:4px;height:5px;overflow:hidden;}
.levels i {display:block;width:100%;height:100%;background:#14866c;transform-origin:0 50%;transition:transform .12s;}
.timer {white-space:nowrap;color:var(--sp-bad-ink);display:flex;align-items:center;gap:8px;}
.timer i {height:8px;width:8px;border-radius:50%;background:currentColor;}
.timer.paused {color:var(--sp-warn-ink);}
.placeholder {text-align:center;margin:32% 16% 0;color:var(--sp-text-3);}
.turns {flex:1;min-height:0;overflow:auto;overflow-wrap:anywhere;}
article {padding:14px 18px;border-bottom:1px solid var(--sp-hairline);}
article .row {font-size:12px;color:var(--sp-text-3);gap:12px;}
article p {font-size:14.5px;line-height:1.7;margin-top:4px;white-space:pre-wrap;}
article time {margin-right:auto;}
.person {font-size:13px;font-weight:600;color:var(--sp-primary);}
.person.customer {color:#a35617;}
.person.colleague,.person.other {color:#495c84;}
.entry {border-top:1px solid var(--sp-border);padding:14px;gap:8px;}
.editor {margin-bottom:12px;}
.later ul {display:grid;gap:7px;margin-top:8px;} .later li {line-height:1.55;} .later time {margin-right:9px;font-size:12px;color:var(--sp-text-3);} .later em {font-style:normal;font-size:12.5px;color:var(--sp-warn-ink);margin-left:9px;}
.library button {text-align:left;width:100%;padding:16px;border-bottom:1px solid var(--sp-hairline);}
.library button:hover {background:var(--sp-surface-2);}
.library p,.detail {font-size:13px;color:var(--sp-text-3);margin:6px 0;}
audio,video {width:100%;max-height:42vh;margin-top:14px;}
@media(max-width:1180px){.split{gap:12px;grid-template-columns:minmax(0,1.14fr) minmax(310px,1fr)}.pad,.assistant .pad{padding-left:15px;padding-right:15px;}.formats button {font-size:12px;gap:4px;}.photo{padding:14px 16px;min-height:100px;}.transcript{height:calc(100vh - 173px);}}
</style>
