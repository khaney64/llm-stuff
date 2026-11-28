param(
    [string]$OutRoot = "C:\development\ai\llm-stuff\bench\results\inkling-sqv2-20-128k-matrix-2026-11-28",
    [string[]]$Only = @()
)
# Inkling-2-Mini SQv2-20 at 128K, pictures off: drafter off / DFlash 2, KV fp16 / fp8.
# For each: strata launch (port 8090), strata_bench.py --long, needle_bench.py 32k/64k/120k, then stop.
# llama-swap must already be stopped.
$ErrorActionPreference = "Continue"
$T  = "C:\development\ai\Strata\terminal"
$Py = "$T\.venv\Scripts\python.exe"
$L  = "$env:LOCALAPPDATA\Strata\launch"
$env:PYTHONUTF8 = 1
$env:STRATA_COMPONENTS_DIR = "$T\engine-feed"     # the Inkling engine lives there (see strata-update.md)

$runs = @(
    @{ name = "A-draftoff-fp16"; drafting = "off";     kv = "fp16" },
    @{ name = "B-dflash2-fp16";  drafting = "dflash2"; kv = "fp16" },
    @{ name = "C-draftoff-fp8";  drafting = "off";     kv = "fp8" },
    @{ name = "D-dflash2-fp8";   drafting = "dflash2"; kv = "fp8" }
)
if ($Only) { $runs = $runs | Where-Object { $Only -contains $_.name } }
New-Item -ItemType Directory -Force $OutRoot | Out-Null

foreach ($r in $runs) {
    $Out = "$OutRoot\$($r.name)"
    New-Item -ItemType Directory -Force $Out | Out-Null
    Write-Host "=== $($r.name) $(Get-Date -Format HH:mm:ss)"
    $t0 = Get-Date
    # launch keeps the args of its saved run config: a "--draft off" from a --drafting off run stays in it when the
    # next run asks for --drafting dflash2. Start each run from a fresh run config.
    Remove-Item "$L\sq-20-128k.json", "$L\sq-20-128k.choices.json" -ErrorAction SilentlyContinue
    & $Py "$T\strata.py" launch --family inkling-2-mini --model SQ-20 --context 128k --vision off `
        --kv $r.kv --drafting $r.drafting --port 8090 --restart --yes --no-tui *> "$Out\launch.log"
    if ($LASTEXITCODE -ne 0) { Write-Host "launch failed ($LASTEXITCODE), see $Out\launch.log"; continue }

    # the launch's run config and this start's part of the engine log
    $cfg = Get-ChildItem $L -Filter *.json | Where-Object { $_.Name -notmatch 'choices' -and $_.LastWriteTime -ge $t0 } |
        Sort-Object LastWriteTime | Select-Object -Last 1
    if ($cfg) { Copy-Item $cfg.FullName "$Out\run-config.json" }
    $elog = Get-ChildItem $L -Filter *.engine.log | Sort-Object LastWriteTime | Select-Object -Last 1
    if ($elog) {
        $lines = Get-Content $elog.FullName
        $last = ($lines | Select-String 'engine started' | Select-Object -Last 1).LineNumber
        $lines[($last - 1)..($lines.Count - 1)] | Set-Content -Encoding utf8NoBOM "$Out\engine-start.log"
        $started = $lines[$last - 1]
        $draftOff = $started -match '--draft off'
        if (($r.drafting -eq "off") -ne $draftOff) {
            Write-Host "WRONG DRAFT SETTING for $($r.name): $($started -replace '.*strata-inkling.exe', '')"
            continue
        }
        Write-Host "engine: $($started -replace '.*strata-inkling.exe', '')"
    }

    Push-Location $T
    & $Py tools\strata_bench.py --url http://127.0.0.1:8090 --long --out "$Out\bench" *> "$Out\bench.log"
    & $Py tools\needle_bench.py --url http://127.0.0.1:8090 --lengths 32k,64k,120k --depths 10,50,90 `
        --timeout 900 --out "$Out\needles.json" *> "$Out\needles.log"
    Pop-Location
    if ($elog) {   # the whole log of this start, now with the bench in it
        $lines = Get-Content $elog.FullName
        $last = ($lines | Select-String 'engine started' | Select-Object -Last 1).LineNumber
        $lines[($last - 1)..($lines.Count - 1)] | Set-Content -Encoding utf8NoBOM "$Out\engine-start.log"
    }
    Write-Host "=== $($r.name) done $(Get-Date -Format HH:mm:ss)"
}
& $Py "$T\strata.py" launch --stop
Write-Host "matrix done $(Get-Date -Format HH:mm:ss)"
