# Subtitle Tutor — установка (Windows 11, PowerShell 5.1+)
# Запуск:  powershell -ExecutionPolicy Bypass -File install.ps1
#   -SkipModels   не скачивать модели Whisper
#   -SkipPiper    не скачивать офлайн-голоса Piper
#   -Python <exe> использовать конкретный Python (по умолчанию: python из PATH)
param(
    [switch]$SkipModels,
    [switch]$SkipPiper,
    [string]$Python = ""
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Server = Join-Path $Root "server"
$Venv = Join-Path $Server ".venv"
$VenvPy = Join-Path $Venv "Scripts\python.exe"
$warnings = New-Object System.Collections.Generic.List[string]

function Step($t) { Write-Host ""; Write-Host "==> $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "    [OK] $t" -ForegroundColor Green }
function Warn($t) { Write-Host "    [!]  $t" -ForegroundColor Yellow; $warnings.Add($t) | Out-Null }
function Fail($t) { Write-Host "    [X]  $t" -ForegroundColor Red; exit 1 }

# ---------------------------------------------------------------- Node.js
Step "Node.js и npm"
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail "Node.js не найден. Установите LTS: winget install OpenJS.NodeJS.LTS" }
$nodeVer = (& node --version).TrimStart("v")
if ([int]($nodeVer.Split(".")[0]) -lt 18) { Fail "Нужен Node.js 18+, найден $nodeVer" }
Ok "Node.js $nodeVer"
Push-Location $Server
try {
    & npm install --no-fund --no-audit --loglevel=error
    if ($LASTEXITCODE -ne 0) { Fail "npm install завершился с ошибкой" }
    Ok "npm-зависимости установлены"
} finally { Pop-Location }

# ---------------------------------------------------------------- Python
Step "Python и виртуальное окружение"
if (-not $Python) {
    $cmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $cmd) { Fail "Python не найден. Установите 3.10+: winget install Python.Python.3.12" }
    $Python = $cmd.Source
}
$pyVer = & $Python -c "import sys; print('%d.%d' % sys.version_info[:2])"
$maj, $min = $pyVer.Split(".")
if ([int]$maj -lt 3 -or ([int]$maj -eq 3 -and [int]$min -lt 9)) { Fail "Нужен Python 3.9+, найден $pyVer" }
Ok "Python $pyVer ($Python)"
if (-not (Test-Path $VenvPy)) {
    & $Python -m venv $Venv
    if ($LASTEXITCODE -ne 0) { Fail "Не удалось создать venv" }
}
Ok "venv: $Venv"
& $VenvPy -m pip install --upgrade pip --quiet --disable-pip-version-check
Write-Host "    Установка faster-whisper, edge-tts, piper-tts, CUDA-библиотек (cuBLAS, cuDNN ~1.5 ГБ)..."
& $VenvPy -m pip install -r (Join-Path $Server "requirements.txt") --disable-pip-version-check
if ($LASTEXITCODE -ne 0) { Fail "pip install завершился с ошибкой" }
Ok "Python-зависимости установлены"

# ---------------------------------------------------------------- GPU
Step "Видеокарта NVIDIA"
$smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($smi) {
    $gpu = & nvidia-smi --query-gpu=name,memory.total,memory.free,driver_version --format=csv,noheader
    Ok "GPU: $gpu"
    $cuda = & $VenvPy -c "import ctranslate2; print(ctranslate2.get_cuda_device_count())"
    if ([int]$cuda -gt 0) { Ok "CTranslate2 видит CUDA-устройств: $cuda" } else { Warn "CTranslate2 не видит CUDA — Whisper будет работать на CPU (медленнее)" }
} else {
    Warn "nvidia-smi не найден: Whisper будет работать на CPU, автонастройка без GPU"
}

# ---------------------------------------------------------------- Whisper models
if (-not $SkipModels) {
    Step "Модели Whisper (large-v3-turbo ~1.6 ГБ, small ~0.5 ГБ для экономного режима)"
    $setup = Join-Path $Server "setup_models.py"
    & $VenvPy $setup download large-v3-turbo small
    if ($LASTEXITCODE -ne 0) { Fail "Не удалось скачать модели Whisper (нужен интернет)" }
    Ok "Модели Whisper скачаны"

    Step "Проверка Whisper на GPU"
    $res = & $VenvPy $setup check-gpu | Select-Object -Last 1
    if ($res -eq "cuda") { Ok "Whisper large-v3-turbo работает на GPU (int8_float16)" } else { Warn "Whisper на GPU не запустился ($res) — будет CPU" }
}

# ---------------------------------------------------------------- word frequencies (level of words, "new for you")
Step "Частотные словари EN/RU (уровень слов для подсветки и оценки видео)"
& $VenvPy (Join-Path $Server "setup_models.py") wordfreq en ru
if ($LASTEXITCODE -eq 0) { Ok "Частотные словари готовы" } else { Warn "Частотные словари не созданы — подсветка новых слов и оценка видео будут недоступны" }

# ---------------------------------------------------------------- Piper voices (offline fallback)
if (-not $SkipPiper) {
    Step "Офлайн-голоса Piper (запасной TTS, ~130 МБ)"
    $pdir = Join-Path $Server "models\piper"
    New-Item -ItemType Directory -Force $pdir | Out-Null
    $voices = @(
        @{ n = "ru_RU-irina-medium"; p = "ru/ru_RU/irina/medium" },
        @{ n = "en_US-lessac-medium"; p = "en/en_US/lessac/medium" }
    )
    foreach ($v in $voices) {
        foreach ($ext in @(".onnx", ".onnx.json")) {
            $dst = Join-Path $pdir ($v.n + $ext)
            if (-not (Test-Path $dst)) {
                $url = "https://huggingface.co/rhasspy/piper-voices/resolve/main/$($v.p)/$($v.n)$ext"
                try { Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $dst } catch { Warn "Не скачан $($v.n)$ext : $_" }
            }
        }
    }
    Ok "Piper: $(Get-ChildItem $pdir -Filter *.onnx | ForEach-Object Name)"
}

# ---------------------------------------------------------------- ffmpeg (local video files)
Step "ffmpeg (локальные видеофайлы: AC3/DTS -> AAC, MKV/AVI, субтитры из MKV, фоновое распознавание)"
function Find-Ffmpeg {
    $c = Get-Command ffmpeg -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
    $links = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links\ffmpeg.exe"
    if (Test-Path $links) { return $links }
    return $null
}
$ff = Find-Ffmpeg
if (-not $ff -and (Get-Command winget -ErrorAction SilentlyContinue)) {
    Write-Host "    ffmpeg не найден — устанавливаю: winget install Gyan.FFmpeg"
    winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
    $ff = Find-Ffmpeg
}
if ($ff) {
    Ok "ffmpeg: $ff ($(& $ff -hide_banner -version | Select-Object -First 1))"
    $probe = Join-Path (Split-Path $ff) "ffprobe.exe"
    if (-not (Test-Path $probe) -and -not (Get-Command ffprobe -ErrorAction SilentlyContinue)) { Warn "ffprobe не найден рядом с ffmpeg" }
    & $ff -hide_banner -v quiet -f lavfi -i "color=c=black:s=256x256:r=10:d=0.5" -c:v h264_nvenc -f null - 2>$null
    if ($LASTEXITCODE -eq 0) { Ok "NVENC работает (перекодирование видео AVI/MPEG-4 на GPU)" }
    else { Warn "NVENC недоступен (нужен драйвер NVIDIA 610+ для этой сборки ffmpeg) — видео AVI/MPEG-4 будет перекодироваться на CPU (libx264)" }
} else {
    Warn "ffmpeg не установлен (winget install Gyan.FFmpeg или https://www.gyan.dev/ffmpeg/builds/). Без него локальные файлы играют только в форматах, которые Chrome понимает сам."
}

# ---------------------------------------------------------------- Claude Code CLI
Step "Claude Code CLI"
$claude = Get-Command claude -ErrorAction SilentlyContinue
if ($claude) { Ok "claude: $(& claude --version)" } else { Warn "claude не найден в PATH. Установите Claude Code и выполните 'claude' для входа. Без него разговор будет вести Gemma." }

# ---------------------------------------------------------------- LM Studio
Step "LM Studio"
$lms = Join-Path $env:USERPROFILE ".lmstudio\bin\lms.exe"
if (Test-Path $lms) { Ok "lms CLI: $lms" } else { Warn "lms CLI не найден — запустите LM Studio хотя бы раз" }
try {
    $models = (Invoke-WebRequest -UseBasicParsing -Uri "http://localhost:1234/v1/models" -TimeoutSec 5).Content | ConvertFrom-Json
    Ok "LM Studio API доступен, моделей: $($models.data.Count) ($((($models.data | ForEach-Object id) -join ', ')))"
} catch {
    Warn "LM Studio API (http://localhost:1234/v1) недоступен. Запустите LM Studio и сервер: lms server start"
}

# ---------------------------------------------------------------- done
Step "Готово"
if ($warnings.Count) { Write-Host "Предупреждения:" -ForegroundColor Yellow; $warnings | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow } }
Write-Host ""
Write-Host "Дальше:" -ForegroundColor Cyan
Write-Host "  - сервер запускается файлом start.bat (первый запуск выполнит автонастройку ресурсов)"
Write-Host "  - расширение: chrome://extensions -> Режим разработчика -> Загрузить распакованное -> папка extension"
Write-Host "  - подробности в README.md"
Write-Host ""
$answer = ""
try { $answer = Read-Host "Запустить сервер сейчас? [Д/н]" } catch {}
if ($answer -notmatch '^\s*(н|n|нет|no)\s*$') {
    Start-Process -FilePath (Join-Path $Root "start.bat") -WorkingDirectory $Root
    Ok "Сервер запускается в отдельном окне «Subtitle Tutor server»"
}
