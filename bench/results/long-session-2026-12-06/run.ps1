# Growing-context coding session (bench/long_session.py: 16K -> 32K -> 64K -> 96K -> 118K, then 2 follow-ups,
# up to 800 tokens per answer, thinking off, greedy) on three Strata setups from the llama-swap profiles:
#   qwen4-35b-st on strata-q4-lite 0.1.75.1 and 0.1.74, and qwenflash-st (engine 0.1.73).
# Admin PowerShell. Stops llama-swap, runs a standalone server on :8082 per setup, restarts llama-swap.
$ErrorActionPreference = "Stop"
$Out    = $PSScriptRoot
$T      = "C:\development\ai\Strata\terminal"
$Py     = "$T\.venv\Scripts\python.exe"
$SysPy  = "C:\Python312\python.exe"
$Bench  = "C:\development\ai\llm-stuff\bench"
$Manage = "C:\development\ai\llm-stuff\llama-swap\windows\manage.ps1"
$Base   = "http://127.0.0.1:8082"
$Q4     = "$T\engine-feed\shapes\q4_lite\engine"
$env:PYTHONUTF8 = 1

$runs = @(
    @{ label = "qwen4-st-0.1.75.1"; src = "C:\development\ai\Strata-data\qwen4-35b-st.json"; exe = "$Q4\0.1.75.1-windows-x86_64-cuda-cuda13\strata.exe"; model = "qwen4-35b-st" },
    @{ label = "qwen4-st-0.1.74";   src = "C:\development\ai\Strata-data\qwen4-35b-st.json"; exe = "$Q4\0.1.74-windows-x86_64-cuda-cuda13\strata.exe";   model = "qwen4-35b-st" },
    @{ label = "qwenflash-st";      src = "C:\development\ai\Strata-data\qwenflash-st.json"; exe = $null;                                                model = "qwenflash-st" }
)
foreach ($r in $runs) {
    $p = Get-Content $r.src -Raw | ConvertFrom-Json
    if ($r.exe) { $p.exe = $r.exe }
    $p.log = "$Out\$($r.label).engine.log"
    $p | ConvertTo-Json -Depth 10 | Set-Content -Encoding utf8NoBOM "$Out\$($r.label).json"
}

& $Manage stop
Start-Sleep 5

$proc = $null
try {
    foreach ($r in $runs) {
        $l = $r.label
        "=== $l server start $(Get-Date -Format HH:mm:ss)"
        $proc = Start-Process -FilePath $Py -PassThru -NoNewWindow `
            -ArgumentList "$T\strata.py", "serve", "--profile", "$Out\$l.json", "--host", "127.0.0.1", "--port", "8082" `
            -RedirectStandardOutput "$Out\$l-server.out.log" -RedirectStandardError "$Out\$l-server.err.log"
        $ready = $false
        for ($i = 0; $i -lt 180; $i++) {
            Start-Sleep 2
            try { Invoke-RestMethod "$Base/v1/models" -TimeoutSec 5 | Out-Null; $ready = $true; break } catch {}
            if ($proc.HasExited) { throw "server for $l exited ($($proc.ExitCode))" }
        }
        if (-not $ready) { throw "server for $l not ready after 6 min" }
        $warm = @{ model = $r.model; max_tokens = 16; messages = @(@{ role = "user"; content = "Say hi." });
                   chat_template_kwargs = @{ enable_thinking = $false } } | ConvertTo-Json -Depth 5
        Invoke-RestMethod "$Base/v1/chat/completions" -Method Post -ContentType application/json -Body $warm -TimeoutSec 300 | Out-Null
        "=== $l session start $(Get-Date -Format HH:mm:ss)"
        & $SysPy "$Bench\long_session.py" $Base $r.model $l "$Out\$l-session.json" *> "$Out\$l-session.log"
        Get-Content "$Out\$l-session.log" | Select-String "turn |session total|stopping|Error|Traceback"
        & "C:\Windows\System32\nvidia-smi.exe" --query-gpu=memory.used --format=csv,noheader *> "$Out\$l-vram.txt"
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        Get-Process strata, strata-q4-lite, strata-vision -ErrorAction SilentlyContinue | Stop-Process -Force
        $proc = $null
        Start-Sleep 8
    }
} finally {
    if ($proc) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    Get-Process strata, strata-q4-lite, strata-vision -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep 5
    & $Manage start
    "=== done $(Get-Date -Format HH:mm:ss)"
}
