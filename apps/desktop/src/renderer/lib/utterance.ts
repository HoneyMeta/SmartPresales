/** samples in two seconds; how much louder the loudest block of steady noise is than the quietest; louder than this is no background;
 *  how far above the loudest noise speech begins */
const STEADY = 32000, EVEN = 1.5, LOUD = .08, ABOVE = 1.1;
/** Per-source voice activity segmentation for 16 kHz mono input. No network and no retained room tone. */
export class SpeechSegments {
  private samples: Int16Array[] = [];
  private previous: Int16Array[] = [];
  private length = 0;
  private voiced = 0;
  private silence = 0;
  private started = 0;
  private noise = .002; private top = 0;
  /** how loud the last two seconds were, block by block */
  private recent: number[] = [];
  private told = false;
  private emit: (samples: Int16Array, at: number, cut: boolean) => void;
  private voice: () => void;
  /** `cut`: ended by the longest length in the middle of speech, not by a pause. `voice`: somebody has begun to speak; a piece will follow. */
  constructor(emit: (samples: Int16Array, at: number, cut: boolean) => void, voice: () => void = () => {}) { this.emit = emit; this.voice = voice; }
  accept(data: Float32Array, at: number) {
    let energy = 0;
    for (const v of data) energy += v*v;
    const volume = Math.sqrt(energy / Math.max(1,data.length));
    let speech = volume > this.threshold();
    this.recent.push(volume); while (this.recent.length * data.length > STEADY) this.recent.shift();
    // Speech rises and falls with every word. What stays the same for two seconds is a fan or a machine: taken for somebody who never
    // stops, it would keep every question from ending.
    if (speech && volume < LOUD && (this.recent.length + 1) * data.length > STEADY && Math.max(...this.recent) < Math.min(...this.recent) * EVEN) {
      this.noise = this.recent.reduce((a, b) => a + b, 0) / this.recent.length; this.top = Math.max(...this.recent) * ABOVE; speech = volume > this.threshold();
      if (!speech) this.flush();
    }
    const block = Int16Array.from(data, s => Math.max(-32768, Math.min(32767, Math.round(s * 32767))));
    if (!this.length && !speech) {
      this.noise = this.noise * .92 + volume * .08;
      // the fan has been switched off
      if (this.noise * 2 < this.top) this.top = 0;
      this.previous.push(block);
      if (this.previous.length > 2) this.previous.shift();
      return volume;
    }
    if (!this.length) {
      this.samples = this.previous; this.previous = [];
      this.length = this.samples.reduce((n,b) => n+b.length,0);
      this.started = Math.max(0, at - (this.length + block.length)/16);
    }
    this.samples.push(block); this.length += block.length;
    if (speech) { this.voiced += block.length; this.silence = 0; } else this.silence += block.length;
    if (!this.told && this.voiced >= 2880) { this.told = true; this.voice(); }
    if (this.silence >= 9600) this.flush(); else if (this.length >= 144000) this.flush(true);
    return volume;
  }
  private threshold() { return Math.max(.006, this.top || Math.min(.022, this.noise * 2.6)); }
  flush(cut = false) {
    if (this.voiced >= 2880) {
      const result = new Int16Array(this.length);
      let offset = 0;
      for (const block of this.samples) { result.set(block,offset); offset += block.length; }
      this.emit(result,this.started,cut);
    }
    this.told = false;
    this.previous = []; this.samples = []; this.length = this.silence = this.voiced = 0;
  }
}
