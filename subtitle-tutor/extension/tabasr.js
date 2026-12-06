// Speech recognition of captured tab audio: cuts ~5 s chunks (at quiet points) of 16 kHz mono WAV
// and sends them to the server's /transcribe. Results carry the wall-clock span of the chunk, so the
// panel can map them to video time. Used by the offscreen document (chrome.tabCapture stream) and by
// the side panel itself (stream from the "share a tab" picker).
import { PcmCapture, encodeWav, rms } from './audio.js';
import './lib/video-id.js';

const { differentVideoIds } = globalThis.ST_VideoId;

const FRAME_MS = 20;
const MIN_MS = 4500;
const MAX_MS = 7000;

// onChunk({silent}) fires for every cut chunk, so the panel can tell "no sound" from "no speech".
export function createTabAsr({ onResult, onError, onChunk }) {
  let stream = null;
  let playCtx = null;
  let capture = null;
  let cfg = { server: 'http://127.0.0.1:8765', videoId: '', tabId: null };
  let frames = [];
  let levels = [];
  let chunkStartWall = 0;
  let prompt = '';

  // playback: tabCapture mutes the tab, so its audio has to be routed back to the speakers.
  async function start(s, { server, videoId, tabId, playback, onEnded }) {
    await stop();
    cfg = { server: server || cfg.server, videoId: videoId || '', tabId };
    stream = s;
    if (playback) {
      playCtx = new AudioContext();
      playCtx.createMediaStreamSource(stream).connect(playCtx.destination);
    }
    capture = new PcmCapture(stream, onFrame);
    await capture.start();
    stream.getAudioTracks()[0].addEventListener('ended', () => {
      stop();
      onEnded && onEnded();
    });
  }

  async function stop() {
    frames = [];
    levels = [];
    chunkStartWall = 0;
    if (capture) await capture.stop();
    capture = null;
    if (playCtx) await playCtx.close().catch(() => {});
    playCtx = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }

  function config(msg) {
    if (msg.videoId != null) cfg.videoId = msg.videoId;
    if (msg.resetPrompt) prompt = '';
    if (msg.flush) {
      // After a seek the buffered audio belongs to the old position: drop it.
      frames = [];
      levels = [];
      chunkStartWall = 0;
    }
  }

  function onFrame(frame) {
    if (!frames.length) chunkStartWall = Date.now() - FRAME_MS;
    frames.push(frame);
    const level = rms(frame);
    levels.push(level);
    const ms = frames.length * FRAME_MS;
    if (ms < MIN_MS) return;
    // Cut at a quiet moment (between words) to avoid splitting words across chunks.
    const avg = levels.reduce((a, b) => a + b, 0) / levels.length;
    if (ms >= MAX_MS || level < avg * 0.35) flush();
  }

  function flush() {
    const chunk = frames;
    const lv = levels;
    const startWall = chunkStartWall;
    const endWall = Date.now();
    frames = [];
    levels = [];
    chunkStartWall = 0;
    const avg = lv.reduce((a, b) => a + b, 0) / (lv.length || 1);
    const silent = avg < 0.003; // paused video / quiet scene
    onChunk && onChunk({ tabId: cfg.tabId, silent });
    if (!silent) send(chunk, startWall, endWall);
  }

  async function send(chunk, startWall, endWall) {
    const { server, tabId, videoId } = cfg;
    const wav = encodeWav(chunk);
    const q = new URLSearchParams({ source: 'tab', videoId: videoId || '' });
    if (prompt) q.set('prompt', prompt.slice(-200));
    try {
      const r = await fetch(`${server}/transcribe?${q}`, { method: 'POST', body: wav, headers: { 'content-type': 'audio/wav' } });
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) return;
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      if (tabId !== cfg.tabId || differentVideoIds(videoId, cfg.videoId)) return;
      if (j.text) prompt = j.text;
      onResult({ tabId, videoId, startWall, endWall, result: j });
    } catch (e) {
      onError({ tabId: cfg.tabId, error: e.message });
    }
  }

  return { start, stop, config, running: () => !!stream };
}
