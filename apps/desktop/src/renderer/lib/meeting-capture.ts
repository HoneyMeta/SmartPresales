import { writeWav } from '@smartpresales/core/speech/audio';
import type { MeetingOptions, Utterance } from '../../shared/meeting.ts';
import { SpeechSegments } from './utterance.ts';
import { api } from './api.ts';

type Source = 'mic' | 'system';
interface Hooks {
  elapsed: () => number; level: (s: Source, rms: number) => void;
  heard: (t: Utterance) => void; error: (message: string, fatal: boolean) => void;
  backlog: (count: number) => void;
  /** automatic help is on and wants to know when somebody speaks */
  listening: () => boolean;
}
const err = (e: unknown) => {
  const m = (e as Error).message || '';
  return /Permission|denied|NotAllowed/i.test(m) ? '无法获取音源，请检查 Windows 麦克风权限和共享选择。' :
    /NotFound|not found|Could not start/i.test(m) ? '音频设备不可用，可改选音源或使用手动记录。' :
    /\p{Script=Han}/u.test(m) ? m : '没有采到声音，可以关掉“电脑声音”只用麦克风，或先用手动记录（' + m + '）';
};
export class MeetingCapture {
  private ctx?: AudioContext;
  private tracks = new Set<MediaStreamTrack>();
  private nodes: AudioNode[] = [];
  private segments: SpeechSegments[] = [];
  private rec?: MediaRecorder;
  private paused = false;
  private closing = false;
  private killed = false;
  private pending = Promise.resolve();
  private asr = Promise.resolve();
  private todo = 0;
  private parts = 0;
  private stopped?: Promise<void>;
  private id: string;
  private o: MeetingOptions;
  private hooks: Hooks;
  constructor(id: string, o: MeetingOptions, hooks: Hooks) { this.id = id; this.o = o; this.hooks = hooks; }
  private own(stream: MediaStream) {
    for (const t of stream.getTracks()) {
      if (this.killed || this.closing) { t.stop(); continue; }
      this.tracks.add(t);
      t.addEventListener('ended', () => { if (!this.killed && !this.closing) this.hooks.error('会议音源或共享窗口已关闭，正在结束并保存。', true); });
    }
    if (this.killed || this.closing) throw new Error('已取消录制');
    return stream;
  }
  private process(source: Source, samples: Int16Array, at: number, cut: boolean) {
    if (this.killed) return;
    if (this.todo >= 16) { this.hooks.error('转写跟不上音频，请暂停片刻。这段声音未转写，已开启的录制不受影响。',false); return; }
    this.hooks.backlog(++this.todo);
    this.asr = this.asr.then(async () => {
      if (this.killed) return;
      const turn = await api.meetingSpeech(this.id, source, at, writeWav({ rate: 16000, samples }), cut);
      if (turn && !this.killed) this.hooks.heard(turn);
    }).catch(e => { if (!this.killed) this.hooks.error('转写失败。' + err(e),false); }).finally(() => this.hooks.backlog(--this.todo));
  }
  private wire(source: Source, track: MediaStreamTrack, mix: MediaStreamAudioDestinationNode) {
    const ctx = this.ctx!;
    const input = ctx.createMediaStreamSource(new MediaStream([track]));
    input.connect(mix);
    // Chromium resamples independent hardware clocks to the same AudioContext. Record only
    // the mixed destination. The analyzer's output is silent, never loop it back to the room.
    const processor = ctx.createScriptProcessor(2048,1,1);
    const segments = new SpeechSegments((samples,at,cut) => { if (this.o.transcribe) this.process(source,samples,at,cut); },
      () => { if (this.o.transcribe && !this.killed && this.hooks.listening()) void api.meetingVoice(this.id, source).catch(() => {}); });
    this.segments.push(segments);
    processor.onaudioprocess = e => {
      if (this.paused || this.closing || this.killed) return;
      const level = segments.accept(e.inputBuffer.getChannelData(0),this.hooks.elapsed());
      this.hooks.level(source, Math.min(1,level*9));
    };
    const silent = ctx.createGain(); silent.gain.value = 0;
    input.connect(processor).connect(silent).connect(ctx.destination);
    this.nodes.push(input,processor,silent);
  }
  async start(micId: string) {
    const { o } = this;
    if (o.mode === 'text' && !o.transcribe) return;
    try {
      let screen: MediaStream | undefined;
      if (o.system || o.mode === 'video') {
        screen = this.own(await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 15, max: 20 }, width: { ideal: 1600, max: 1920 }, height: { ideal: 900, max: 1080 } }, audio: o.system,
        }));
        // Chromium requires a video track for loopback. Stop it before constructing any recording stream.
        if (o.mode !== 'video') screen.getVideoTracks().forEach(t => t.stop());
        if (o.system && !screen.getAudioTracks().length) throw new Error('没有取得电脑声音。请检查默认扬声器或只选择麦克风。');
      }
      const audio = o.mic || o.system;
      const tracks: MediaStreamTrack[] = [];
      if (audio) {
        this.ctx = new AudioContext({ sampleRate: 16000, latencyHint:'interactive' });
        const mix = this.ctx.createMediaStreamDestination();
        this.nodes.push(mix);
        if (o.system) this.wire('system', screen!.getAudioTracks()[0]!, mix);
        if (o.mic) {
          const mic = this.own(await navigator.mediaDevices.getUserMedia({ video:false, audio:{ echoCancellation:true, noiseSuppression:true, autoGainControl:true, ...(micId ? { deviceId:{ ideal:micId } } : {}) } }));
          this.wire('mic', mic.getAudioTracks()[0]!, mix);
        }
        this.own(mix.stream);
        tracks.push(...mix.stream.getAudioTracks());
        await this.ctx.resume();
      }
      if (this.killed || this.closing) throw new Error('已取消录制');
      if (o.mode === 'text') return;
      if (o.mode === 'video') {
        const video = screen?.getVideoTracks()[0]; if (!video || video.readyState !== 'live') throw new Error('未取得所选窗口，请重新选择。');
        tracks.push(video);
      }
      const choices = o.mode === 'video' ? ['video/webm;codecs=vp8' + (audio ? ',opus' : ''),'video/webm'] : ['audio/webm;codecs=opus','audio/webm'];
      const mimeType = choices.find(s => MediaRecorder.isTypeSupported(s));
      if (!mimeType) throw new Error('当前设备不支持 WebM 录制');
      const rec = this.rec = new MediaRecorder(new MediaStream(tracks), { mimeType, audioBitsPerSecond: 96000, videoBitsPerSecond: 2100000 });
      this.stopped = new Promise<void>(resolve => { rec.onstop = () => resolve(); });
      rec.onerror = () => this.hooks.error('录制中断，正在保留已写入的内容。',true);
      rec.ondataavailable = e => {
        if (!e.data.size || this.killed) return;
        if (++this.parts > 15) { this.hooks.error('磁盘写入过慢，请检查剩余空间。',true); return; }
        this.pending = this.pending.then(async () => {
          if (!this.killed) await api.meetingPart(this.id,new Uint8Array(await e.data.arrayBuffer()));
        }).catch(() => this.hooks.error('录制写入失败，请检查磁盘空间和文件权限。',true)).finally(() => { this.parts--; });
      };
      rec.start(1000);
    } catch (e) { this.dispose(); throw new Error(err(e)); }
  }
  async pause(value: boolean) {
    if (this.paused === value || this.closing) return;
    this.paused = value;
    if (value) {
      if (this.rec?.state === 'recording') this.rec.pause();
      this.segments.forEach(s => s.flush());
      for (const t of this.tracks) t.enabled = false;
    } else {
      for (const t of this.tracks) t.enabled = true;
      if (this.rec?.state === 'paused') this.rec.resume();
    }
    await api.meetingPause(this.id,value);
  }
  drain() { this.segments.forEach(s => s.flush()); return this.asr; }
  async stop() {
    if (this.killed || this.closing) return;
    this.closing = true;
    const transcription = this.drain();
    if (this.rec && this.rec.state !== 'inactive') { this.rec.stop(); await this.stopped; }
    this.release();
    await Promise.all([this.pending,transcription]);
  }
  private release() {
    for (const t of this.tracks) t.stop();
    for (const n of this.nodes) n.disconnect();
    if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close().catch(() => {});
    this.tracks.clear(); this.nodes = [];
  }
  dispose() {
    this.killed = true;
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop();
    this.release();
  }
}
