# Daily Hit Counter crawl, run by the Windows scheduled task "Hit Counter daily crawl".
# Each run adds a snapshot to data\snapshots.sqlite and rewrites web\data\dashboard.json.
# Runs at 7:00 and at each logon; a crawl that already succeeded today is not repeated (use -Force).
param([switch]$Force)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$logs = Join-Path $root 'data\logs'
New-Item -ItemType Directory -Force $logs | Out-Null
$log = Join-Path $logs ("crawl-{0:yyyy-MM-dd}.log" -f (Get-Date))

if (-not $Force -and (Test-Path $log) -and (Select-String -Path $log -Pattern 'exit 0$' -Quiet)) {
    "=== $(Get-Date -Format s) skipped: today's crawl already succeeded" | Out-File $log -Append -Encoding utf8
    exit 0
}

$python = (Get-Command python -ErrorAction SilentlyContinue).Source
if (-not $python) { $python = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313\python.exe' }

$env:PYTHONIOENCODING = 'utf-8'
Set-Location $root
"=== start $(Get-Date -Format s)" | Out-File $log -Append -Encoding utf8
# cmd does the redirect so the log stays UTF-8 (PowerShell 5.1 would write UTF-16).
cmd /c "`"$python`" -m crawler.run >> `"$log`" 2>&1"
$code = $LASTEXITCODE
"=== end $(Get-Date -Format s), exit $code" | Out-File $log -Append -Encoding utf8

# Publish to GitHub Pages after a good crawl, once switched on (create data\publish-pages.on; see publish_pages.ps1).
if ($code -eq 0 -and (Test-Path (Join-Path $root 'data\publish-pages.on'))) {
    try { & (Join-Path $PSScriptRoot 'publish_pages.ps1') 2>&1 | Out-File $log -Append -Encoding utf8 }
    catch { "=== publish failed: $($_.Exception.Message)" | Out-File $log -Append -Encoding utf8 }
}

# Keep 30 days of logs.
Get-ChildItem $logs -Filter 'crawl-*.log' | Where-Object LastWriteTime -lt (Get-Date).AddDays(-30) | Remove-Item -Force
exit $code
