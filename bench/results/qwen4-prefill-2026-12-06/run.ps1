# Qwen4-35B-A3B UD-IQ4_XS on Strata (qwen4-35b-st, engine strata-q4-lite 0.1.75.1): oa_bench.py prefill suite
# (8K/32K/60K needle), three repetitions, to compare with the 2026-12-04 llama.cpp and Strata 0.1.74 numbers
# (model-test-report-2026-12-04-qwen4-strata.md section 2). Same setup as qwen4-strata-vs-llamacpp-2026-12-04\run.ps1.
# Admin PowerShell. Stops llama-swap, runs a standalone server on :8082, restarts llama-swap.
$ErrorActionPreference = "Stop"
$Out    = $PSScriptRoot
$T      = "C:\development\ai\Strata\terminal"
$Py     = "$T\.venv\Scripts\python.exe"
$SysPy  = "C:\Python312\python.exe"
$Bench  = "C:\development\ai\llm-stuff\bench"
$Manage = "C:\development\ai\llm-stuff\llama-swap\windows\manage.ps1"
$Base   = "http://127.0.0.1:8082"
$env:PYTHONUTF8 = 1
$env:STRATA_COMPONENTS_DIR = "$T\engine-feed"

$p = Get-Content C:\development\ai\Strata-data\qwen4-35b-st.json -Raw | ConvertFrom-Json
$p.log = "$Out\qwen4-35b-st.engine.log"
$p | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8NoBOM "$Out\qwen4-35b-st.json"

& $Manage stop
Start-Sleep 5

$proc = $null
try {
    "=== server start $(Get-Date -Format HH:mm:ss)"
    $proc = Start-Process -FilePath $Py -PassThru -NoNewWindow `
        -ArgumentList "$T\strata.py", "serve", "--profile", "$Out\qwen4-35b-st.json", "--host", "127.0.0.1", "--port", "8082" `
        -RedirectStandardOutput "$Out\server.out.log" -RedirectStandardError "$Out\server.err.log"
    $ready = $false
    for ($i = 0; $i -lt 180; $i++) {
        Start-Sleep 2
        try { Invoke-RestMethod "$Base/v1/models" -TimeoutSec 5 | Out-Null; $ready = $true; break } catch {}
        if ($proc.HasExited) { throw "server exited ($($proc.ExitCode))" }
    }
    if (-not $ready) { throw "server not ready after 6 min" }
    foreach ($r in 1..3) {
        "=== r$r $(Get-Date -Format HH:mm:ss)"
        & $SysPy "$Bench\oa_bench.py" $Base qwen4-35b-st "qwen4-35b-st-r$r" "$Out\qwen4-35b-st-r$r-oa.json" --suites prefill *> "$Out\qwen4-35b-st-r$r-oa.log"
        Get-Content "$Out\qwen4-35b-st-r$r-oa.log" | Select-String "prefill/"
    }
    & "C:\Windows\System32\nvidia-smi.exe" --query-gpu=memory.used --format=csv,noheader *> "$Out\vram.txt"
} finally {
    if ($proc) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    Get-Process strata, strata-q4-lite -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep 5
    Remove-Item Env:STRATA_COMPONENTS_DIR -ErrorAction SilentlyContinue
    & $Manage start
    "=== done $(Get-Date -Format HH:mm:ss)"
}
