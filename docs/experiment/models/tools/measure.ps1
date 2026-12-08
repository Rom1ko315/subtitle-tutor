param([string]$Label = 'snapshot')
$ErrorActionPreference = 'SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$procs = Get-CimInstance Win32_Process -Filter "Name='llama-server.exe' OR Name='python.exe' OR Name='node.exe'"
$llama = $procs | Where-Object Name -eq 'llama-server.exe'
$whisper = $procs | Where-Object { $_.CommandLine -match 'whisper_worker' }
$node = $procs | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'server\.js' }
$gpu = (Get-Counter '\GPU Process Memory(*)\Dedicated Usage','\GPU Process Memory(*)\Shared Usage').CounterSamples
function GpuOf($ids, $kind) {
  $sum = 0
  foreach ($id in $ids) { $gpu | Where-Object { $_.InstanceName -like "pid_$($id)_*" -and $_.Path -like "*$kind*" } | ForEach-Object { $sum += $_.CookedValue } }
  [math]::Round($sum / 1GB, 2)
}
$loadMode = $null
if ($llama) { $c = [string]$llama[0].CommandLine; if ($c -match '--load-mode\s+(\S+)') { $loadMode = $Matches[1] } else { $loadMode = '(no --load-mode flag)' } }
$smi = (nvidia-smi --query-gpu=memory.used,memory.free --format=csv,noheader,nounits) -split ','
[pscustomobject]@{
  label = $Label
  freeRamGb = [math]::Round($os.FreePhysicalMemory / 1MB, 2)
  llamaPrivGb = [math]::Round((($llama | Measure-Object PrivatePageCount -Sum).Sum) / 1GB, 2)
  llamaWsGb = [math]::Round((($llama | Measure-Object WorkingSetSize -Sum).Sum) / 1GB, 2)
  llamaGpuDedicatedGb = GpuOf $llama.ProcessId 'dedicated'
  llamaGpuSharedGb = GpuOf $llama.ProcessId 'shared'
  whisperPrivGb = [math]::Round((($whisper | Measure-Object PrivatePageCount -Sum).Sum) / 1GB, 2)
  whisperGpuDedicatedGb = GpuOf $whisper.ProcessId 'dedicated'
  nodePrivGb = [math]::Round((($node | Measure-Object PrivatePageCount -Sum).Sum) / 1GB, 2)
  vramUsedGb = [math]::Round([double]$smi[0] / 1024, 2)
  vramFreeGb = [math]::Round([double]$smi[1] / 1024, 2)
  loadMode = $loadMode
} | ConvertTo-Json -Compress
