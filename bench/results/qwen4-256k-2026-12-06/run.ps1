# qwen4-35b-st at 256K (Strata-data\qwen4-35b-st.json, --max-context 262144 since 2026-12-06, engine strata-q4-lite
# 0.1.75.1): the growing coding session to ~250K (bench/long_session.py) and needles at 128K/196K/256K
# (Strata's tools/needle_bench.py), before Hermes uses the larger context.
# Admin PowerShell. Stops llama-swap, runs a standalone server on :8082, restarts llama-swap.
$ErrorActionPreference = "Stop"
$Out    = $PSScriptRoot
$T      = "C:\development\ai\Strata\terminal"
$Py     = "$T\.venv\Scripts\python.exe"
$SysPy  = "C:\Python312\python.exe"
$Bench  = "C:\development\ai\llm-stuff\bench"
$Manage = "C:\development\ai\llm-stuff\llama-swap\windows\manage.ps1"
$Base   = "http://127.0.0.1:8082"
$l      = "qwen4-st-256k"
$env:PYTHONUTF8 = 1
$env:STRATA_COMPONENTS_DIR = "$T\engine-feed"

$p = Get-Content C:\development\ai\Strata-data\qwen4-35b-st.json -Raw | ConvertFrom-Json
$p.log = "$Out\$l.engine.log"
$p | ConvertTo-Json -Depth 10 | Set-Content -Encoding utf8NoBOM "$Out\$l.json"

& $Manage stop
Start-Sleep 5

$proc = $null
try {
    "=== server start $(Get-Date -Format HH:mm:ss)"
    $proc = Start-Process -FilePath $Py -PassThru -NoNewWindow `
        -ArgumentList "$T\strata.py", "serve", "--profile", "$Out\$l.json", "--host", "127.0.0.1", "--port", "8082" `
        -RedirectStandardOutput "$Out\server.out.log" -RedirectStandardError "$Out\server.err.log"
    $ready = $false
    for ($i = 0; $i -lt 180; $i++) {
        Start-Sleep 2
        try { Invoke-RestMethod "$Base/v1/models" -TimeoutSec 5 | Out-Null; $ready = $true; break } catch {}
        if ($proc.HasExited) { throw "server exited ($($proc.ExitCode))" }
    }
    if (-not $ready) { throw "server not ready after 6 min" }
    $warm = @{ model = "qwen4-35b-st"; max_tokens = 16; messages = @(@{ role = "user"; content = "Say hi." });
               chat_template_kwargs = @{ enable_thinking = $false } } | ConvertTo-Json -Depth 5
    Invoke-RestMethod "$Base/v1/chat/completions" -Method Post -ContentType application/json -Body $warm -TimeoutSec 300 | Out-Null

    "=== session start $(Get-Date -Format HH:mm:ss)"
    & $SysPy "$Bench\long_session.py" $Base qwen4-35b-st $l "$Out\$l-session.json" `
        --targets 16000,32000,64000,96000,128000,160000,192000,224000,250000 --followups 2 --stop-at 261000 *> "$Out\$l-session.log"
    Get-Content "$Out\$l-session.log" | Select-String "turn |session total|stopping|Error|Traceback"

    "=== needles start $(Get-Date -Format HH:mm:ss)"
    Push-Location $T
    & $Py tools\needle_bench.py --url $Base --lengths 128k,196k,256k --depths 10,50,90 --out "$Out\$l-needles.json" *> "$Out\$l-needles.log"
    Pop-Location
    Get-Content "$Out\$l-needles.log" | Select-Object -Last 14

    & "C:\Windows\System32\nvidia-smi.exe" --query-gpu=memory.used --format=csv,noheader *> "$Out\vram.txt"
} finally {
    if ($proc) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    Get-Process strata, strata-q4-lite -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep 5
    Remove-Item Env:STRATA_COMPONENTS_DIR -ErrorAction SilentlyContinue
    & $Manage start
    "=== done $(Get-Date -Format HH:mm:ss)"
}
