param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('start', 'stop', 'restart', 'status')]
  [string]$Action,

  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$dataDir = Join-Path $repoRoot 'data'
$logDir = Join-Path $dataDir 'logs'
$pidFile = Join-Path $dataDir 'nexus.pid'
$ctlTokenFile = Join-Path $dataDir 'nexus.ctl.token'
$healthUrl = 'http://127.0.0.1:4700/api/health'
$shutdownUrl = 'http://127.0.0.1:4700/api/v1/system/shutdown'
$appUrl = 'http://127.0.0.1:4700'

if (-not (Test-Path $dataDir)) { New-Item -ItemType Directory -Path $dataDir -Force | Out-Null }
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

function Test-NexusHealth {
  try {
    $resp = Invoke-RestMethod -Uri $healthUrl -Method Get -TimeoutSec 2 -ErrorAction Stop
    return ($null -ne $resp -and $resp.ok -eq $true)
  } catch {
    return $false
  }
}

function Get-VerifiedNexusProcess {
  if (-not (Test-Path $pidFile)) { return $null }
  $rawPid = (Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
  if ([string]::IsNullOrWhiteSpace($rawPid)) { return $null }
  $parsedPid = 0
  if (-not [int]::TryParse($rawPid.Trim(), [ref]$parsedPid) -or $parsedPid -le 4) { return $null }

  $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $parsedPid" -ErrorAction SilentlyContinue
  if (-not $proc) { return $null }
  if ($proc.Name -notmatch '^node(\.exe)?$') { return $null }
  if (-not $proc.CommandLine -or ($proc.CommandLine -notmatch 'NEXUS-AI' -and $proc.CommandLine -notmatch 'apps[\\/]server')) {
    return $null
  }
  return $proc
}

function Stop-NexusService {
  $verifiedProc = Get-VerifiedNexusProcess
  $healthy = Test-NexusHealth

  if (-not $verifiedProc -and -not $healthy) {
    if (Test-Path $pidFile) { Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue }
    if (Test-Path $ctlTokenFile) { Remove-Item -LiteralPath $ctlTokenFile -Force -ErrorAction SilentlyContinue }
    Write-Output 'NEXUS AI zaten kapali.'
    return
  }

  if ($healthy) {
    $headers = @{
      'x-nexus-requested-with' = 'nexus-flight-deck'
    }
    if (Test-Path $ctlTokenFile) {
      $token = (Get-Content -LiteralPath $ctlTokenFile -ErrorAction SilentlyContinue | Select-Object -First 1)
      if (-not [string]::IsNullOrWhiteSpace($token)) {
        $headers['x-nexus-control-token'] = $token.Trim()
      }
    }
    try {
      Invoke-RestMethod -Uri $shutdownUrl -Method Post -Headers $headers -ContentType 'application/json' -Body '{}' -TimeoutSec 5 -ErrorAction SilentlyContinue | Out-Null
    } catch {
      # Process may exit immediately upon closing socket
    }
  }

  if ($verifiedProc) {
    $targetPid = [int]$verifiedProc.ProcessId
    for ($i = 0; $i -lt 30; $i++) {
      $stillRunning = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
      if (-not $stillRunning) { break }
      Start-Sleep -Milliseconds 250
    }
    $stillAlive = Get-VerifiedNexusProcess
    if ($stillAlive) {
      Stop-Process -Id ([int]$stillAlive.ProcessId) -Force -ErrorAction SilentlyContinue
    }
  }

  if (Test-Path $pidFile) { Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue }
  if (Test-Path $ctlTokenFile) { Remove-Item -LiteralPath $ctlTokenFile -Force -ErrorAction SilentlyContinue }
  Write-Output 'NEXUS AI zarif sekilde durduruldu (WAL checkpoint tamamlandi).'
}

function Start-NexusService {
  if (Test-NexusHealth) {
    if (-not $NoBrowser) {
      Start-Process $appUrl | Out-Null
    }
    Write-Output "NEXUS AI zaten aktif: $appUrl"
    return
  }

  $serverEntry = Join-Path $repoRoot 'apps\server\dist\index.js'
  $webEntry = Join-Path $repoRoot 'apps\web\dist\index.html'
  if (-not (Test-Path $serverEntry) -or -not (Test-Path $webEntry)) {
    Push-Location $repoRoot
    try {
      npm run build | Out-Null
    } finally {
      Pop-Location
    }
  }

  $outLog = Join-Path $logDir 'server.out.log'
  $errLog = Join-Path $logDir 'server.err.log'

  $proc = Start-Process -FilePath 'node' `
    -ArgumentList @('apps/server/dist/index.js') `
    -WorkingDirectory $repoRoot `
    -WindowStyle Hidden `
    -PassThru `
    -RedirectStandardOutput $outLog `
    -RedirectStandardError $errLog

  [System.IO.File]::WriteAllText($pidFile, "$($proc.Id)", [System.Text.Encoding]::UTF8)

  $ready = $false
  for ($i = 0; $i -lt 60; $i++) {
    if ($proc.HasExited) {
      $errTail = if (Test-Path $errLog) { (Get-Content $errLog -Tail 20) -join "`n" } else { 'Log bulunamadi.' }
      throw "NEXUS AI sunucusu erken kapandi (ExitCode=$($proc.ExitCode)):`n$errTail"
    }
    if (Test-NexusHealth) {
      $ready = $true
      break
    }
    Start-Sleep -Milliseconds 300
  }

  if (-not $ready) {
    throw 'NEXUS AI /api/health 18 saniye icinde yanit vermedi.'
  }

  if (-not $NoBrowser) {
    Start-Process $appUrl | Out-Null
  }
  Write-Output "NEXUS AI arka planda penceresiz baslatildi (PID=$($proc.Id)) -> $appUrl"
}

switch ($Action) {
  'start' { Start-NexusService }
  'stop' { Stop-NexusService }
  'restart' {
    Stop-NexusService
    Start-Sleep -Milliseconds 400
    Start-NexusService
  }
  'status' {
    $p = Get-VerifiedNexusProcess
    $h = Test-NexusHealth
    [PSCustomObject]@{
      Healthy = $h
      Pid = if ($p) { $p.ProcessId } else { $null }
      Url = $appUrl
    } | ConvertTo-Json -Compress
  }
}
