// Shared audio helpers (side panel + offscreen): 16 kHz PCM capture, WAV encoding, VAD, playback queue.

export const SAMPLE_RATE = 16000;

export function encodeWav(chunks, sampleRate = SAMPLE_RATE) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const buf = new ArrayBuffer(44 + total * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + total * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, total * 2, true);
  let o = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, c[i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export function rms(frame) {
  let s = 0;
  for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
  return Math.sqrt(s / (frame.length || 1));
}

export function db(x) {
  return 20 * Math.log10(Math.max(x, 1e-6));
}

// Taps a MediaStream at 16 kHz mono; calls onFrame(Float32Array[320]) every 20 ms.
export class PcmCapture {
  constructor(stream, onFrame) {
    this.stream = stream;
    this.onFrame = onFrame;
  }
  async start() {
    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    await this.ctx.audioWorklet.addModule(chrome.runtime.getURL('pcm-worklet.js'));
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'pcm-tap');
    this.node.port.onmessage = (e) => this.onFrame(e.data);
    this.src.connect(this.node);
    // Keep the graph pulling without making any sound.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.node.connect(mute).connect(this.ctx.destination);
  }
  async stop() {
    try {
      this.src && this.src.disconnect();
      this.node && this.node.disconnect();
      await this.ctx?.close();
    } catch {}
  }
}

/**
 * Energy VAD with adaptive noise floor.
 * feed(frame) -> 'start' | 'end' | null. While speaking, collected frames (with 300 ms pre-roll) are in .speech.
 */
export class Vad {
  constructor({ startDb = 12, endMs = 800, minSpeechMs = 350, maxSpeechMs = 30000 } = {}) {
    Object.assign(this, { startDb, endMs, minSpeechMs, maxSpeechMs });
    this.floor = -60;
    this.speaking = false;
    this.preroll = [];
    this.speech = [];
    this.loudRun = 0;
    this.quietMs = 0;
    this.extraDb = 0; // raised while our own TTS plays (echo safety)
  }
  feed(frame) {
    const level = db(rms(frame));
    const ms = (frame.length / SAMPLE_RATE) * 1000;
    const threshold = Math.max(this.floor + this.startDb + this.extraDb, -50);
    if (!this.speaking) {
      // Track noise floor only while not speaking (slow up, faster down).
      this.floor = level < this.floor ? this.floor * 0.9 + level * 0.1 : this.floor * 0.995 + level * 0.005;
      this.preroll.push(frame);
      if (this.preroll.length > 15) this.preroll.shift();
      this.loudRun = level > threshold ? this.loudRun + 1 : 0;
      if (this.loudRun >= 3) {
        this.speaking = true;
        this.speech = this.preroll.slice();
        this.preroll = [];
        this.quietMs = 0;
        this.startedAt = performance.now();
        return 'start';
      }
      return null;
    }
    this.speech.push(frame);
    this.quietMs = level > threshold - 4 ? 0 : this.quietMs + ms;
    const dur = this.speech.length * ms;
    if (this.quietMs >= this.endMs || dur >= this.maxSpeechMs) {
      this.speaking = false;
      this.loudRun = 0;
      return dur - this.quietMs >= this.minSpeechMs ? 'end' : 'cancel';
    }
    return null;
  }
  take() {
    const s = this.speech;
    this.speech = [];
    return s;
  }
}

// Sequential playback of [{mime, b64}] clips; stop() interrupts.
export class Player {
  constructor({ onStart, onEnd } = {}) {
    this.onStart = onStart;
    this.onEnd = onEnd;
    this.audio = null;
    this.token = 0;
    this.playing = false;
  }
  async play(clips) {
    const token = ++this.token;
    // A new reply cuts the one still playing: never two voices at once.
    try {
      this.audio && this.audio.pause();
    } catch {}
    if (!clips || !clips.length) return;
    this.playing = true;
    this.onStart && this.onStart();
    try {
      for (const c of clips) {
        if (token !== this.token) return;
        const bytes = Uint8Array.from(atob(c.b64), (ch) => ch.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: c.mime }));
        try {
          await new Promise((resolve) => {
            const a = new Audio(url);
            this.audio = a;
            a.onended = a.onerror = resolve;
            a.onpause = () => token !== this.token && resolve();
            a.play().catch(resolve);
          });
        } finally {
          URL.revokeObjectURL(url);
        }
      }
    } finally {
      if (token === this.token) {
        this.playing = false;
        this.audio = null;
        this.onEnd && this.onEnd();
      }
    }
  }
  stop() {
    if (!this.playing) return false;
    this.token++;
    try {
      this.audio && this.audio.pause();
    } catch {}
    this.audio = null;
    this.playing = false;
    this.onEnd && this.onEnd(true);
    return true;
  }
}
