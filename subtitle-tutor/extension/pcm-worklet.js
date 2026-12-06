// AudioWorklet: mixes input to mono and posts 20 ms Float32 frames to the main thread.
// The AudioContext runs at 16 kHz, so Chrome resamples the stream for us.
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Float32Array(Math.round(sampleRate * 0.02));
    this.pos = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const ch0 = input[0];
    const ch1 = input[1];
    for (let i = 0; i < ch0.length; i++) {
      this.frame[this.pos++] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      if (this.pos === this.frame.length) {
        this.port.postMessage(this.frame.slice(0));
        this.pos = 0;
      }
    }
    return true;
  }
}
registerProcessor('pcm-tap', PcmTap);
