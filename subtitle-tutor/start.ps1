# Subtitle Tutor — запуск сервера (вызывается из start.bat или install.ps1)
$Host.UI.RawUI.WindowTitle = "Subtitle Tutor server"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Server = Join-Path $Root "server"

function Stop-WithMessage($text) {
    Write-Host "[!] $text" -ForegroundColor Yellow
    Read-Host "Нажмите Enter, чтобы закрыть окно" | Out-Null
    exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Stop-WithMessage "Node.js не найден. Установите LTS (winget install OpenJS.NodeJS.LTS) и запустите install.ps1."
}
if (-not (Test-Path (Join-Path $Server "node_modules"))) {
    Stop-WithMessage "Зависимости не установлены. Запустите: powershell -ExecutionPolicy Bypass -File install.ps1"
}

Set-Location $Server
# server.js and its Python workers lower their own priority to "below normal"
& node server.js
if ($LASTEXITCODE -ne 0) {
    Stop-WithMessage "Сервер завершился с кодом $LASTEXITCODE. Подробности выше и в server\logs."
}
