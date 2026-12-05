# The agentic task with thinking on, against qwen4-35b-st (MTP on), saved as model qwen4-35b-st-think.
# Admin PowerShell. Run after run.ps1 (it reuses run.ps1's copy of the profile).
$ErrorActionPreference = "Stop"
$Out    = $PSScriptRoot
$T      = "C:\development\ai\Strata\terminal"
$Py     = "$T\.venv\Scripts\python.exe"
$Manage = "C:\development\ai\llm-stuff\llama-swap\windows\manage.ps1"
$Base   = "http://127.0.0.1:8082"
$l      = "qwen4-35b-st-think"
$env:PYTHONUTF8 = 1
$env:STRATA_COMPONENTS_DIR = "$T\engine-feed"

& $Manage stop
Start-Sleep 5
try {
    $proc = Start-Process -FilePath $Py -PassThru -NoNewWindow `
        -ArgumentList "$T\strata.py", "serve", "--profile", "$Out\qwen4-35b-st.json", "--host", "127.0.0.1", "--port", "8082" `
        -RedirectStandardOutput "$Out\$l-server.out.log" -RedirectStandardError "$Out\$l-server.err.log"
    $ready = $false
    for ($i = 0; $i -lt 180 -and -not $ready; $i++) {
        Start-Sleep 2
        try { Invoke-RestMethod "$Base/v1/models" -TimeoutSec 5 | Out-Null; $ready = $true } catch {}
        if ($proc.HasExited) { throw "server exited ($($proc.ExitCode))" }
    }
    if (-not $ready) { throw "server not ready after 6 min" }
    "=== $l $(Get-Date -Format HH:mm:ss)"
    & C:\Python312\python.exe "C:\development\ai\llm-stuff\bench\agentic_chat_oa.py" $Base $l --ctx 65536 --thinking *> "$Out\$l-agentic.log"
} finally {
    Get-Process strata, strata-q4-lite -ErrorAction SilentlyContinue | Stop-Process -Force
    if ($proc) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    Remove-Item Env:STRATA_COMPONENTS_DIR
    & $Manage start
    "=== done $(Get-Date -Format HH:mm:ss)"
}
