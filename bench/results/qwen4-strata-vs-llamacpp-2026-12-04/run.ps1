# Qwen4-35B-A3B UD-IQ4_XS on Strata (qwen4-35b-st), the same suites as model-test-report-2026-12-04-qwen4.md.
# Admin PowerShell. Stops llama-swap, runs a standalone server on :8082 per profile, restarts llama-swap.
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

# MTP off: the llama-swap profile without the drafter path (no qwen4_mtp = off)
$p = Get-Content C:\development\ai\Strata-data\qwen4-35b-st.json -Raw | ConvertFrom-Json
$p.PSObject.Properties.Remove("qwen4_mtp"); $p.PSObject.Properties.Remove("qwen4_mtp_mode"); $p.PSObject.Properties.Remove("qwen4_mtp_spec")
$p.log = "$Out\qwen4-35b-st-nomtp.engine.log"
$p | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8NoBOM "$Out\qwen4-35b-st-nomtp.json"
$p = Get-Content C:\development\ai\Strata-data\qwen4-35b-st.json -Raw | ConvertFrom-Json
$p.log = "$Out\qwen4-35b-st.engine.log"
$p | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8NoBOM "$Out\qwen4-35b-st.json"

& $Manage stop
Start-Sleep 5

function Start-Strata($prof, $label) {
    $proc = Start-Process -FilePath $Py -PassThru -NoNewWindow `
        -ArgumentList "$T\strata.py", "serve", "--profile", $prof, "--host", "127.0.0.1", "--port", "8082" `
        -RedirectStandardOutput "$Out\$label-server.out.log" -RedirectStandardError "$Out\$label-server.err.log"
    for ($i = 0; $i -lt 180; $i++) {
        Start-Sleep 2
        try { Invoke-RestMethod "$Base/v1/models" -TimeoutSec 5 | Out-Null; return $proc } catch {}
        if ($proc.HasExited) { throw "server for $label exited ($($proc.ExitCode))" }
    }
    throw "server for $label not ready after 6 min"
}

function Stop-Strata($proc) {
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    Get-Process strata, strata-q4-lite -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep 5
}

try {
    foreach ($run in @(@{ label = "qwen4-35b-st"; profile = "$Out\qwen4-35b-st.json"; agentic = $true },
                       @{ label = "qwen4-35b-st-nomtp"; profile = "$Out\qwen4-35b-st-nomtp.json"; agentic = $false })) {
        $l = $run.label
        "=== $l $(Get-Date -Format HH:mm:ss)"
        $s = Start-Strata $run.profile $l
        & $SysPy "$Bench\oa_bench.py" $Base $l $l "$Out\$l-oa.json" *> "$Out\$l-oa.log"
        if ($run.agentic) { & $SysPy "$Bench\agentic_chat_oa.py" $Base qwen4-35b-st --ctx 65536 *> "$Out\$l-agentic.log" }
        & "C:\Windows\System32\nvidia-smi.exe" --query-gpu=memory.used --format=csv,noheader *> "$Out\$l-vram.txt"
        Stop-Strata $s
    }
} finally {
    Get-Process strata, strata-q4-lite -ErrorAction SilentlyContinue | Stop-Process -Force
    Remove-Item Env:STRATA_COMPONENTS_DIR
    & $Manage start
    "=== done $(Get-Date -Format HH:mm:ss)"
}

