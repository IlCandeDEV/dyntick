const OUTPUT_BOOST = 10 ** (5 / 20);

/** Locally generated sound feedback. No remote audio or notification permission. */
export class TimerAudio {
  private lastPressOnset = -Infinity;
  private output: GainNode | null = null;
  private volume = 0.5;
  private context: AudioContext | null = null;

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.output) this.output.gain.value = volume * OUTPUT_BOOST;
  }

  async unlock(): Promise<boolean> {
    try {
      this.context ??= new AudioContext();
      if (!this.output) {
        this.output = this.context.createGain();
        this.output.gain.value = this.volume * OUTPUT_BOOST;
        this.output.connect(this.context.destination);
      }
      if (this.context.state !== "running" && this.context.state !== "closed") {
        await this.context.resume();
      }
      return this.context.state === "running";
    } catch { return false; }
  }

  async tap(phase: "press" | "release"): Promise<void> {
    if (this.volume === 0 || !await this.unlock()) return;
    const context = this.context;
    const output = this.output;
    if (!context || !output || this.volume === 0 || context.state !== "running") return;
    const press = phase === "press";
    const [frequency, volume, attack, decay] = press
      ? [293.66, 0.108, 0.006, 0.085]
      : [196, 0.126, 0.009, 0.18];
    const onset = press ? context.currentTime : Math.max(context.currentTime, this.lastPressOnset + 0.065);
    if (press) this.lastPressOnset = onset;
    try {
      // A low sine carries the body, while a shorter octave gives it a soft edge.
      for (const [ratio, weight, duration] of [[1, 1, decay], [2, 0.24, decay * 0.55]]) {
        const peak = volume * weight;
        const floor = Math.min(0.0001, peak * 0.01);
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency * ratio;
        gain.gain.setValueAtTime(floor, onset);
        gain.gain.exponentialRampToValueAtTime(peak, onset + attack);
        gain.gain.exponentialRampToValueAtTime(floor, onset + duration);
        oscillator.connect(gain).connect(output);
        oscillator.start(onset);
        oscillator.stop(onset + duration + 0.005);
      }
    } catch { /* Audio feedback is optional. */ }
  }

  chime(): void {
    const context = this.context;
    const output = this.output;
    if (!context || !output || this.volume === 0 || context.state !== "running") return;
    try {
      for (const [index, frequency] of [660, 880, 990].entries()) {
        const start = context.currentTime + index * 0.17;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.18, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);
        oscillator.connect(gain).connect(output);
        oscillator.start(start);
        oscillator.stop(start + 0.7);
      }
    } catch { /* Audio must never interrupt the timer. */ }
  }

  dispose(): void {
    const context = this.context;
    this.context = null;
    this.output = null;
    this.lastPressOnset = -Infinity;
    if (context) void context.close().catch(() => {});
  }
}
