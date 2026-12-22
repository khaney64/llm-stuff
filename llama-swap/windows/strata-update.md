# Updating Strata (llama-swap setup, Windows / devbox)

How to update Strata so llama-swap actually runs the new engine.

## Why `UPDATE.bat` alone is not enough

- llama-swap (`configs/devbox.yaml`, model `qwenflash-st`) runs
  `terminal\.venv\Scripts\python.exe terminal\strata.py serve --profile C:\development\ai\Strata-data\qwenflash-st.json`.
  The llama-swap config has **no engine version in it** and does not need to change.
- The **profile** points at the engine **without** a version in the path (unlike Linux):
  - `"exe"`: `C:\development\ai\Strata\terminal\engine\strata.exe`
  - `"vision" → "exe"`: `C:\development\ai\Strata\terminal\engine\strata-vision.exe`

  So the profile does not need editing either. What has to change is the content of `terminal\engine\`.
- `UPDATE.bat` (= `START-HERE.bat --update`) does `git pull` and updates Python packages and the model pack,
  but it only replaces a ready-made engine that is **older than the checkout's minimum** (`MIN_ENGINE` in
  `terminal\setup.py`, still 0.1.46 as of 0.2.19). 0.1.62 is newer than that, so it is kept and the update still
  reports success ("Strata is updated (engine 0.1.62)").
- `strata update` gets the newest engine from the signed feed, but it puts it in
  `terminal\engine-feed\engine\<VERSION>-windows-x86_64-cuda-cuda13\` and does **not** touch `terminal\engine\`.
  Step 4 copies it over.
- llama-swap's model `inkling` (Inkling-2-Mini, since 2026-11-27) runs on its **own** engine, `strata-inkling`, not on
  `terminal\engine`. Its run config `Strata-data\inkling.json` says `"exe": "component:strata-inkling"`, and the
  llama-swap entry sets `STRATA_COMPONENTS_DIR=...\terminal\engine-feed`. The engine is in
  `$Feed\shapes\inkling2\engine\<VERSION>-windows-x86_64-cuda-cuda13\` and the server starts the newest one there. So the
  same `strata update --components-dir $Feed` in step 3 updates it, and there is nothing to copy. See "Inkling" below.

## Steps

Use an **admin** PowerShell. The scheduled tasks (`\LocalAI\`) and `llama-swap.exe` run elevated. In a
non-admin shell, `manage.ps1 stop` fails with `Port 8080 is owned by unexpected process <pid>:` (with an
empty command line), because it cannot read the elevated process's command line.

Set the versions first (change these each time):

```powershell
$Old     = "0.1.64"   # what terminal\engine has now (see step 1)
$New     = "0.1.65"   # what the feed offers (see step 1)
$Strata  = "C:\development\ai\Strata"
$T       = "$Strata\terminal"
$Py      = "$T\.venv\Scripts\python.exe"
$Profile = "C:\development\ai\Strata-data\qwenflash-st.json"
$Feed    = "$T\engine-feed"
$Eng     = "$T\engine"
$Manage  = "C:\development\ai\llm-stuff\llama-swap\windows\manage.ps1"
$env:PYTHONUTF8 = 1   # same as llama-swap sets
```

### 1. Update the checkout, then see what is installed and what the feed has

```powershell
& "$Strata\UPDATE.bat"                    # git pull, packages, model pack (not the engine, see above)
& $Py "$T\strata.py" --version            # Terminal version, e.g. "strata 0.2.19 (build 0.1.65 ...)"
Get-Content "$Eng\BUILD.json"             # "version" = what runs now ($Old)
& $Py "$T\strata.py" update --check --no-control --components-dir $Feed
```

The check reads the feed and changes nothing. Look for
`Engine   update available: 0.1.64 -> 0.1.65` and `selected for this PC: 0.1.65 windows-x86_64-cuda-cuda13`.
Up to 0.2.24 the check did not mention the Inkling engine. On 0.2.27 it lists it too:
`Engine for inkling2   update available: 0.1.72 -> 0.1.73 (446 MB)`.
From 0.2.28 it lists the Qwen4 engine as well (`Engine for q4_lite ...`, see "Qwen4" below).

Before going on, read the release notes (`gh release view -R Niko1221/Strata`) for removed or renamed flags,
moved paths and new defaults. If the checkout was older than 0.2.16, `strata.py` and `data\` moved under
`terminal\` (see "Paths that moved" in `linux\strata-update.md`): check every `Strata\...` path in the profile
and in `configs\devbox.yaml` exists.

### 2. Stop llama-swap

```powershell
& $Manage stop
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object LocalPort -In 8080,8081,8082,8188,8190 | Select-Object LocalAddress,LocalPort,OwningProcess
Get-Process strata, strata-vision, strata-inkling, llama-swap -ErrorAction SilentlyContinue
```

Nothing should be left on 127.0.0.1/0.0.0.0/::. The `tailscaled` listener on 8082 (tailnet addresses only) is
the Tailscale forward and stays. No `strata`/`strata-vision` process should be left: Windows locks a running
`.exe`, so it cannot be replaced.

If `stop` throws `Port 8082 is owned by unexpected process <pid>:` (empty command line) and that process is
already gone, it caught the strata server while it was exiting after llama-swap was killed (seen on the 0.1.65
update). Run `& $Manage stop` again.

`stop` can also return while `strata.exe` is still giving its memory back (0.2.32 update: the process stayed about
20 s with a working set under 1 MB, then exited by itself). Wait for it before step 3.

### 3. Download and test-start the new engine (into engine-feed)

```powershell
& $Py "$T\strata.py" update --no-control --yes --components-dir $Feed --model-config $Profile
Get-ChildItem "$Feed\engine"              # a new $New-windows-x86_64-cuda-cuda13 folder
Get-Content "$Feed\engine\$New-windows-x86_64-cuda-cuda13\BUILD.json"   # "archs" must include 86 (RTX 3090)
```

It downloads about 490 MB, checks the signature, and test-starts the engine with the profile's model (about
30 s). It should end with `Engine  0.1.64 -> 0.1.65   updated (tested: started, answered one token, stopped)`.
If it reports the engine was **not** changed, read `$Feed\.updates\logs\test-start-$New.log`. The cause is
usually a profile path (for example `read_expert_profile: cannot open`), not the engine. Fix it and rerun with
`--force`.
The `strata components rollback` it mentions switches the engine-feed folders only. It does not change
`terminal\engine` (see "Going back").

Its next line is about the Inkling engine. On 0.2.23 it said `Model engine  The engine for inkling2 is up to date.`
When the feed has a newer one, it installs it in `$Feed\shapes\inkling2\engine\`, next to the old one, and checks it
by starting it once with `--version` (no model load). `inkling` uses it from its next start. On 0.2.24 it said
`Model engine  Engine for inkling2 updated from 0.1.70 to 0.1.72.` On 0.2.27 it test-started the Inkling engine as
well (`Test-starting the engine for inkling2 0.1.73`) and said `Engine for inkling2 updated from 0.1.72 to 0.1.73.`

### 4. Copy it into terminal\engine (old one kept in engine\.previous)

This does by hand what setup does when it installs an engine from the feed. The old files go to
`engine\.previous`, where `START-HERE.bat --rollback-engine` looks for them.

```powershell
$NewDir = "$Feed\engine\$New-windows-x86_64-cuda-cuda13"
Remove-Item -Recurse -Force "$Eng\.previous" -ErrorAction SilentlyContinue
New-Item -ItemType Directory "$Eng\.previous" | Out-Null
Get-ChildItem $Eng -File | Move-Item -Destination "$Eng\.previous"
Copy-Item "$NewDir\*" $Eng -Recurse -Force     # -Force: the licenses\ folder is already there

# setup treats terminal\engine as "ready-made" only when BUILD.json says so (the feed copy names the build script).
# Python reads this file: write it without a BOM.
$b = Get-Content "$Eng\BUILD.json" -Raw | ConvertFrom-Json
$b.source = "prebuilt"
$b | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8NoBOM "$Eng\BUILD.json"

Get-Content "$Eng\BUILD.json"                         # "version": $New, "source": "prebuilt"
Get-Content "$Eng\.previous\BUILD.json"               # "version": $Old
```

If `Move-Item` fails with "being used by another process", an engine is still running: go back to step 2.

### 5. Check before starting

```powershell
& $Py "$T\strata.py" doctor --profile $Profile --components
& $Py "$T\strata.py" serve  --profile $Profile --plan
```

- `doctor`: every line should be `ok`, with two expected exceptions:
  - `gpu_driver_probe unverified` is normal. It is only confirmed when the engine starts.
  - `optional_missing mtp C:\development\ai\Strata-data\mtp\rt` is expected here. That folder does not exist,
    and the server drafts with DFlash2 (`Strata-data\dflash2`) instead.
- `--plan`: read the `"notes"` (inside the top-level `"plan"` object). These two are normal for this profile:
  `drafting: DFlash2 alone (--draft dflash2, --draft-conf 0.7)` and
  `drafting: draft vocabulary: draft_vocab.bin (the default)`. Anything else, read before starting.
  On 0.2.35 the first one reads `Drafting: DFlash2 (the MTP drafter isn't downloaded yet)`. It means the same here.

Check that the new engine still accepts every flag in the profile. Some flags are not in `--help`
(`--pcie-frac`, `--adapt-decay`, `--vram-reserve-mib`), so search the binary itself:

```powershell
& $Py -c "import json,sys; a=json.load(open(sys.argv[1]))['args']; b=open(sys.argv[2],'rb').read(); m=[f for f in a if f.startswith('--') and f.encode() not in b]; print('MISSING', m if m else 'none')" $Profile "$Eng\strata.exe"
```

A flag listed as `MISSING` was dropped or renamed in the new engine. Look it up in the release notes or
`docs\DETAILS.md` before starting.

Inkling: its plan, with the same component folder llama-swap gives it. `engine_exe` stays
`component:strata-inkling` (it is resolved at the start), and `"notes"` should be empty:

```powershell
$env:STRATA_COMPONENTS_DIR = $Feed
& $Py "$T\strata.py" serve --profile C:\development\ai\Strata-data\inkling.json --plan
Remove-Item Env:STRATA_COMPONENTS_DIR
```

### 6. Start and confirm

```powershell
& $Manage start
& $Manage status
```

`start` can return before llama-swap listens on 8080. A request sent straight after it failed with
"No connection could be made because the target machine actively refused it" (0.2.24 update); a few seconds later
it worked.

The model loads on the first request to `qwenflash-st`. Send one (about 50 s including the load). Keep
`max_tokens` at 200 or more: the model reasons first, and a small budget returns empty content.

```powershell
$body = @{ model="qwenflash-st"; max_tokens=300; messages=@(@{role="user"; content="Reply with just: ok"}) } | ConvertTo-Json -Depth 5
(Invoke-RestMethod http://127.0.0.1:8080/v1/chat/completions -Method Post -ContentType application/json -Body $body -TimeoutSec 540).choices[0].message.content
Get-Process strata -ErrorAction SilentlyContinue | Select-Object Id, Path
Select-String "C:\development\ai\Strata-data\qwenflash-st.engine.log" -Pattern 'session is up' | Select-Object -Last 1
```

The last line should say `session is up (engine 0.1.65)`. The process path is always
`terminal\engine\strata.exe`, so the version only shows in the log. After a text-only request, no
`strata-vision` process was running (seen on the 0.1.64 and 0.1.65 updates).

Then the same for `inkling` (about 10-30 s including the swap and the load):

```powershell
$body = @{ model="inkling"; max_tokens=300; messages=@(@{role="user"; content="Reply with just: ok"}) } | ConvertTo-Json -Depth 5
(Invoke-RestMethod http://127.0.0.1:8080/v1/chat/completions -Method Post -ContentType application/json -Body $body -TimeoutSec 540).choices[0].message.content
Get-CimInstance Win32_Process -Filter "Name='strata-inkling.exe'" | Select-Object -ExpandProperty ExecutablePath
Select-String "C:\development\ai\Strata-data\inkling.engine.log" -Pattern 'engine started|Auto Host KV' | Select-Object -Last 2
```

The path must be under `$Feed\shapes\inkling2\engine\` and name the newest version there. A path under
`%LOCALAPPDATA%\Strata\components` means the llama-swap entry lost its `STRATA_COMPONENTS_DIR`. Then send one
request to `qwenflash-st` again, so that the model llama-swap preloads is the one loaded.

### 7. Benchmark against the previous engine (optional)

To see whether the new engine is faster here, run `strata-bench-ab.ps1` and add the result to the log in
`strata-bench.md`. Do it before the next update: it compares against `engine\.previous`, which step 4 overwrites.

## Inkling

- **Engine:** see "Why" above. Step 3 updates it, and the update keeps 2 versions in `$Feed\shapes\inkling2\engine\`.
  `strata components engines` lists only the Qwen engines, not this one, so look in the folder.
- **Model files are not updated by this procedure.** `UPDATE.bat` printed `[ok] inkling-2-mini-sq-20: up to date` on
  0.2.23, but the file on disk was the 0.2.22 `Inkling-2-Mini-SQ-20.strata` (19,346,685,952 bytes). 0.2.23 offers a
  new `Inkling-2-Mini-SQv2-20.strata` (19.37 GB). `strata launch` shows it as "Update available" and keeps the old
  file. A new file means editing the `--native` path in `inkling.json`. Since 2026-11-28 `inkling.json` points at
  `Inkling-2-Mini-SQv2-20.strata`.
- **Drafter:** 0.2.23 replaced DSpark with DFlash 2 (`models\inkling-2-mini\dflash2.safetensors`, 0.55 GB,
  downloaded by `UPDATE.bat`). `inkling.json` has `"drafting": "dflash2"` (measured 2026-11-28, see
  `strata-bench.md`). After an update, check that the `engine started` line in `Strata-data\inkling.engine.log` has
  `--draft dflash2` and that a `[InkDFlash2] DFlash 2 drafter on` line follows. A `--draft` in `args` (for example a
  `--draft off` copied from a launch config) turns the drafter off.
- **Conversation memory on the card is at an edge.** At 128K the engine keeps the part of the conversation memory
  that fits in the VRAM left after the model, and the rest in host RAM. It moves with tens of MiB of free VRAM. With
  fp16 it kept 48,128 tokens at 4,046 MiB free and 32,768 at 4,000. `inkling.json` uses `--kv fp8` and 160K context
  (since 2026-11-28), which kept 46,592 tokens with the drafter on (47,872-49,152 at 128K). Read the `Auto Host KV Offload` line after a start. On engines 0.1.72 (0.2.24) and
  0.1.73 (0.2.27) it kept 51,968 tokens (3.48 GiB free VRAM).
- **Conversation cache on disk (0.2.25):** the server now starts Inkling with
  `--conversation-cache-dir %LOCALAPPDATA%\Strata\conversations\<model file> --conversation-cache-gb 8` (on by default
  on NVIDIA). A conversation that no longer fits in memory is kept there, so its next turn is not read again. It is
  not in `inkling.json`; the log shows `[ink-serve] conversation cache on: ...`. Up to 8 GB of disk on C:.
- **`--kv auto` (0.2.24):** Inkling now stores the K/V cache in FP8 by default on NVIDIA. Cards without FP8 hardware
  (the 3090 here, the 4070 on llmserver) lost 0.9-2.3% decode in the release's measurements, and `--kv fp16` gives
  0.2.23's answers. `inkling.json` sets `--kv fp8` itself (measured 2026-11-28), so the new default changes nothing
  here: the log says `[kv] cuda: K/V cache fp8 (--kv given)`. A profile without `--kv` would change behaviour.

## Qwen4 (qwen4-35b-st)

Set up 2026-12-04 on 0.2.27. llama-swap's `qwen4-35b-st` runs Strata on the **same** Unsloth UD-IQ4_XS files as the
llama.cpp entry `qwen4-35b` (`D:\models\Qwen4-35B-A3B\UD-IQ4_XS`). Strata's catalog lists them with their exact sizes
and SHA-256, so nothing was downloaded but the engine.

- **How it was made:** with llama-swap stopped (it needs the card),
  `$env:STRATA_COMPONENTS_DIR = $Feed`, then
  `strata.py launch --family qwen4-35b-a3b --model ud-iq4_xs --model-path D:\models\Qwen4-35B-A3B\UD-IQ4_XS --context 128k --vision off --parallel 1 --access local --port 8090 --tune skip --yes --no-tui`.
  Its run config (`%LOCALAPPDATA%\Strata\launch\ud-iq4_xs-128k.json`) was copied to
  `Strata-data\qwen4-35b-st.json` with the port, log and `allowed_hosts` of `inkling.json`, then `strata launch --stop`.
- **Files it added** (one time): `trunk40-UD-IQ4_XS.gguf` (18.55 GB, the 40-block view the engine reads),
  `mtp-rt\` (0.86 GB, the MTP drafter built from Qwen's pinned weights) and `expert-profile-40x256.bin`, all next to
  the shards; the pack in `D:\packs\qwen4-35b-a3b-ud-iq4_xs` (0.76 GB). llama.cpp still reads the shards themselves.
- **Engine:** `"exe": "component:strata-q4-lite"`, in `$Feed\shapes\q4_lite\engine\<ver>\` (0.1.74). The process is
  named `strata.exe` (the GGUF builds run the q4_lite `strata`, not `strata-q4-lite.exe`): check its path, not its
  name. The llama-swap entry sets `STRATA_COMPONENTS_DIR` like `inkling`, so step 3 updates it too. Seen on 0.2.28:
  the check listed `Engine for q4_lite   update available: 0.1.74 -> 0.1.75.1 (613 MB)`, and step 3 said
  `Engine for q4_lite updated from 0.1.74 to 0.1.75.1.` It keeps the old version next to the new one in
  `$Feed\shapes\q4_lite\engine\`, and the server starts the newest. When only this engine changes, skip step 4.
- **What it runs with:** 256K since 2026-12-06 (`--max-context 262144`; 128K before, kept as
  `Strata-data\qwen4-35b-st.json.bak-131k-20261206`), `--kv int8`, `--kv-resident 32768` (at 128K the rest of the K/V streamed from 1.29 GiB of pinned
  RAM), MTP drafting (`qwen4_mtp_mode auto`, spec 3), effort low (high before 2026-12-07; the proxy no longer
  forces `enable_thinking: true` over it), `--vram-reserve-mib 512` (Strata's choice; the
  engine still had 1,488-1,534 MiB free after the load). Expert cache 10,240 slots, 16.25 GiB. First request through
  llama-swap, load included: 53 s.
- **Checks after an update:**

  ```powershell
  $env:STRATA_COMPONENTS_DIR = $Feed
  & $Py "$T\strata.py" serve --profile C:\development\ai\Strata-data\qwen4-35b-st.json --plan   # "notes" empty
  Remove-Item Env:STRATA_COMPONENTS_DIR
  ```

  Then one request to `qwen4-35b-st`, and in `Strata-data\qwen4-35b-st.engine.log` a `strata mtp: draft layer loaded`
  line. Then a request to `qwenflash-st` again.

**0.2.32 (2026-12-15):** the release retires the standalone `strata-q4-lite` program on NVIDIA, and Qwen4 runs on the
main `strata`. Nothing had to change here: the component is still called `strata-q4-lite`, its package holds
`strata.exe`, and this GGUF already ran on that. The automatic move (`strata models move-to-main`) is for `.strata`
tiers only. `strata update` now names this engine `Engine for Qwen4-35B-A3B` (was `q4_lite`). All three engines went to
0.1.81 in one run of step 3. The log now says `1280 MiB reserved` although the config asks for 512; all 10,240 slots
still fit.

**0.2.35 (2026-12-20, from 0.2.32):** step 3 took all engines in one run: Flash-Next and Qwen4 0.1.81 -> 0.1.84, Inkling
0.1.81 -> 0.1.83 (the newest for each; 0.2.35 itself has new Qwen4 engines for AMD and the Mac only). The release notes say to run
`strata update` twice: that is for an installed Control. With this checkout and `--no-control`, once is enough.
`serve --plan` now has one note for this model, about the 1280 MiB kept free for Windows. It is expected.
From 0.2.33 setup, `strata update` or a load can replace an unmodified flat `expert-profile-40x256.bin` with a calibrated
one, which changes answers slightly (`STRATA_QWEN4_STRP_PROFILE=0` prevents it). It was not replaced here: the file was the
same before the update and after the first load.

**0.2.37 (2026-12-21, from 0.2.35):** only the Qwen4 engine was new (0.1.84 -> 0.1.89); Flash-Next stayed 0.1.84 and Inkling
0.1.83, so step 4 was skipped. `UPDATE.bat` said `inkling-2-mini-sq-20: refreshed to current defaults`: that is setup's own
`terminal\strata-inkling-2-mini-sq-20.json`, not `Strata-data\inkling.json`, which did not change. `manage.ps1 stop` printed
`ERROR: The process "<pid>" not found.` (a process that had already exited) and stopped everything.
- **The Qwen4 expert order was replaced on the first load.** `expert-profile-40x256.bin` was the flat order (unchanged through
  0.2.33-0.2.35). The serve start on 0.2.37 wrote a calibrated one 3 s before the engine started (same size, 40,361 bytes differ).
  By the 0.2.33 notes: top-1 97.66 -> 97.73%, no steady speed gain on 24 GB cards, ~1.5% of top words differ. Kept. The flat file is
  `expert-profile-40x256.bin.flat-20261221` next to it; copying it back (with `STRATA_QWEN4_STRP_PROFILE=0` set for llama-swap)
  should restore the old order, but that was not tried.
- New `serve --plan` note for Qwen4: lookup windows of up to 12 tokens with the KQP switches on (`STRATA_KQP_PARALLEL=1 active ...
  exact mode` in the log; `STRATA_LOOKUP_MAX_T=0` or `STRATA_KQP_PARALLEL=0` turns it off). The log now lists 31 sm_86 speed
  switches (19 on 0.1.84). Expert cache still 10,240 slots.

### Qwen4 v3 (`.strata` Balanced and Compact, tested 2026-12-13 on 0.2.30, deleted 2026-12-14)

On 0.2.30 step 3 said `Engine for q4_lite updated from 0.1.75.1 to 0.1.79.` and test-started it; the other engines stayed at
0.1.73, so step 4 was skipped. The release also has v3 files of Strata's own builds. They were in
`Strata-data\models\qwen4-35b-a3b\` (about 69 GB with the PLE table, the picture reader and the converted Balanced files) and
were slower than the GGUF here (`strata-bench.md`, 2026-12-13), so llama-swap never used them and they were
deleted on 2026-12-14 (models, the two `packs\qwen4-35b-a3b-*` folders and the launch configs). To test them again:

- **Set up with** (llama-swap stopped, `$env:STRATA_COMPONENTS_DIR = $Feed`):
  `strata.py launch --family qwen4-35b-a3b --model balanced --context 256k --vision off --parallel 1 --access local --port 8090 --tune skip --yes --no-tui`,
  then `strata launch --stop`. The run config is `%LOCALAPPDATA%\Strata\launch\balanced-256k.json` (`compact-256k.json`).
- **Balanced was installed without its MTP drafter**, with no warning, and `launch --mtp on` afterwards said "already installed
  with these choices" and still left it out. Check the config for `qwen4_mtp`. What fixed it: run
  `tools\qwen4_mtp_strata_rt.py --strata <models>\Qwen4-35B-A3B-MTP.strata --out <models>\main\balanced\mtp\rt`, then add
  `"qwen4_mtp": "<that rt folder>"`, `"qwen4_mtp_mode": "on"`, `"qwen4_mtp_spec": 2`. A ready config (its paths work again after a reinstall):
  `bench\results\strata-qwen4-v3-2026-12-13\src\balanced-v3-mtp.json`.

## Going back

```powershell
& $Manage stop
& "$Strata\START-HERE.bat" --rollback-engine    # swaps engine\.previous back in (run it again to go forward)
& $Manage start
```

`engine\.previous` holds one generation only. The next step 4 overwrites it. Old folders in
`terminal\engine-feed\engine\` can be deleted once the new engine has run for a while.

## Notes

- **UPDATE.bat while llama-swap runs:** it can still `git pull`, but it cannot replace a running engine (Windows
  locks the `.exe`). Stop the stack first if you expect it to replace the engine.
- **Log messages you can ignore:**
  `this engine was built for sm_0, sm_1, ... sm_9, but a graphics card in use is sm_86` is a false alarm (see
  `linux\strata-update.md`). Check `BUILD.json` yourself: if `archs` lists 86, the engine covers the RTX 3090.
- **Speed switches (from 0.1.65):** the log line
  `strata: sm_86 (Ampere): 14 exact speed switches on by default (STRATA_SM86_PERF=0 turns them off ...)` is for
  information only. Set `STRATA_SM86_PERF=0` only to compare against the old behaviour. (llmserver's RTX 4070
  logs the `sm_89 (Ada)` line instead.) 0.1.66 turns on 17: against 0.1.65 it adds `HC_UPMIX`, `Q80_ROWS1`,
  `EXP_MODE` and `PREFILL_CPU_SHARE_NT`, and drops `QFUSE`.
- **Log messages that mean the profile needs a fix:**
  `the config has a "vision" section but no --vision in its args: added --vision` means the profile's `args`
  lost `--vision` (setup can rewrite the profile). Add `"--vision"` back to `args`.
