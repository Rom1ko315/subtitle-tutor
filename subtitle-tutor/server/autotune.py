"""Resource auto-tuning for Subtitle Tutor.

Measures VRAM/RAM/CPU and the LM Studio model, computes how much of Gemma fits on the GPU next to Whisper
while keeping a reserve for Windows/browser/video decoding, loads it, probes real speed and memory, corrects,
and saves the result to tuned.json. Next start reuses tuned.json without re-tuning (unless --force or the
hardware/profile/model changed).

  python autotune.py                 # use tuned.json if valid, otherwise tune
  python autotune.py --force         # re-tune ("Пересчитать" button)
  python autotune.py --quick         # never load anything; just validate tuned.json (server start)
  python autotune.py --profile quality
  python autotune.py --whisper-resident   # Whisper is already loaded by the server (do not load a 2nd copy)
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.stdout.reconfigure(encoding="utf-8")

GIB = 1024 ** 3

PROFILES = {
    # reserve_* is never used by us; gemma_ram_cap caps the CPU-RAM part of Gemma.
    "balance": {"reserve_vram": 2.0, "reserve_ram": 10.0, "context": 8192, "gemma_ram_cap": 4.0,
                "whisper": "large-v3-turbo", "gemma": True},
    "quality": {"reserve_vram": 1.0, "reserve_ram": 8.0, "context": 16384, "gemma_ram_cap": 8.0,
                "whisper": "large-v3-turbo", "gemma": True},
    "economy": {"reserve_vram": 2.0, "reserve_ram": 10.0, "context": 0, "gemma_ram_cap": 0.0,
                "whisper": "small", "gemma": False},
}
WHISPER_VRAM = {"large-v3-turbo": 1.5, "small": 0.6}   # GiB, int8_float16 incl. CUDA context
WHISPER_RAM = 0.8
MIN_TOK_S = 15.0
MAX_ITER = 5


def log(msg):
    print(msg, flush=True)


def lower_priority():
    try:
        import psutil
        psutil.Process().nice(psutil.BELOW_NORMAL_PRIORITY_CLASS if os.name == "nt" else 10)
    except Exception:
        pass


def deep_merge(a, b):
    out = dict(a)
    for k, v in (b or {}).items():
        out[k] = deep_merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def load_config(settings_file):
    def read(p):
        try:
            with open(p, encoding="utf-8-sig") as f:
                return json.load(f)
        except Exception:
            return {}
    return deep_merge(read(os.path.join(HERE, "config.json")), read(settings_file))


# ---------------------------------------------------------------- measurements
def gpu_mem():
    """Returns dict(total, free, used, name) in GiB, or None without an NVIDIA GPU."""
    try:
        import pynvml
        pynvml.nvmlInit()
        h = pynvml.nvmlDeviceGetHandleByIndex(0)
        m = pynvml.nvmlDeviceGetMemoryInfo(h)
        name = pynvml.nvmlDeviceGetName(h)
        name = name.decode() if isinstance(name, bytes) else name
        return {"name": name, "total": m.total / GIB, "free": m.free / GIB, "used": m.used / GIB}
    except Exception:
        pass
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total,memory.used,memory.free",
                              "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=10).stdout
        name, total, used, free = [x.strip() for x in out.strip().splitlines()[0].split(",")]
        return {"name": name, "total": float(total) / 1024, "free": float(free) / 1024, "used": float(used) / 1024}
    except Exception:
        return None


def ram_mem():
    import psutil
    vm = psutil.virtual_memory()
    return {"total": vm.total / GIB, "free": vm.available / GIB}


def cpu_info():
    import psutil
    return {"logical": psutil.cpu_count(logical=True) or 1, "physical": psutil.cpu_count(logical=False) or 1}


# ---------------------------------------------------------------- LM Studio
class LMStudio:
    def __init__(self, cfg, data_dir):
        self.cfg = cfg
        self.load_record = os.path.join(data_dir, "lmstudio-load.json")
        self.base = cfg.get("baseUrl", "http://localhost:1234/v1").rstrip("/")
        self.root = re.sub(r"/v1$", "", self.base)
        lms = cfg.get("lmsPath") or os.path.join(os.path.expanduser("~"), ".lmstudio", "bin",
                                                 "lms.exe" if os.name == "nt" else "lms")
        self.lms = lms if os.path.exists(lms) else "lms"

    def get(self, path, timeout=5):
        with urllib.request.urlopen(self.root + path, timeout=timeout) as r:
            return json.loads(r.read().decode())

    def post(self, url, body, timeout=60):
        req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"content-type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode())

    def models(self):
        return self.get("/api/v1/models").get("models", [])

    def pick(self, models, role="text"):
        llms = [m for m in models if m.get("type") in ("llm", "vlm")]
        want = self.cfg.get("model", "auto")
        if role == "text" and want and want != "auto":
            return next((m for m in llms if m["key"] == want), None)
        text_match = self.cfg.get("modelMatch") or ""
        tutor_match = self.cfg.get("tutorModelMatch") or ""
        if role == "text":
            match, other = text_match.lower(), tutor_match.lower()
        else:
            match = tutor_match.lower()
            other = (text_match if want == "auto" else want or "").lower()
        ok = lambda m: match in m["key"].lower() if match else not other or other not in m["key"].lower()
        loaded = [m for m in llms if m.get("loaded_instances") and ok(m)]
        if loaded:
            return loaded[0]
        cands = sorted([m for m in llms if ok(m)], key=lambda m: -(m.get("size_bytes") or 0))
        return cands[0] if cands else None

    def run(self, args, timeout=300):
        p = subprocess.run([self.lms] + args, capture_output=True, text=True, encoding="utf-8", errors="replace",
                           timeout=timeout)
        out = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", (p.stdout or "") + (p.stderr or ""))
        if p.returncode != 0:
            raise RuntimeError(f"lms {' '.join(args[:2])}: {out.strip()[-400:]}")
        return out

    def estimate(self, key, gpu, ctx):
        out = self.run(["load", key, "--estimate-only", "--gpu", f"{gpu:.3f}", "-c", str(ctx), "-y"], timeout=60)
        g = re.search(r"GPU Memory:\s*([\d.,]+)\s*GiB", out)
        t = re.search(r"Total Memory:\s*([\d.,]+)\s*GiB", out)
        if not (g and t):
            raise RuntimeError("cannot parse lms estimate: " + out[-300:])
        num = lambda s: float(s.replace(",", "."))
        return num(g.group(1)), num(t.group(1))

    def load(self, key, gpu, ctx):
        # No --ttl: the model lives while the server runs (idle unload, if enabled, is the server's job).
        args = ["load", key, "--gpu", f"{gpu:.3f}", "-c", str(ctx), "-y"]
        t0 = time.time()
        self.run(args, timeout=600)
        with open(self.load_record, "w", encoding="utf-8") as f:
            json.dump({"key": key, "gpu": round(gpu, 3), "context": ctx,
                       "loadedAt": time.strftime("%Y-%m-%dT%H:%M:%S")}, f)
        return time.time() - t0

    def unload(self, key):
        try:
            self.run(["unload", key], timeout=60)
        except Exception as e:
            log(f"  (unload: {e})")

    def speed(self, key):
        """Generation speed, tokens/s. /api/v0 returns stats; otherwise time a streaming request."""
        body = {"model": key, "max_tokens": 160, "temperature": 0.3, "reasoning_effort": "none",
                "messages": [{"role": "user", "content": "In about 100 words, explain why watching films helps to learn English."}]}
        try:
            j = self.post(self.root + "/api/v0/chat/completions", body, timeout=120)
            tps = (j.get("stats") or {}).get("tokens_per_second")
            if tps:
                return float(tps)
        except Exception:
            pass
        t0 = time.time()
        j = self.post(self.base + "/chat/completions", body, timeout=120)
        n = (j.get("usage") or {}).get("completion_tokens") or 1
        return n / max(0.01, time.time() - t0)


def engine_flags():
    """Actual llama.cpp flags LM Studio started the model with (mlock, KV cache type, flash attention)."""
    try:
        import psutil
        for p in psutil.process_iter(["name", "cmdline"]):
            if "llama-server" not in (p.info["name"] or ""):
                continue
            cmd = p.info["cmdline"] or []
            val = lambda flag: cmd[cmd.index(flag) + 1] if flag in cmd and cmd.index(flag) + 1 < len(cmd) else None
            return {
                "loadMode": val("--load-mode"),
                "cacheTypeK": val("--cache-type-k"),
                "cacheTypeV": val("--cache-type-v"),
                "flashAttn": val("--flash-attn"),
                "gpuLayers": val("--n-gpu-layers"),
                "mmproj": "--mmproj" in cmd,
            }
    except Exception:
        pass
    return None


# ---------------------------------------------------------------- Whisper probe
def add_cuda_dll_dirs():
    if os.name != "nt":
        return
    import site
    for root in list(site.getsitepackages()) + [site.getusersitepackages()]:
        for sub in ("cublas", "cudnn", "cuda_nvrtc", "cuda_runtime"):
            d = os.path.join(root, "nvidia", sub, "bin")
            if os.path.isdir(d):
                os.add_dll_directory(d)
                os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")


def whisper_probe(model_name, compute_type, threads):
    """Loads Whisper on the GPU and transcribes a probe file. Returns (model_obj, info)."""
    add_cuda_dll_dirs()
    from faster_whisper import WhisperModel
    from audio_io import load_audio
    import numpy as np
    t0 = time.time()
    try:
        m = WhisperModel(model_name, device="cuda", compute_type=compute_type, cpu_threads=threads)
        device = "cuda"
    except Exception as e:
        log(f"  Whisper на GPU не загрузился ({e}); пробую CPU")
        m = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads)
        device, compute_type = "cpu", "int8"
    load_s = time.time() - t0
    probe = os.path.join(HERE, "test", "audio", "en.mp3")
    if os.path.exists(probe):
        audio = load_audio(probe)
    else:
        audio = (np.random.randn(16000 * 5) * 0.01).astype("float32")
    t0 = time.time()
    segs, info = m.transcribe(audio, beam_size=1, language=None)
    text = " ".join(s.text.strip() for s in segs)
    return m, {"device": device, "compute_type": compute_type, "load_s": round(load_s, 2),
               "transcribe_s": round(time.time() - t0, 2), "audio_s": round(len(audio) / 16000, 1),
               "language": info.language, "text": text[:80]}


def measure_whisper(result, model_name, compute_type, threads):
    log("  пробное распознавание Whisper…")
    before = gpu_mem()["used"]
    model, info = whisper_probe(model_name, compute_type, threads)
    info["vram_gb"] = round(gpu_mem()["used"] - before, 2)
    result["whisper"].update({"device": info["device"], "compute_type": info["compute_type"], "probe": info})
    log(f"  Whisper {model_name} на {info['device']}: загрузка {info['load_s']} с, "
        f"{info['audio_s']} с аудио за {info['transcribe_s']} с, видеопамять {info['vram_gb']} ГБ")
    return model


# ---------------------------------------------------------------- tuning
def hw_signature(gpu, ram, model_key, profile):
    return {"gpu": gpu["name"] if gpu else None, "vram_total": round(gpu["total"], 1) if gpu else 0,
            "ram_total": round(ram["total"]), "model": model_key, "profile": profile}


def find_gpu_ratio(lm, key, ctx, vram_budget, ram_budget):
    """Largest GPU share whose estimated VRAM fits vram_budget and CPU part fits ram_budget (binary search)."""
    g1, total = lm.estimate(key, 1.0, ctx)
    if g1 <= vram_budget:
        return 1.0, g1, total
    lo, hi, best = 0.0, 1.0, None
    for _ in range(7):
        mid = (lo + hi) / 2
        g, total = lm.estimate(key, mid, ctx)
        if g <= vram_budget:
            best, lo = (mid, g, total), mid
        else:
            hi = mid
    if best is None:
        g0, total = lm.estimate(key, 0.0, ctx)
        best = (0.0, g0, total)
    r, g, total = best
    if total - g > ram_budget + 1e-6:
        return None, g, total   # does not fit into RAM budget either
    return round(r, 3), g, total


def tune(args, cfg):
    profile = args.profile or cfg.get("profile", "balance")
    P = PROFILES.get(profile, PROFILES["balance"])
    wcfg = cfg.get("whisper", {})
    lcfg = cfg.get("lmstudio", {})
    cpu = cpu_info()
    threads = max(1, cpu["logical"] // 2)       # Whisper on CPU: at most half the cores
    whisper_model = P["whisper"] if profile == "economy" else wcfg.get("model", P["whisper"])
    compute_type = wcfg.get("computeType", "int8_float16")
    ttl = int(lcfg.get("idleUnloadMinutes", 0) * 60)  # informational: the server unloads, not LM Studio

    lm = LMStudio(lcfg, args.data_dir)
    gpu0, ram0 = gpu_mem(), ram_mem()
    log(f"Железо: GPU {gpu0['name'] if gpu0 else 'нет NVIDIA'}"
        + (f", видеопамять {gpu0['free']:.1f} свободно / {gpu0['total']:.1f} ГБ" if gpu0 else "")
        + f"; ОЗУ {ram0['free']:.1f} свободно / {ram0['total']:.1f} ГБ; CPU {cpu['physical']} ядер / {cpu['logical']} потоков")

    result = {
        "version": 1, "profile": profile, "tunedAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "hardware": {"gpu": gpu0["name"] if gpu0 else None, "vramTotalGb": round(gpu0["total"], 2) if gpu0 else 0,
                     "ramTotalGb": round(ram0["total"], 1), "cpuLogical": cpu["logical"], "cpuPhysical": cpu["physical"]},
        "reserve": {"vramGb": P["reserve_vram"], "ramGb": P["reserve_ram"]},
        "whisper": {"model": whisper_model, "device": "cuda" if gpu0 else "cpu",
                    "compute_type": compute_type if gpu0 else "int8", "cpu_threads": threads},
        "gemma": {"enabled": False},
        "iterations": [],
    }

    # ---- LM Studio model
    model = tutor = None
    try:
        models = lm.models()
        model = lm.pick(models)
        tutor = lm.pick(models, "tutor")
    except Exception as e:
        result["gemma"] = {"enabled": False, "reason": "lmstudio_unreachable", "error": str(e)}
        log(f"LM Studio недоступна ({lm.root}): {e}")
    if model:
        inst = (model.get("loaded_instances") or [None])[0]
        config = (inst or {}).get("config") or {}
        log(f"LM Studio: модель {model['key']} ({(model.get('size_bytes') or 0) / GIB:.1f} ГБ на диске), "
            + (f"загружена, контекст {config.get('context_length')}, flash attention "
               f"{config.get('flash_attention')}" if inst else "не загружена"))
    result["signature"] = hw_signature(gpu0, ram0, model["key"] if model else None, profile)

    if model and tutor and model["key"] == tutor["key"]:
        result["gemma"] = {"enabled": False, "reason": "shared_model", "model": model["key"], "context": 8192}
        if gpu0 and P["gemma"] and not args.whisper_resident:
            measure_whisper(result, whisper_model, compute_type, threads)
        return finish(result, args, whisper_model, compute_type, threads, None)

    if not P["gemma"] or not model:
        if model and not P["gemma"]:
            result["gemma"] = {"enabled": False, "reason": "economy_profile", "model": model["key"]}
            if args.owned_instances is None and model.get("loaded_instances") and lcfg.get("manageLoading", True):
                lm.unload(model["key"])
                log("Профиль «Экономный»: Gemma выгружена.")
        return finish(result, args, whisper_model, compute_type, threads, None)

    key = model["key"]
    tutor_match = (lcfg.get("tutorModelMatch") or "gemma-4-12b").lower()
    other_models = [m for m in models if m["key"] != key and tutor_match in m["key"].lower()]
    # Profile changes can unload only the instances tracked by the server.
    if args.owned_instances is not None:
        owned = set(args.owned_instances)
        instances = [i.get("id") for m in [*other_models, model] for i in m.get("loaded_instances", [])]
        if any(instance not in owned for instance in instances):
            result["gemma"] = {"enabled": False, "reason": "loaded_externally", "model": key}
            return finish(result, args, whisper_model, compute_type, threads, None)
        for instance in instances:
            lm.run(["unload", instance], timeout=60)
    else:
        for candidate in other_models:
            for instance in candidate.get("loaded_instances", []):
                lm.run(["unload", instance.get("id") or candidate["key"]], timeout=60)
        if model.get("loaded_instances"):
            log("Выгружаю Gemma, чтобы измерить свободную память без неё…")
            lm.unload(key)
    if model.get("loaded_instances"):
        time.sleep(2)
    gpu_b, ram_b = gpu_mem(), ram_mem()
    if not gpu_b:
        result["gemma"] = {"enabled": True, "model": key, "gpu": 0.0, "context": P["context"], "note": "нет NVIDIA GPU"}
        return finish(result, args, whisper_model, compute_type, threads, lm)

    whisper_vram = 0.0 if args.whisper_resident else WHISPER_VRAM.get(whisper_model, 1.5)
    whisper_ram = 0.0 if args.whisper_resident else WHISPER_RAM
    ctx = P["context"]
    overhead = 0.0      # real VRAM - LM Studio estimate (calibrated after the first load)
    whisper_obj = None
    ratio = None
    for it in range(1, MAX_ITER + 1):
        vram_budget = gpu_b["free"] - P["reserve_vram"] - whisper_vram - overhead
        ram_budget = min(P["gemma_ram_cap"], ram_b["free"] - P["reserve_ram"] - whisper_ram)
        ratio, est_gpu, est_total = find_gpu_ratio(lm, key, ctx, vram_budget, ram_budget)
        log(f"[{it}] бюджет Gemma: видеопамять {vram_budget:.2f} ГБ, ОЗУ {ram_budget:.2f} ГБ, контекст {ctx} -> "
            + (f"доля GPU {ratio:.3f} (оценка LM Studio: GPU {est_gpu:.2f} ГБ, всего {est_total:.2f} ГБ)"
               if ratio is not None else "не помещается"))
        if ratio is None:
            if ctx > 4096:
                ctx //= 2
                continue
            result["gemma"] = {"enabled": False, "model": key, "reason": "does_not_fit",
                               "note": f"нужно {est_total:.1f} ГБ, в бюджет не помещается"}
            break

        if result["iterations"]:
            lm.unload(key)      # `lms load` of a loaded model would create a second instance
            time.sleep(2)
        before = gpu_mem()["used"]
        ram_before = ram_mem()["free"]
        load_s = lm.load(key, ratio, ctx)
        time.sleep(1.5)
        gemma_real = gpu_mem()["used"] - before
        gemma_ram_real = ram_before - ram_mem()["free"]
        if whisper_obj is None and not args.whisper_resident:
            whisper_obj = measure_whisper(result, whisper_model, compute_type, threads)
        tps = lm.speed(key)
        g, r = gpu_mem(), ram_mem()
        flags = engine_flags()
        step = {"iteration": it, "gpu": ratio, "context": ctx, "load_s": round(load_s, 1),
                "gemma_vram_real": round(gemma_real, 2), "gemma_vram_est": round(est_gpu, 2),
                "gemma_ram_real": round(gemma_ram_real, 2), "gemma_ram_est": round(est_total - est_gpu, 2),
                "tok_s": round(tps, 1), "vram_free": round(g["free"], 2), "ram_free": round(r["free"], 2)}
        result["iterations"].append(step)
        log(f"  Gemma: загрузка {load_s:.1f} с, видеопамять факт {gemma_real:.2f} ГБ (оценка {est_gpu:.2f}), "
            f"ОЗУ факт {gemma_ram_real:.2f} ГБ (оценка {est_total - est_gpu:.2f}), {tps:.1f} ток/с; "
            f"свободно: видеопамять {g['free']:.2f} ГБ, ОЗУ {r['free']:.2f} ГБ")
        if flags:
            log(f"  движок LM Studio: load-mode {flags['loadMode']}, KV-кэш {flags['cacheTypeK']}/{flags['cacheTypeV']}, "
                f"flash-attn {flags['flashAttn']}, слоёв на GPU {flags['gpuLayers']}, mmproj {flags['mmproj']}")

        vram_short = P["reserve_vram"] - g["free"]
        if vram_short > 0.05:
            overhead = max(overhead + vram_short + 0.1, gemma_real - est_gpu)
            log(f"  свободной видеопамяти меньше резерва {P['reserve_vram']} ГБ -> уменьшаю долю GPU")
            continue
        if tps < MIN_TOK_S and ctx > 4096:
            ctx //= 2
            log(f"  медленнее {MIN_TOK_S} ток/с -> уменьшаю контекст до {ctx}")
            continue
        result["gemma"] = {"enabled": True, "model": key, "gpu": ratio, "context": ctx, "ttlSec": ttl,
                           "tokPerSec": round(tps, 1), "vramGb": round(gemma_real, 2),
                           "ramGb": round(max(0.0, gemma_ram_real), 2), "engine": flags,
                           "flashAttention": flags["flashAttn"] if flags else None,
                           "kvCacheQuantization": f"{flags['cacheTypeK']}/{flags['cacheTypeV']}" if flags else None}
        # RAM reserve: a lower GPU share would only move MORE of the model into RAM, so this cannot be tuned
        # away here; the usual cause is LM Studio's "Keep Model in Memory" (mlock) pinning the whole file.
        ram_short = P["reserve_ram"] - r["free"]
        if ram_short > 0.2:
            warn = (f"Свободной ОЗУ {r['free']:.1f} ГБ — меньше резерва {P['reserve_ram']:.0f} ГБ на {ram_short:.1f} ГБ. "
                    f"Gemma занимает {gemma_ram_real:.1f} ГБ ОЗУ при расчётных {est_total - est_gpu:.1f} ГБ.")
            if flags and flags.get("loadMode") and "mlock" in flags["loadMode"]:
                warn += (" Причина: в LM Studio включено «Keep Model in Memory» (mlock) — вся модель закреплена в ОЗУ. "
                         "Выключите его в настройках модели (My Models → шестерёнка → Keep Model in Memory) и нажмите «Пересчитать».")
            result["gemma"]["ramShortGb"] = round(ram_short, 2)
            result.setdefault("warnings", []).append(warn)
            log("  ВНИМАНИЕ: " + warn)
        break
    else:
        last = result["iterations"][-1] if result["iterations"] else {}
        result["gemma"] = {"enabled": bool(last), "model": key, "gpu": last.get("gpu", 0.0), "context": last.get("context", ctx),
                           "ttlSec": ttl, "tokPerSec": last.get("tok_s"), "note": "достигнут лимит итераций"}

    del whisper_obj
    return finish(result, args, whisper_model, compute_type, threads, lm)


def finish(result, args, whisper_model, compute_type, threads, lm):
    time.sleep(1.0)
    g, r = gpu_mem(), ram_mem()
    probe = (result.get("whisper") or {}).get("probe") or {}
    w_need = 0.0 if args.whisper_resident else (probe.get("vram_gb") or WHISPER_VRAM.get(whisper_model, 1.5))
    result["after"] = {
        "vramFreeGb": round(g["free"] - w_need, 2) if g else None,
        "vramUsedGb": round(g["used"] + w_need, 2) if g else None,
        "ramFreeGb": round(r["free"] - (0.0 if args.whisper_resident else WHISPER_RAM), 2),
        "note": "с учётом Whisper, который загрузит сервер" if not args.whisper_resident else "Whisper уже загружен сервером",
    }
    for path in (args.tuned_file, profile_cache(args.data_dir, result["profile"])):
        with open(path, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
    report(result, args.tuned_file)
    return result


def profile_cache(data_dir, profile):
    return os.path.join(data_dir, f"tuned-{profile}.json")


def report(t, tuned_file):
    g = t.get("gemma", {})
    w = t.get("whisper", {})
    a = t.get("after", {})
    log("")
    log(f"=== Итог автонастройки (профиль «{t['profile']}») ===")
    log(f"Whisper : {w.get('model')} на {w.get('device')}, {w.get('compute_type')}, потоков CPU {w.get('cpu_threads')}")
    if g.get("reason") == "shared_model":
        log(f"Gemma   : общая модель {g['model']}, контекст {g['context']}, без автонастройки GPU")
    elif g.get("enabled"):
        log(f"Gemma   : {g.get('model')}, доля GPU {g.get('gpu')}, контекст {g.get('context')}, "
            f"{g.get('tokPerSec')} ток/с, видеопамять {g.get('vramGb')} ГБ, ОЗУ ~{g.get('ramGb')} ГБ, "
            + (f"выгрузка после {int(g.get('ttlSec', 0) / 60)} мин простоя" if g.get('ttlSec') else "без выгрузки по простою"))
        log(f"          flash attention: {g.get('flashAttention')}; квантование KV-кэша: {g.get('kvCacheQuantization')}")
    else:
        log(f"Gemma   : выключена ({g.get('reason') or g.get('note') or ''})")
    log(f"Резерв  : видеопамять {t['reserve']['vramGb']} ГБ, ОЗУ {t['reserve']['ramGb']} ГБ (не занимаются)")
    log(f"Свободно: видеопамять {a.get('vramFreeGb')} ГБ, ОЗУ {a.get('ramFreeGb')} ГБ ({a.get('note')})")
    for w in t.get("warnings", []):
        log(f"ВНИМАНИЕ: {w}")
    log(f"Сохранено в {tuned_file}")


def valid_existing(args, cfg, profile):
    t = None
    for path in (args.tuned_file, profile_cache(args.data_dir, profile)):
        try:
            with open(path, encoding="utf-8") as f:
                cand = json.load(f)
        except Exception:
            continue
        if cand.get("profile") == profile:
            t = cand
            break
    if not t:
        return None
    gpu, ram = gpu_mem(), ram_mem()
    sig = t.get("signature") or {}
    if (gpu["name"] if gpu else None) != sig.get("gpu") or abs((gpu["total"] if gpu else 0) - sig.get("vram_total", 0)) > 0.5:
        return None
    if abs(round(ram["total"]) - sig.get("ram_total", 0)) > 1:
        return None
    # A cached Gemma profile is valid for the same text model and tuning mode.
    gemma = t.get("gemma") or {}
    try:
        lm = LMStudio(cfg.get("lmstudio", {}), args.data_dir)
        models = lm.models()
        if gemma.get("reason") in ("lmstudio_unreachable", "loaded_externally"):
            return None     # LM Studio is up now: tune again
        text = lm.pick(models)
        tutor = lm.pick(models, "tutor")
        shared = bool(text and tutor and text["key"] == tutor["key"])
        if text and (text["key"] != gemma.get("model") or shared != (gemma.get("reason") == "shared_model")):
            return None
    except Exception:
        pass
    return t


def main():
    ap = argparse.ArgumentParser()
    # Standalone invocations use the same profile layout as the server.
    data_override = os.environ.get("ST_DATA_DIR")
    profile_dir = os.path.abspath(data_override) if data_override else HERE
    ap.add_argument("--data-dir", default=profile_dir if data_override else os.path.join(HERE, "data"))
    ap.add_argument("--settings-file", default=os.path.join(profile_dir, "settings.json"))
    ap.add_argument("--tuned-file", default=os.path.join(profile_dir, "tuned.json"))
    ap.add_argument("--profile", choices=list(PROFILES))
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--quick", action="store_true", help="only validate tuned.json, never load models")
    ap.add_argument("--whisper-resident", action="store_true")
    ap.add_argument("--owned-instances", type=json.loads, help="limit profile-change unloads to server-owned instance IDs")
    ap.add_argument("--json", action="store_true", help="print the result as the last JSON line")
    args = ap.parse_args()
    lower_priority()
    os.makedirs(args.data_dir, exist_ok=True)
    cfg = load_config(args.settings_file)
    profile = args.profile or cfg.get("profile", "balance")

    t = None if args.force else valid_existing(args, cfg, profile)
    if t:
        g, r = gpu_mem(), ram_mem()
        t["current"] = {"vramFreeGb": round(g["free"], 2) if g else None, "ramFreeGb": round(r["free"], 2)}
        log(f"tuned.json актуален (настроено {t.get('tunedAt')}), повторный подбор не нужен.")
        with open(args.tuned_file, "w", encoding="utf-8") as f:
            json.dump(t, f, ensure_ascii=False, indent=2)
        report(t, args.tuned_file)
    elif args.quick:
        log("tuned.json отсутствует или устарел — нужна автонастройка.")
        t = {"needsTuning": True, "profile": profile}
    else:
        t = tune(args, cfg)
    if args.json:
        print("@@RESULT " + json.dumps(t, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
