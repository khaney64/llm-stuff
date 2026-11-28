# Setup D (SQv2-20, fp8 KV, DFlash 2) at 160K context: stop llama-swap, serve inkling.json with --max-context 163840 on
# 8090, strata_bench --long and needles up to 150k, stop, start llama-swap again.
$ErrorActionPreference = "Continue"
$T      = "C:\development\ai\Strata\terminal"
$Py     = "$T\.venv\Scripts\python.exe"
$Manage = "C:\development\ai\llm-stuff\llama-swap\windows\manage.ps1"
$Out    = "C:\development\ai\llm-stuff\bench\results\inkling-sqv2-20-160k-2026-11-28"
$env:PYTHONUTF8 = 1
$env:STRATA_COMPONENTS_DIR = "$T\engine-feed"

Write-Host "=== stop llama-swap $(Get-Date -Format HH:mm:ss)"
& $Manage stop 2>&1 | Out-Host
Start-Sleep 10

New-Item -ItemType Directory -Force $Out | Out-Null
$c = Get-Content C:\development\ai\Strata-data\inkling.json -Raw | ConvertFrom-Json
$i = [array]::IndexOf($c.args, "--max-context")
$c.args[$i + 1] = "163840"
$c.log  = "$Out\engine.log"
$c.port = 8090
$c.PSObject.Properties.Remove("allowed_hosts")
$c | ConvertTo-Json -Depth 10 | Set-Content -Encoding utf8NoBOM "$Out\run-config.json"
Copy-Item $PSCommandPath "$Out\"

Write-Host "=== serve $(Get-Date -Format HH:mm:ss)"
$srv = Start-Process -FilePath $Py -PassThru -WindowStyle Hidden `
    -ArgumentList "$T\strata.py", "serve", "--profile", "$Out\run-config.json", "--host", "127.0.0.1", "--port", "8090", "--shutdown-timeout", "30" `
    -RedirectStandardOutput "$Out\serve.out.log" -RedirectStandardError "$Out\serve.err.log"
$ready = $false
for ($n = 0; $n -lt 120; $n++) {
    Start-Sleep 5
    try { Invoke-RestMethod http://127.0.0.1:8090/v1/models -TimeoutSec 5 | Out-Null; $ready = $true; break } catch { }
    if ($srv.HasExited) { break }
}
if ($ready) {
    Select-String "$Out\engine.log" -Pattern 'engine started|Auto Host KV|InkDFlash2\]|prefill chunk|free after load' |
        ForEach-Object { Write-Host $_.Line.Substring(0, [Math]::Min(300, $_.Line.Length)) }
    Push-Location $T
    Write-Host "=== bench $(Get-Date -Format HH:mm:ss)"
    & $Py tools\strata_bench.py --url http://127.0.0.1:8090 --long --out "$Out\bench" *> "$Out\bench.log"
    Write-Host "=== needles $(Get-Date -Format HH:mm:ss)"
    & $Py tools\needle_bench.py --url http://127.0.0.1:8090 --lengths 32k,64k,120k,150k --depths 10,50,90 `
        --timeout 1200 --out "$Out\needles.json" *> "$Out\needles.log"
    Pop-Location
} else {
    Write-Host "server not ready, see $Out"
}
& "C:\Windows\System32\taskkill.exe" /T /F /PID $srv.Id 2>&1 | Out-Null
Start-Sleep 10

Write-Host "=== start llama-swap $(Get-Date -Format HH:mm:ss)"
& $Manage start 2>&1 | Out-Host
Write-Host "done $(Get-Date -Format HH:mm:ss)"
