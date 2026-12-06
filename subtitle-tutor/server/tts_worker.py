"""Persistent TTS worker: edge-tts (online neural voices), Piper as offline fallback.

  -> {"id": 1, "segments": [{"lang": "ru", "text": "..."}], "voices": {"ru": "...", "en": "..."}, "rate": 0,
      "piper": {"ru": "path.onnx", "en": "path.onnx"}, "engine": "auto"|"edge"|"piper"}
  <- {"id": 1, "ok": true, "audio": [{"lang": "ru", "text": "...", "mime": "audio/mpeg", "b64": "...", "engine": "edge"}]}
  -> {"id": 2, "cmd": "voices"}   lists edge-tts voices for ru/en
"""
import asyncio
import base64
import io
import json
import os
import sys
import threading
import wave

sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")

try:
    import psutil
    psutil.Process().nice(psutil.BELOW_NORMAL_PRIORITY_CLASS if os.name == "nt" else 10)
except Exception:
    pass

try:
    import edge_tts
except Exception:  # edge-tts not installed: Piper only
    edge_tts = None

# Import Piper (numpy, onnxruntime) here in the main thread: on Windows, importing these C extensions
# later from an executor thread deadlocks while the stdin reader thread is blocked on read().
try:
    from piper import PiperVoice, SynthesisConfig
except Exception:
    PiperVoice = SynthesisConfig = None

_piper_cache = {}
_edge_slots = None  # asyncio.Semaphore, created in main() on the worker's loop


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def rate_str(rate):
    r = int(round(float(rate or 0)))
    return f"{'+' if r >= 0 else ''}{r}%"


async def edge_synth(text, voice, rate):
    comm = edge_tts.Communicate(text, voice, rate=rate_str(rate))
    buf = bytearray()
    async for chunk in comm.stream():
        if chunk["type"] == "audio":
            buf.extend(chunk["data"])
    if not buf:
        raise RuntimeError("edge-tts returned no audio")
    return bytes(buf)


def piper_synth(text, model_path, rate):
    if PiperVoice is None:
        raise RuntimeError("piper-tts not installed")
    if not os.path.isfile(model_path):
        raise FileNotFoundError(f"Piper model not found: {model_path}")
    voice = _piper_cache.get(model_path)
    if voice is None:
        voice = PiperVoice.load(model_path)
        _piper_cache[model_path] = voice
    speed = 1.0 + float(rate or 0) / 100.0
    cfg = SynthesisConfig(length_scale=1.0 / max(0.5, min(2.0, speed)))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        voice.synthesize_wav(text, wf, syn_config=cfg)
    return buf.getvalue()


async def synth_segment(seg, req, base_dir):
    lang = seg.get("lang", "en")
    text = seg.get("text", "").strip()
    voices = req.get("voices") or {}
    engine = req.get("engine", "auto")
    # per-language speed (the learnt language may be slowed down for the learner's level)
    rate = (req.get("rates") or {}).get(lang, req.get("rate", 0))
    errors = []
    if engine in ("auto", "edge") and edge_tts is not None:
        voice = voices.get(lang) or ("ru-RU-SvetlanaNeural" if lang == "ru" else "en-US-JennyNeural")
        # Edge fails now and then; a second try beats switching to Piper's different voice mid-reply.
        for attempt in range(2):
            try:
                async with _edge_slots:
                    data = await asyncio.wait_for(edge_synth(text, voice, rate), timeout=12)
                return {"lang": lang, "text": text, "mime": "audio/mpeg", "b64": base64.b64encode(data).decode(), "engine": "edge", "voice": voice}
            except Exception as e:
                errors.append(f"edge-tts: {type(e).__name__}: {e}")
                if attempt == 0:
                    await asyncio.sleep(0.4)
    if engine in ("auto", "piper"):
        try:
            model = (req.get("piper") or {}).get(lang, "")
            if model and not os.path.isabs(model):
                model = os.path.join(base_dir, model)
            data = await asyncio.get_running_loop().run_in_executor(None, piper_synth, text, model, rate)
            return {"lang": lang, "text": text, "mime": "audio/wav", "b64": base64.b64encode(data).decode(), "engine": "piper",
                    "fallback": "; ".join(errors)}
        except Exception as e:
            errors.append(f"piper: {e}")
    raise RuntimeError("; ".join(errors) or "no TTS engine available")


async def handle(req, base_dir):
    rid = req.get("id")
    try:
        if req.get("cmd") == "voices":
            if edge_tts is None:
                raise RuntimeError("edge-tts not installed")
            vs = await edge_tts.list_voices()
            vs = [{"name": v["ShortName"], "gender": v.get("Gender"), "locale": v.get("Locale")}
                  for v in vs if v.get("Locale", "").startswith(("ru-", "en-"))]
            emit({"id": rid, "ok": True, "voices": vs})
            return
        segs = [s for s in req.get("segments", []) if s.get("text", "").strip()]
        audio = await asyncio.gather(*(synth_segment(s, req, base_dir) for s in segs))
        emit({"id": rid, "ok": True, "audio": list(audio)})
    except Exception as e:
        emit({"id": rid, "ok": False, "error": f"{type(e).__name__}: {e}"})


def main():
    base_dir = os.path.dirname(os.path.abspath(__file__))
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    global _edge_slots
    _edge_slots = asyncio.Semaphore(3)  # a few parallel connections to Edge, not one per segment

    def reader():
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
            except Exception:
                continue
            asyncio.run_coroutine_threadsafe(handle(req, base_dir), loop)
        loop.call_soon_threadsafe(loop.stop)

    threading.Thread(target=reader, daemon=True).start()
    emit({"event": "ready", "edge": edge_tts is not None})
    loop.run_forever()


if __name__ == "__main__":
    main()
