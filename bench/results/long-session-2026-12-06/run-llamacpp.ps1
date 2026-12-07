# The same growing-context session on llama.cpp qwen4-35b (llama-swap's entry: server.ps1 -Build b12991, 85K context,
# q8_0 K/V, no MTP). Its context stops at 85,000, so the targets end at 80K (16K, 32K, 64K, 80K, then 2 follow-ups).
# Waits for run.ps1 to finish, then stops llama-swap, runs a standalone server on :8082, restarts llama-swap.
# -Build picks the llama.cpp build: b12991 (the first run, label qwen4-35b-llamacpp), b13041 (label ...-b13041).
param([string]$Build = "b12991")
$ErrorActionPreference = "Stop"
$Out    = $PSScriptRoot
$SysPy  = "C:\Python312\python.exe"
$Bench  = "C:\development\ai\llm-stuff\bench"
$Manage = "C:\development\ai\llm-stuff\llama-swap\windows\manage.ps1"
$Base   = "http://127.0.0.1:8082"
$l      = if ($Build -eq "b12991") { "qwen4-35b-llamacpp" } else { "qwen4-35b-llamacpp-$Build" }

while (-not (Select-String -Path "$Out\run.log" -Pattern "=== done" -Quiet -ErrorAction SilentlyContinue)) { Start-Sleep 3 }
Start-Sleep 5
& $Manage stop
Start-Sleep 5

$proc = $null
try {
    "=== $l server start $(Get-Date -Format HH:mm:ss)"
    $proc = Start-Process -FilePath "$PSHOME\pwsh.exe" -PassThru -NoNewWindow `
        -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "C:\development\ai\llama.cpp\pre-built\server.ps1",
                      "-Build", $Build, "-Model", "qwen4-35b", "-Port", "8082", "-ListenHost", "127.0.0.1" `
        -RedirectStandardOutput "$Out\$l-server.out.log" -RedirectStandardError "$Out\$l-server.err.log"
    $ready = $false
    for ($i = 0; $i -lt 180; $i++) {
        Start-Sleep 2
        try { $h = Invoke-RestMethod "$Base/health" -TimeoutSec 5; if ($h.status -eq "ok") { $ready = $true; break } } catch {}
        if ($proc.HasExited) { throw "llama.cpp server exited ($($proc.ExitCode))" }
    }
    if (-not $ready) { throw "llama.cpp server not ready after 6 min" }
    $warm = @{ model = "qwen4-35b-a3b"; max_tokens = 16; messages = @(@{ role = "user"; content = "Say hi." });
               chat_template_kwargs = @{ enable_thinking = $false } } | ConvertTo-Json -Depth 5
    Invoke-RestMethod "$Base/v1/chat/completions" -Method Post -ContentType application/json -Body $warm -TimeoutSec 300 | Out-Null
    "=== $l session start $(Get-Date -Format HH:mm:ss)"
    & $SysPy "$Bench\long_session.py" $Base qwen4-35b-a3b $l "$Out\$l-session.json" --targets 16000,32000,64000,80000 *> "$Out\$l-session.log"
    Get-Content "$Out\$l-session.log" | Select-String "turn |session total|stopping|Error|Traceback"
    & "C:\Windows\System32\nvidia-smi.exe" --query-gpu=memory.used --format=csv,noheader *> "$Out\$l-vram.txt"
} finally {
    if ($proc) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    Get-Process llama-server -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep 5
    & $Manage start
    "=== done $(Get-Date -Format HH:mm:ss)"
}
