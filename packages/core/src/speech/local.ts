// Voices and recognition that work without a network: sherpa-onnx models in a worker process, and the voices built into Windows.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { WorkerClient } from '../util/worker.ts';
import { floatToPcm, readWav, resample, writeWav } from './audio.ts';
import type { AsrEngine, TtsEngine, Voice } from './types.ts';

export function localTts(worker: WorkerClient, cfg: { dir: string; model: string; sid: number; speed?: number }): TtsEngine {
  const speed = cfg.speed ?? 1;
  return {
    id: `local/${cfg.model}`, label: '离线语音', signature: `${cfg.model}|${cfg.sid}|${speed}`, mode: 'perCue', limits: { concurrency: 1, maxChars: 400 },
    async synth(text, signal) {
      const a = await worker.call<{ samples: Float32Array; rate: number }>('tts', { dir: cfg.dir, text, sid: cfg.sid, speed }, { signal, timeoutMs: 180000 });
      return { audio: writeWav(floatToPcm(a.samples, a.rate)), mime: 'audio/wav' };
    },
  };
}

export function localAsr(worker: WorkerClient, cfg: { dir: string; model: string }): AsrEngine {
  return {
    id: `local/${cfg.model}`, label: '离线识别',
    async transcribe(wav, opts = {}) {
      const p = resample(readWav(wav), 16000);
      return (await worker.call<{ text: string }>('asr', { dir: cfg.dir, rate: 16000, samples: Float32Array.from(p.samples, (x) => x / 32768) }, { signal: opts.signal, timeoutMs: 60000 })).text;
    },
  };
}

// ───────────── Windows voices ─────────────
// One PowerShell process reads requests (JSON lines, ASCII only) and writes WAV files; starting one per sentence would cost a second each.
const PS = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$s=New-Object System.Speech.Synthesis.SpeechSynthesizer
while($null -ne ($l=[Console]::In.ReadLine())){
  if(!$l){continue}
  $r=$l|ConvertFrom-Json
  try{
    if($r.op -eq 'voices'){
      $v=@($s.GetInstalledVoices()|?{$_.Enabled}|%{@{id=$_.VoiceInfo.Name;lang=$_.VoiceInfo.Culture.Name;gender="$($_.VoiceInfo.Gender)"}})
      [Console]::Out.WriteLine((@{id=$r.id;ok=$true;voices=$v}|ConvertTo-Json -Compress -Depth 4))
    }else{
      if($r.voice){$s.SelectVoice($r.voice)}
      $s.Rate=[int]$r.rate
      $f=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
      $s.SetOutputToWaveFile($r.file,$f); $s.Speak($r.text); $s.SetOutputToNull()
      [Console]::Out.WriteLine((@{id=$r.id;ok=$true}|ConvertTo-Json -Compress))
    }
  }catch{ try{$s.SetOutputToNull()}catch{}; [Console]::Out.WriteLine((@{id=$r.id;ok=$false;error="$_"}|ConvertTo-Json -Compress)) }
}`;
/** JSON with every non-ASCII character escaped, so the console code page does not matter. */
const ascii = (o: unknown) => JSON.stringify(o).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

export class SystemVoices {
  private p: ChildProcessWithoutNullStreams | null = null;
  private seq = 0;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private call(req: Record<string, unknown>): Promise<any> {
    if (process.platform !== 'win32') return Promise.reject(new Error('系统语音只支持 Windows'));
    if (!this.p) {
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')], { windowsHide: true });
      createInterface({ input: p.stdout }).on('line', (l) => {
        if (!l.startsWith('{')) return;
        const r = JSON.parse(l), w = this.waiting.get(r.id); this.waiting.delete(r.id);
        if (r.ok) w?.resolve(r); else w?.reject(new Error(`系统语音出错：${r.error}`));
      });
      p.stderr.resume();
      p.on('exit', () => { if (this.p === p) this.p = null; for (const w of this.waiting.values()) w.reject(new Error('系统语音进程退出')); this.waiting.clear(); });
      p.on('error', () => { /* reported through exit */ });
      this.p = p;
    }
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiting.delete(id); reject(new Error('系统语音没有响应')); this.close(); }, 60000);
      this.waiting.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.p!.stdin.write(ascii({ id, ...req }) + '\n');
    });
  }
  async voices(): Promise<Voice[]> {
    const r = await this.call({ op: 'voices' });
    return ([] as any[]).concat(r.voices ?? []).map((v) => ({ id: v.id, name: v.id.replace(/^Microsoft /, '').replace(/ Desktop$/, ''), lang: v.lang, gender: /female/i.test(v.gender) ? 'female' : 'male' }));
  }
  engine(cfg: { voice?: string; speed?: number }): TtsEngine {
    const speed = cfg.speed ?? 1, rate = Math.max(-10, Math.min(10, Math.round(Math.log(speed) / Math.log(3) * 10)));   // SAPI: ±10 is 3× faster or slower
    return {
      id: 'system', label: '系统语音', signature: `${cfg.voice ?? ''}|${rate}`, mode: 'perCue', limits: { concurrency: 1, maxChars: 1000 }, warm: () => this.voices(),
      synth: async (text) => {
        let voice = cfg.voice;
        if (!voice) {
          const all = await this.voices(); voice = all.find((v) => v.lang?.startsWith('zh'))?.id;
          if (!voice) throw new Error('这台电脑没有中文系统语音，请在 Windows 设置里添加，或换用其他语音');
        }
        const file = join(tmpdir(), `sp-voice-${process.pid}-${this.seq + 1}.wav`);
        try { await this.call({ op: 'speak', text, voice, rate, file }); return { audio: new Uint8Array(await readFile(file)), mime: 'audio/wav' }; }
        finally { await rm(file, { force: true }).catch(() => {}); }
      },
    };
  }
  close() { this.p?.kill(); this.p = null; }
}
