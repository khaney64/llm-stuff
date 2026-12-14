<#
.SYNOPSIS
    Same-day comparison of several Strata run configs (different models or settings), forward then in reverse order.

.DESCRIPTION
    The companion of strata-bench-ab.ps1, which compares engines on one config. Same method (strata-bench.md):
    discarded warm-ups, then every config once in the given order and once in reverse, medians of 3 runs per test.
    Only differences that hold in both orders count.

    Each config is copied to <OutDir>\cfg with its own log file; the originals are not changed. llama-swap must
    already be stopped. The script does not start it again.

.EXAMPLE
    .\strata-bench-configs.ps1 -OutDir C:\temp\out -Configs ([ordered]@{
        "gguf"     = "C:\development\ai\Strata-data\qwen4-35b-st.json"
        "balanced" = "C:\temp\balanced.json" })
#>
param(
    # name -> run config
    [Parameter(Mandatory)][System.Collections.Specialized.OrderedDictionary]$Configs,
    [Parameter(Mandatory)][string]$OutDir,
    # name -> engine exe, for a config that should not run the newest component
    [hashtable]$Exe = @{},
    [string]$Strata = "C:\development\ai\Strata",
    [int]$Port = 8090,
    [int]$SettleMinutes = 0,
    [int]$WarmupRuns = 2,
    # Also the 32K prompt
    [switch]$Long
)

$ErrorActionPreference = "Stop"
$T  = "$Strata\terminal"
$Py = "$T\.venv\Scripts\python.exe"
$env:PYTHONUTF8 = 1
$env:STRATA_COMPONENTS_DIR = "$T\engine-feed"

$busy = Get-NetTCPConnection -State Listen -LocalPort 8080, $Port -ErrorAction SilentlyContinue |
    Where-Object LocalAddress -In "127.0.0.1", "0.0.0.0", "::1", "::"
if ($busy) { throw "port $($busy[0].LocalPort) is in use (pid $($busy[0].OwningProcess)): stop llama-swap first" }

New-Item -ItemType Directory -Force "$OutDir\cfg", "$OutDir\runs" | Out-Null
foreach ($k in $Configs.Keys) {
    $c = Get-Content $Configs[$k] -Raw | ConvertFrom-Json
    if ($Exe[$k]) { $c.exe = $Exe[$k] }
    $c.port = $Port
    $c.log = "$OutDir\cfg\engine-$k.log"
    $c | ConvertTo-Json -Depth 10 | Set-Content -Encoding utf8NoBOM "$OutDir\cfg\$k.json"
}

$names = @($Configs.Keys)
$plan = @()
for ($i = 1; $i -le $WarmupRuns; $i++) { $plan += @{ name = $names[0]; label = "warmup$i" } }
$plan += $names | ForEach-Object { @{ name = $_; label = "fwd-$_" } }
[array]::Reverse($names)
$plan += $names | ForEach-Object { @{ name = $_; label = "rev-$_" } }

if ($SettleMinutes -gt 0) { Write-Host "settling $SettleMinutes min"; Start-Sleep -Seconds ($SettleMinutes * 60) }

$meta = @()
Push-Location $T
try {
    foreach ($p in $plan) {
        $os = Get-CimInstance Win32_OperatingSystem
        $m = [ordered]@{
            label = $p.label; config = $p.name; start = (Get-Date -Format "HH:mm:ss")
            free_ram_gib = [math]::Round($os.FreePhysicalMemory / 1MB, 1)
            free_commit_gib = [math]::Round($os.FreeVirtualMemory / 1MB, 1)
        }
        $a = @("tools\strata_bench.py", "--config", "$OutDir\cfg\$($p.name).json", "--port", $Port, "--out", "$OutDir\runs\$($p.label)")
        if ($Long) { $a += "--long" }
        & $Py @a 2>&1 | Out-File -Encoding utf8 "$OutDir\runs\$($p.label).log"
        $m.exit = $LASTEXITCODE
        $m.end = (Get-Date -Format "HH:mm:ss")
        Write-Host "=== $($m.label) $($m.start)-$($m.end) exit $($m.exit) freeRAM=$($m.free_ram_gib) freeCommit=$($m.free_commit_gib)"
        $meta += [pscustomobject]$m
    }
}
finally {
    Pop-Location
    $meta | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8NoBOM "$OutDir\runs.json"
}

$keys = "chat decode tok/s", "chat first token (s)", "4K prompt tok/s", "4K first token (s)", "16K prompt tok/s",
        "16K first token (s)", "32K prompt tok/s", "32K first token (s)", "agent turn first token (s)", "agent decode tok/s"
$md = @("# Strata config comparison $(Get-Date -Format yyyy-MM-dd)", "", "Medians over 3 runs per test, range in brackets.", "",
        "| Metric | $(($meta.label) -join ' | ') |", "| --- |$(' ---: |' * $meta.Count)")
$text = @{}
foreach ($m in $meta) { $text[$m.label] = (((Get-Content "$OutDir\runs\$($m.label).log" -Raw) -split "Results \(median")[1]) }
foreach ($k in $keys) {
    $row = foreach ($m in $meta) {
        if ($text[$m.label] -match ([regex]::Escape($k) + '\s+([\d.]+)\s+\(([\d.]+) - ([\d.]+)')) { "$($Matches[1]) ($($Matches[2])-$($Matches[3]))" } else { "-" }
    }
    $md += "| $k | $($row -join ' | ') |"
}
$md += "", "Configs:", ""
foreach ($k in $Configs.Keys) { $md += "- ``$k``: ``$($Configs[$k])``" + $(if ($Exe[$k]) { ", engine ``$($Exe[$k])``" }) }
$md | Set-Content -Encoding utf8NoBOM "$OutDir\summary.md"
$md | ForEach-Object { Write-Host $_ }
