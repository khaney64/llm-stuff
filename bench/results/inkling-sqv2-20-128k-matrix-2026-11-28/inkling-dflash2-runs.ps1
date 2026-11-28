# Runs B and D of the matrix with DFlash 2: the run configs of A (fp16) and C (fp8) as strata launch wrote them, with the
# "--draft off" that launch carries over removed and "drafting": "dflash2", started with `strata.py serve` (as llama-swap does).
$ErrorActionPreference = "Continue"
$T  = "C:\development\ai\Strata\terminal"
$Py = "$T\.venv\Scripts\python.exe"
$Root = "C:\development\ai\llm-stuff\bench\results\inkling-sqv2-20-128k-matrix-2026-11-28"
$env:PYTHONUTF8 = 1
$env:STRATA_COMPONENTS_DIR = "$T\engine-feed"

$runs = @(
    @{ name = "B-dflash2-fp16"; base = "A-draftoff-fp16" },
    @{ name = "D-dflash2-fp8";  base = "C-draftoff-fp8" }
)
foreach ($r in $runs) {
    $Out = "$Root\$($r.name)"
    Remove-Item -Recurse -Force $Out -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force $Out | Out-Null
    Write-Host "=== $($r.name) $(Get-Date -Format HH:mm:ss)"

    $c = Get-Content "$Root\$($r.base)\run-config.json" -Raw | ConvertFrom-Json
    $a = [System.Collections.Generic.List[string]]::new()
    for ($i = 0; $i -lt $c.args.Count; $i++) {
        if ($c.args[$i] -eq "--draft") { $i++; continue }
        $a.Add([string]$c.args[$i])
    }
    $c.args = $a.ToArray()
    $c.drafting = "dflash2"
    $c.log = "$Out\engine.log"
    $c.port = 8090
    foreach ($k in "drafting_probe", "args_written", "args_derived") { $c.PSObject.Properties.Remove($k) }
    $c | ConvertTo-Json -Depth 10 | Set-Content -Encoding utf8NoBOM "$Out\run-config.json"

    $srv = Start-Process -FilePath $Py -PassThru -WindowStyle Hidden `
        -ArgumentList "$T\strata.py", "serve", "--profile", "$Out\run-config.json", "--host", "127.0.0.1", "--port", "8090", "--shutdown-timeout", "30" `
        -RedirectStandardOutput "$Out\serve.out.log" -RedirectStandardError "$Out\serve.err.log"
    $ready = $false
    for ($i = 0; $i -lt 120; $i++) {
        Start-Sleep 5
        try { Invoke-RestMethod http://127.0.0.1:8090/v1/models -TimeoutSec 5 | Out-Null; $ready = $true; break } catch { }
        if ($srv.HasExited) { break }
    }
    if (-not $ready) { Write-Host "server not ready, see $Out"; & "C:\Windows\System32\taskkill.exe" /T /F /PID $srv.Id 2>&1 | Out-Null; continue }

    $started = (Select-String "$Out\engine.log" -Pattern 'engine started' | Select-Object -Last 1).Line
    Write-Host "engine: $($started -replace '.*strata-inkling.exe', '')"
    Select-String "$Out\engine.log" -Pattern '(?i)Auto Host KV|dflash|draft' | Select-Object -First 6 | ForEach-Object { Write-Host $_.Line }

    Push-Location $T
    & $Py tools\strata_bench.py --url http://127.0.0.1:8090 --long --out "$Out\bench" *> "$Out\bench.log"
    & $Py tools\needle_bench.py --url http://127.0.0.1:8090 --lengths 32k,64k,120k --depths 10,50,90 `
        --timeout 900 --out "$Out\needles.json" *> "$Out\needles.log"
    Pop-Location
    & "C:\Windows\System32\taskkill.exe" /T /F /PID $srv.Id 2>&1 | Out-Null
    Start-Sleep 5
    Write-Host "=== $($r.name) done $(Get-Date -Format HH:mm:ss)"
}
Write-Host "dflash2 runs done $(Get-Date -Format HH:mm:ss)"

