"""Persistent faster-whisper worker.

Protocol: one JSON object per line on stdin, one per line on stdout.
  -> {"id": 1, "cmd": "transcribe", "path": "...", "source": "mic"|"tab", "prompt": "...", "language": null}
  -> {"id": 2, "cmd": "load", "model": "small", "device": "cuda", "compute_type": "int8_float16"}
  -> {"id": 3, "cmd": "info"}
  <- {"id": 1, "ok": true, "result": {...}}  /  {"id": 1, "ok": false, "error": "..."}
  <- {"event": "ready", ...} after the model is loaded
"""
import argparse
import json
import os
import sys
import time
import traceback


def add_cuda_dll_dirs():
    """faster-whisper needs cuBLAS/cuDNN DLLs; pip wheels nvidia-cublas-cu12/nvidia-cudnn-cu12 put them here."""
    if os.name != "nt":
        return
    import site
    roots = list(site.getsitepackages()) + [site.getusersitepackages()]
    for root in roots:
        for sub in ("cublas", "cudnn", "cuda_nvrtc", "cuda_runtime"):
            d = os.path.join(root, "nvidia", sub, "bin")
            if os.path.isdir(d):
                os.add_dll_directory(d)
                os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")


def lower_priority():
    try:
        import psutil
        p = psutil.Process()
        p.nice(psutil.BELOW_NORMAL_PRIORITY_CLASS if os.name == "nt" else 10)
    except Exception:
        pass


sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")
add_cuda_dll_dirs()
lower_priority()

from faster_whisper import WhisperModel  # noqa: E402
from audio_io import load_audio  # noqa: E402

# Phrases Whisper famously hallucinates on silence/music (esp. RU/EN subtitles credits).
HALLUCINATIONS = [
    "продолжение следует", "субтитры сделал", "субтитры создавал", "редактор субтитров", "корректор",
    "спасибо за просмотр", "подписывайтесь на канал", "thanks for watching", "thank you for watching",
    "please subscribe", "subtitles by", "amara.org", "dimatorzok", "игорь негода",
]


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


class Engine:
    def __init__(self, args):
        self.args = args
        self.model = None
        self.model_name = None
        self.device = None
        self.compute_type = None
        self.languages = [l for l in args.languages.split(",") if l]

    def load(self, name, device, compute_type):
        t0 = time.time()
        threads = self.args.cpu_threads
        if device == "auto":
            device = "cuda" if self._cuda_ok() else "cpu"
        if device == "cpu" and compute_type in ("int8_float16", "float16"):
            compute_type = "int8"
        try:
            model = self._create(name, device, compute_type, threads)
        except Exception as e:
            if device == "cuda":
                emit({"event": "warn", "message": f"CUDA load failed ({e}); falling back to CPU int8"})
                device, compute_type = "cpu", "int8"
                model = self._create(name, device, compute_type, threads)
            else:
                raise
        old = self.model
        self.model, self.model_name, self.device, self.compute_type = model, name, device, compute_type
        del old
        try:
            import gc
            gc.collect()
        except Exception:
            pass
        return {"model": name, "device": device, "compute_type": compute_type,
                "cpu_threads": threads, "load_s": round(time.time() - t0, 2)}

    def _create(self, name, device, compute_type, threads):
        # The downloaded model first: otherwise every start asks the Hugging Face Hub for updates,
        # which took up to a minute on a slow connection. The network only when it is not on disk.
        kw = dict(device=device, compute_type=compute_type, cpu_threads=threads,
                  download_root=self.args.download_root or None)
        try:
            return WhisperModel(name, local_files_only=True, **kw)
        except Exception as e:
            if "cuda" in str(e).lower() or "cublas" in str(e).lower():
                raise
            return WhisperModel(name, **kw)

    @staticmethod
    def _cuda_ok():
        try:
            import ctranslate2
            return ctranslate2.get_cuda_device_count() > 0
        except Exception:
            return False

    def pick_language(self, audio):
        """Detect language but restrict the choice to the configured ones (ru/en)."""
        try:
            lang, prob, all_probs = self.model.detect_language(audio)
        except Exception:
            return None, 0.0
        if not self.languages or lang in self.languages:
            return lang, float(prob)
        probs = dict(all_probs or [])
        best = max(self.languages, key=lambda l: probs.get(l, 0.0))
        return best, float(probs.get(best, 0.0))

    def transcribe(self, req):
        t0 = time.time()
        audio = load_audio(req["path"])
        if len(audio) < 1600:
            raise ValueError("audio too short or could not be decoded")
        duration = len(audio) / 16000.0
        source = req.get("source", "mic")
        language = req.get("language")
        prob = 1.0
        if not language:
            language, prob = self.pick_language(audio)
        is_mic = source == "mic"
        # look-ahead recognition is not in a hurry: word times let the server cut sentences exactly
        want_words = is_mic or source == "stream"
        prompt = req.get("prompt") or None
        if prompt and not is_mic and language in ("ru", "en"):
            # A prompt in the other language makes Whisper translate instead of transcribe
            # (English context + Russian speech -> English text), so drop it on a language switch.
            cyr = sum(1 for ch in prompt if "Ѐ" <= ch <= "ӿ")
            lat = sum(1 for ch in prompt if ch.isascii() and ch.isalpha())
            if (language == "ru" and lat > cyr) or (language == "en" and cyr > lat):
                prompt = None
        segments, info = self.model.transcribe(
            audio,
            language=language,
            beam_size=self.args.beam_size,
            initial_prompt=prompt,
            condition_on_previous_text=False,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 400},
            word_timestamps=want_words,
            no_speech_threshold=0.6,
        )
        segs, words_low = [], []
        for s in segments:
            text = s.text.strip()
            if not text:
                continue
            if s.no_speech_prob > 0.7 and s.avg_logprob < -0.8:
                continue
            low = text.lower()
            if any(h in low for h in HALLUCINATIONS):
                continue
            seg = {"start": round(s.start, 2), "end": round(s.end, 2), "text": text,
                   "avg_logprob": round(s.avg_logprob, 3)}
            if source == "stream" and s.words:
                seg["words"] = [[round(w.start, 2), round(w.end, 2), w.word] for w in s.words]
            segs.append(seg)
            if is_mic and s.words:
                for w in s.words:
                    if w.probability < 0.5 and len(w.word.strip()) > 1:
                        words_low.append(w.word.strip())
        text = " ".join(s["text"] for s in segs).strip()
        return {
            "text": text,
            "language": language or info.language,
            "language_probability": round(prob, 3),
            "segments": segs,
            "uncertain_words": words_low,
            "duration": round(duration, 2),
            "model": self.model_name,
            "device": self.device,
            "elapsed_s": round(time.time() - t0, 3),
        }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="large-v3-turbo")
    ap.add_argument("--device", default="auto")
    ap.add_argument("--compute-type", default="int8_float16")
    ap.add_argument("--cpu-threads", type=int, default=max(1, (os.cpu_count() or 2) // 2))
    ap.add_argument("--beam-size", type=int, default=1)
    ap.add_argument("--languages", default="ru,en")
    ap.add_argument("--download-root", default="")
    args = ap.parse_args()

    eng = Engine(args)
    try:
        info = eng.load(args.model, args.device, args.compute_type)
        emit({"event": "ready", **info})
    except Exception as e:
        emit({"event": "fatal", "error": f"Не удалось загрузить модель Whisper '{args.model}': {e}"})
        sys.exit(2)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            continue
        rid = req.get("id")
        try:
            cmd = req.get("cmd")
            if cmd == "transcribe":
                emit({"id": rid, "ok": True, "result": eng.transcribe(req)})
            elif cmd == "load":
                res = eng.load(req.get("model", args.model), req.get("device", eng.device or args.device),
                               req.get("compute_type", args.compute_type))
                emit({"id": rid, "ok": True, "result": res})
            elif cmd == "info":
                emit({"id": rid, "ok": True, "result": {"model": eng.model_name, "device": eng.device,
                                                         "compute_type": eng.compute_type}})
            else:
                emit({"id": rid, "ok": False, "error": f"unknown cmd {cmd}"})
        except Exception as e:
            emit({"id": rid, "ok": False, "error": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-800:]})


if __name__ == "__main__":
    main()
