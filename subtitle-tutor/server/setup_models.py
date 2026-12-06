"""Helper for install.ps1: download Whisper models and check that Whisper runs on the GPU.

  python setup_models.py download large-v3-turbo small
  python setup_models.py check-gpu            # prints "cuda" or "cpu: <reason>"
  python setup_models.py wordfreq en ru       # word frequency lists for level estimation
"""
import os
import site
import sys

sys.stdout.reconfigure(encoding="utf-8")


def add_cuda_dll_dirs():
    if os.name != "nt":
        return
    for root in list(site.getsitepackages()) + [site.getusersitepackages()]:
        for sub in ("cublas", "cudnn", "cuda_nvrtc", "cuda_runtime"):
            d = os.path.join(root, "nvidia", sub, "bin")
            if os.path.isdir(d):
                os.add_dll_directory(d)
                os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")


def download(names):
    from faster_whisper import download_model
    for name in names:
        path = download_model(name)
        print(f"    {name} -> {path}")


def check_gpu():
    add_cuda_dll_dirs()
    import numpy as np
    from faster_whisper import WhisperModel
    try:
        m = WhisperModel("large-v3-turbo", device="cuda", compute_type="int8_float16")
        segments, _ = m.transcribe(np.zeros(16000, dtype="float32"))
        list(segments)
        print("cuda")
    except Exception as e:
        print(f"cpu: {e}")


def export_wordfreq(langs, n=40000):
    """Word frequency lists for level estimation: models/wordfreq-<lang>.json = {"word": zipf, ...}."""
    import json
    from wordfreq import top_n_list, zipf_frequency
    out_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models")
    os.makedirs(out_dir, exist_ok=True)
    for lang in langs:
        words = {}
        for w in top_n_list(lang, n):
            if w.isalpha() or ("'" in w and w.replace("'", "").isalpha()):
                words[w] = round(zipf_frequency(w, lang), 2)
        path = os.path.join(out_dir, f"wordfreq-{lang}.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(words, f, ensure_ascii=False, separators=(",", ":"))
        print(f"    {lang}: {len(words)} words -> {path}")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "download":
        download(sys.argv[2:] or ["large-v3-turbo", "small"])
    elif cmd == "check-gpu":
        check_gpu()
    elif cmd == "wordfreq":
        export_wordfreq(sys.argv[2:] or ["en", "ru"])
    else:
        print(__doc__)
        sys.exit(1)
