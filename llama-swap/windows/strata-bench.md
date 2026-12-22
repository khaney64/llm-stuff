# Benchmarking a Strata update (devbox)

How to check whether a new Strata engine is faster on devbox, and the results of each update. Run it after
`strata-update.md`, when `terminal\engine` holds the new engine and `terminal\engine\.previous` the old one.

Machine: devbox, RTX 3090 24 GiB (sm_86, driver 616.92), i7-13700K, 96 GiB RAM, 2x Samsung 990 PRO, Windows 11.
Model: Qwen3.8-Flash-Next IQ3_S, config `C:\development\ai\Strata\terminal\strata-iq3_s.json` (DFlash2 drafting,
`--vram-reserve-mib 700`). This is the config `tools\strata_bench.py` picks by default. It is close to llama-swap's
`Strata-data\qwenflash-st.json`, but not the same (that one reserves 1600 MiB of VRAM).

## Short version

In an **admin** PowerShell:

```powershell
& C:\development\ai\llm-stuff\llama-swap\windows\strata-bench-ab.ps1
```

It stops llama-swap, then benches the old and the new engine back to back: a discarded warm-up, then old → new,
then new → old. It writes everything to `llm-stuff\bench\results\strata-ab-<date>\` (`summary.md` is the table)
and starts llama-swap again. About 2 minutes per run, so about 12 minutes for two engines.

The run that counts (used from 2026-11-24): llama-swap's 1600 MiB reserve (item 7), a 15-minute settle and two
warm-ups, so the slow start cannot reach the measured runs. About 30 minutes:

```powershell
$Out = "C:\development\ai\llm-stuff\bench\results\strata-ab-$(Get-Date -Format yyyy-MM-dd)-<new>-r1600"
New-Item -ItemType Directory -Force $Out | Out-Null
$c = Get-Content C:\development\ai\Strata\terminal\strata-iq3_s.json -Raw | ConvertFrom-Json
$i = [array]::IndexOf($c.args, '--vram-reserve-mib'); $c.args[$i + 1] = '1600'
$c | ConvertTo-Json -Depth 10 | Set-Content -Encoding utf8NoBOM "$Out\base-iq3_s-r1600.json"
& C:\development\ai\llm-stuff\llama-swap\windows\strata-bench-ab.ps1 -BaseConfig "$Out\base-iq3_s-r1600.json" `
    -OutDir $Out -SettleMinutes 15 -WarmupRuns 2
```

Read the two warm-up columns first. If the 4K prompt there is far below the measured columns (under about
1800 tok/s), the slow state reached the bench: check that forward and reverse still agree.

Then add a section to the results log below and commit `bench\results\strata-ab-<date>\` with it.

## Method, and why

1. **Same day, same config, only the engine changes.** The script writes one copy of the bench config per engine
   whose `exe` and `vision.exe` point at that engine's folder. `terminal\engine` is never swapped, and llama-swap
   is never pointed at an old engine.
2. **Both orders.** Every engine runs once forward and once in reverse. Only a difference that holds in both orders
   counts. On 2026-11-22 the forward series alone made the same engine look up to 2x slower or faster depending
   on its place in the queue (see "Slow start").
3. **Throw away the first run.** `-WarmupRuns 1` (the default) runs the first engine once and does not count it.
   If the forward and reverse numbers for one engine still differ by more than a few percent, run again, with
   `-SettleMinutes 15`.
4. **What the bench measures** (`terminal\tools\strata_bench.py`, suite 1, 3 runs per test, thinking off,
   temperature 0): short chat decode (100 tokens), 4K and 16K fresh prompts (prompt speed, first token), and a
   5-turn agent session with four tools (cache reuse, first token per turn, decode). Prompt speed has tight
   ranges (±2%). Decode ranges are wide (±20%), so a decode difference under about 10% is noise.
5. **Older engines.** Only one old engine is kept (`engine\.previous`). For one before that, download it from its
   GitHub release, check it, unpack it into its own folder and pass it with `-Engines`:

   ```powershell
   gh release download v0.2.16 -R Niko1221/Strata -p "strata-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz" -p SHA256SUMS.txt
   # compare (Get-FileHash <file>).Hash with SHA256SUMS.txt, then:
   tar -xzf strata-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz -C C:\temp\eng-0.1.62
   ```

   Which release holds which engine: `gh release view <tag> -R Niko1221/Strata --json assets -q '.assets[].name'`.
6. **Switches.** To test an environment switch, add a variant, for example
   `-Variants @(@{ name = "0.1.65-sm86off"; engine = "0.1.65"; env = @{ STRATA_SM86_PERF = "0" } })`.
   The engine log names the switches that are on by default (`sm_86 (Ampere): N exact speed switches ...`).
7. **Bench at llama-swap's VRAM reserve.** The default config reserves 700 MiB. At that reserve an engine without
   the 0.1.66 WDDM floor can fill the card so far that Windows pages GPU memory to RAM, and prompt speed falls by a
   third (2026-11-22 evening). Pass a copy of the config with `--vram-reserve-mib 1600` as `-BaseConfig`, like
   `bench\results\strata-ab-2026-11-22-0.1.66-r1600\base-iq3_s-r1600.json`.
8. **Don't compare with `docs\bench-results\` in the Strata checkout.** That is where the bench writes when run
   by hand. The 2026-11-18 report there (0.1.62, 923 tok/s at 4K) was very likely taken in the slow state: 0.1.62
   measured 1935 tok/s at 4K on 2026-11-22.

## Slow start

On 2026-11-22, right after llama-swap was stopped, the bench ran slow for about 15 minutes and recovered in steps
over several separate server starts: 4K prompt 651 → 865 → 907 → 1256 → 1250 → 1942 tok/s, then 1930-1960 for
the next five runs, whatever the engine. Each run starts a new server, so this was the machine's state, not the
engine warming up. The cause is not known:

- nothing is saved between runs (only per-process conversation spill files), and the experts are read into RAM
  unbuffered (`expert arena read unbuffered`), not through the file cache;
- the System, Application, Defender and Task Scheduler event logs show nothing for 13:15-13:45;
- the engine logs in the slow window show Windows memory commit almost used up (0.3-1.2 GiB left) and, on one run,
  low-VRAM warnings. The killed llama-swap engine had about 50 GB of RAM pinned. This is a guess, not a finding.

On 2026-11-24, with a 15-minute settle after `manage.ps1 stop`, it did not happen: the first warm-up already gave
4K 1860 tok/s and 16K 2754 tok/s, within 2% of the measured runs. `mem.csv` in that run's folder logs memory every
30 s. What it showed:

- Just before the stop, llama-swap's engine left 1.1 GiB of commit free. The pagefile had peaked at its full
  32 GB at some point, and the Memory Compression store held 5.5 GB.
- Within 10 s of the stop, free RAM was 67.6 GiB and free commit 68.2 GiB. The pagefile was back to 1.6 GB and
  nothing was paging in afterwards. The compression store only shrank to 5.3 GB over the 15 minutes.
- Every bench engine took free commit down to 0.1-1.1 GiB while it ran (both engines), and free RAM to 12-15 GiB.
  So each run sits at the commit limit, as llama-swap does. Whether the slow start needs that and something
  else at the same time is still unknown.

Still not checked: whether it happens every time without a settle. To check, run the script with
`-SettleMinutes 0 -WarmupRuns 0` straight after a stop and see whether the forward and reverse numbers agree.

## Results log

Newest first. Medians; `fwd`/`rev` are the forward and reverse series. Raw logs, `results.json` and per-run reports
are in the folder named in each section.

### 2026-12-21: 0.2.37 / Qwen4 engine q4_lite 0.1.89 (from 0.1.84)

Folder: `bench\results\strata-ab-2026-12-21-qwen4\`. 0.2.37 changed only the Qwen4 engine. Config `qwen4-35b-st-base.json`:
a copy of the live `Strata-data\qwen4-35b-st.json` (UD-IQ4_XS, 256K, int8 KV with 32K resident, MTP spec 3) with port 8090.
Both engines read the same calibrated `expert-profile-40x256.bin` (the 0.2.37 load had replaced the flat one, see
`strata-update.md`), so the engine is the only difference.

**Run with `STRATA_COMPONENTS_DIR` set**, as llama-swap sets it. The 0.2.37 Control then adds `--lookup-max-t 12` and
`STRATA_KQP_PARALLEL=1` to a single-chat start on a package whose `BUILD.json` has `verify_max_t` above 8 (0.1.89: 128;
0.1.84: none). Without the variable those two are never added, so the A/B would not measure what llama-swap runs. The
engine logs confirm it: 0.1.84 ran without both (as in its real 12-20 start), 0.1.89 with both, and the `0.1.89-nodef`
variant (`STRATA_LOOKUP_MAX_T=0`, `STRATA_KQP_PARALLEL=0`) without. 15-minute settle, 2 warm-ups (0.1.84), 22:31-22:43,
about 75 s per run. 10,240 expert slots in every start.

| Metric (fwd / rev) | 0.1.84 | 0.1.89 | 0.1.89, lookup 12 + KQP off |
| --- | ---: | ---: | ---: |
| 4K prompt tok/s | 4548 / 4435 | 5226 / 5103 | 5107 / 5205 |
| 4K first token (s) | 0.92 / 0.94 | 0.80 / 0.80 | 0.81 / 0.81 |
| 16K prompt tok/s | 4921 / 4928 | 5894 / 5869 | 5880 / 5787 |
| 16K first token (s) | 3.28 / 3.28 | 2.74 / 2.75 | 2.75 / 2.79 |
| agent turn first token (s) | 0.73 / 0.75 | 0.65 / 0.67 | 0.66 / 0.66 |
| chat decode tok/s | 234.2 / 216.4 | 236.4 / 229.2 | 232.2 / 225.8 |
| agent decode tok/s | 224.1 / 232.1 | 231.0 / 238.4 | 228.5 / 228.5 |
| chat first token (s) | 0.17 / 0.16 | 0.16 / 0.16 | 0.18 / 0.19 |

- **Prompt reading: +15% at 4K, +19% at 16K** (means of fwd and rev), in both orders; first tokens 13-16% sooner, agent
  turns ~10% sooner.
- **Writing: no change that holds.** The decode ranges per run are wide (about 195-305 tok/s across the prompts), and
  0.1.84's own fwd and rev differ by 8%.
- **The new Control defaults (lookup 12 + KQP) give nothing measurable here.** 0.1.89 with them off reads prompts as
  fast; the chat first token is 20-30 ms later without them, in both orders. The prompt gain is the engine's.

Kept: `qwen4-35b-st` on 0.1.89 with the Control's defaults.

### 2026-12-13: 0.2.30 / Qwen4 `.strata` v3 (Balanced, Compact) against the UD-IQ4_XS GGUF, engine q4_lite 0.1.79

Folder: `bench\results\strata-qwen4-v3-2026-12-13\`, made with the new `strata-bench-configs.ps1` (like `strata-bench-ab.ps1`,
but it compares run configs, so different models). 0.2.30 changed only the Qwen4 engine (0.1.75.1 -> 0.1.79) and brought v3
files of Compact (15.3 GB) and Balanced (24.9 GB). No v2 file was ever on this PC, so v3 is compared with the GGUF that
llama-swap serves, not with v2. All at 256K, int8 KV, pictures off, 2 warm-ups, 3 runs per test, 23:19-23:39. llama-swap
had been stopped 16 minutes before.

| Metric (fwd / rev) | GGUF, 0.1.75.1 | GGUF, 0.1.79 | Balanced v3 + MTP | Balanced v3 as installed (no MTP) | Compact v3 |
| --- | ---: | ---: | ---: | ---: | ---: |
| chat decode tok/s | 218.6 / 212.0 | 215.7 / 210.6 | 140.4 / 145.9 | 105.8 / 112.5 | 146.4 / 138.6 |
| agent decode tok/s | 221.0 / 220.7 | 222.8 / 215.8 | 144.8 / 139.0 | 112.5 / 111.3 | 152.7 / 141.1 |
| 4K prompt tok/s | 4213 / 4179 | 4271 / 4260 | 2876 / 2855 | 2902 / 2909 | 2923 / 2926 |
| 16K prompt tok/s | 4655 / 4631 | 4715 / 4696 | 3200 / 3199 | 3263 / 3225 | 2771 / 2771 |
| 32K prompt tok/s | 4626 / 4566 | 4682 / 4642 | 3197 / 3191 | 3236 / 3229 | 2699 / 2705 |
| 32K first token (s) | 6.98 / 7.04 | 6.90 / 6.94 | 10.05 / 10.09 | 9.94 / 9.97 | 11.91 / 11.89 |
| agent turn first token (s) | 0.79 / 0.80 | 0.77 / 0.78 | 1.15 / 1.10 | 1.10 / 1.08 | 1.08 / 1.10 |

Result: **the GGUF is clearly faster than both v3 builds here, in both orders.** Balanced v3 with MTP decodes about a third
slower and reads prompts about a third slower. Compact v3 decodes about a third slower and reads 16K-32K prompts 41-42% slower.
The engine update itself (GGUF, 0.1.75.1 -> 0.1.79) is +1-2% on prompts in both orders and unchanged in decode.

- Balanced v3 does not fit the card at 256K, so Strata chose its new main route (`strata.exe`, experts that do not fit in RAM):
  8,247 of 10,240 expert slots on the card with MTP, 8,479 without. The GGUF and Compact v3 keep all 10,240 on the card.
- Compact v3 runs on the other program (`strata-q4-lite.exe`, prefill chunk 1024). Its main route
  (`STRATA_QWEN4_ON_MAIN=1`) was not tested.
- Both v3 builds were set up with the larger PLE table (Q8_0, 21.8 GB); the GGUF uses its own 11.5 GB one. Not separated.
- Balanced was installed without its MTP drafter, see "Qwen4 v3" in `strata-update.md`. MTP is worth +25-33% decode.

Standard benchmark after it (`standard-*`, thinking on, model files not hashed, so "nonconforming"): decode at prompt-16k
198.8 (GGUF) / 134.7 (Balanced + MTP) / 134.7 (Compact) tok/s. Sanity 11/12, 10/12, 11/12. Every miss (I2; I2, I3; R4) has the
right values inside a ```` ```json ```` fence. **This does not measure quality:** v3 is made with quantization-aware training and
could answer better than IQ4_XS; nothing here tested that.

Kept: `qwen4-35b-st` stays on the GGUF, now on engine 0.1.79. The v3 files were deleted on 2026-12-14.

### 2026-12-06: 0.2.28 / Qwen4 engine q4_lite 0.1.75.1 (from 0.1.74)

Folder: `bench\results\strata-ab-2026-12-06-qwen4\`. The first Qwen4 A/B. The update changed only the Qwen4 engine
(`strata-q4-lite`, in `engine-feed\shapes\q4_lite\engine\`); `terminal\engine` stayed on 0.1.73, so the usual
Qwen3.8-Flash-Next A/B had nothing to compare. Config `qwen4-35b-st-base.json`: a copy of `Strata-data\qwen4-35b-st.json`
(UD-IQ4_XS, 128K, int8 KV with 32K resident, MTP, Strata's own `--vram-reserve-mib 512`) with port 8090. The script
replaces its `"exe": "component:strata-q4-lite"` with each version's `strata.exe`; `serve --plan` showed both keep MTP.
Run with `-Engines` (both feed folders), a 15-minute settle and 2 warm-ups (0.1.74), 21:12-21:19. About 70 s per run:
Qwen4 loads in seconds from the file cache and decodes at ~210 tok/s. A CPU-only video render (`stab_warp.py`, ~2.7
cores) ran through all six runs; it was not on the GPU.

| Metric (fwd / rev) | 0.1.74 | 0.1.75.1 |
| --- | ---: | ---: |
| 4K prompt tok/s | 3303 / 3285 | 4070 / 4089 |
| 4K first token (s) | 1.24 / 1.25 | 1.01 / 1.01 |
| 16K prompt tok/s | 3581 / 3597 | 4479 / 4462 |
| 16K first token (s) | 4.53 / 4.50 | 3.64 / 3.63 |
| chat decode tok/s | 211.0 / 208.1 | 206.4 / 216.3 |
| chat first token (s) | 0.17 / 0.18 | 0.18 / 0.18 |
| agent decode tok/s | 213.7 / 209.8 | 213.2 / 210.9 |
| agent turn first token (s) | 0.96 / 0.97 | 0.81 / 0.80 |

Result: **prompt reading +23-25% on 0.1.75.1, in both orders**; decode unchanged. 4K prompt +23.2% fwd / +24.5% rev,
16K +25.1% / +24.0%, so time to first token drops 18-20% at 4K and 16K and ~16% per agent turn. The two warm-ups (0.1.74)
read 3349-3354 tok/s at 4K, the same as the measured 0.1.74 runs, so no slow start. Decode is within the usual spread
(both ~210 tok/s). Both engines: the same 19 sm_86 switches, every expert in the GPU cache (10,240 slots, 16.25 GiB, so
the CPU prefill share is not armed), ~1,765 MiB VRAM free after loading. The one new log line on 0.1.75.1 is
`the lent prompt buffers are sized for the request's own short last chunk (... STRATA_PREFILL_TAIL_LOAN=0 keeps the floor's)`,
a likely source of the prefill gain (not tested separately).

Kept: 0.1.75.1 with its defaults (the server starts the newest folder). llama-swap was started again by the script.

Then Strata's standard benchmark on the live profile (`strata bench run --profile Strata-data\qwen4-35b-st.json`,
standard-v1, track custom, `STRATA_COMPONENTS_DIR` = engine-feed, so 0.1.75.1), 21:20-21:21, started right after
llama-swap was stopped again. Folder: `bench\results\strata-standard-2026-12-06-qwen4\`. Complete, 21 of 21 requests,
52 s after the load. Thinking on at xhigh: prompt-4k 4,200 tok/s (TTFT 0.98 s), prompt-16k 4,630 tok/s (TTFT 3.58 s),
decode 192-216 tok/s; all 9 performance requests reached the 512-token cap. Sanity **10/12** (instruction 3/4,
retrieval 3/4, tool calls 4/4). The two misses, I2 and R4, have the right values (`[-4, 1, 2, 9]`,
`{"north": "N-124", "south": "S-875"}`) inside a ```` ```json ```` fence, which the strict JSON check rejects. The
protocol is Strata's Qwen3.8 one (`strata-qwen38-thinking-v1-draft.1`), run here on Qwen4.

### 2026-12-04: 0.2.27 / engine 0.1.73 (from 0.1.72)

Folder: `bench\results\strata-ab-2026-12-04-0.1.73-r1600\`. The standard run: `--vram-reserve-mib 1600`
(`base-iq3_s-r1600.json`, its args identical to the 12-03 run's), a 15-minute settle, 2 discarded warm-ups (0.1.72),
15:46-15:57. Both engines run by the 0.2.27 server. The warm-ups gave 4K 1835 / 1842 tok/s, above the 1800 slow-state
mark but below 12-03's 1920.

| Metric (fwd / rev) | 0.1.72 | 0.1.73 |
| --- | ---: | ---: |
| 4K prompt tok/s | 1833 / 1898 | 1870 / 1892 |
| 4K first token (s) | 2.23 / 2.14 | 2.18 / 2.16 |
| 16K prompt tok/s | 2747 / 2725 | 2742 / 2745 |
| 16K first token (s) | 5.89 / 5.95 | 5.89 / 5.88 |
| chat decode tok/s | 92.3 / 88.4 | 93.2 / 88.3 |
| chat first token (s) | 0.36 / 0.37 | 0.39 / 0.37 |
| agent decode tok/s | 96.9 / 103.0 | 95.8 / 107.4 |
| agent turn first token (s) | 1.92 / 1.94 | 1.93 / 1.95 |

Result: **no measurable change.** No difference holds in both orders. 4K prompt rose through the whole series,
whatever the engine (1835 → 1842 → 1833 → 1870 → 1892 → 1898), so fwd 0.1.73's +2.0% is the run's position, and in
reverse the two engines are within 0.3%. 4K prompt read 2-6% below 12-03 for both engines; 16K matches 12-03. Decode
differences are inside the ±20% decode spread. Both engines turn on the same 17 sm_86 switches, with 7,471-7,489
expert cache slots and a 5,632-6,144 MiB conversation cache. No WDDM or low-VRAM warnings. The release notes give no
Qwen speed change for 0.1.73 (its changes are Ling, Inkling and Intel).

Not benched: Inkling 0.1.72 vs 0.1.73. After the update it kept the same 51,968 tokens of K/V in VRAM, and 0.2.25 adds a
conversation cache on disk (`--conversation-cache-gb 8`, see `strata-update.md`).

Kept: 0.1.73 with its defaults. Nothing was changed in the profile. llama-swap was started again by the script.

### 2026-12-03: 0.2.24 / engine 0.1.72 (from 0.1.70)

Folder: `bench\results\strata-ab-2026-12-03-0.1.72-r1600\`. The standard run: `--vram-reserve-mib 1600`
(`base-iq3_s-r1600.json`, its args identical to the 11-26 run's), a 15-minute settle, 2 discarded warm-ups (0.1.70),
13:46-13:57. No slow start: the warm-ups gave 4K 1922 / 1920 tok/s. 0.1.70 (0.2.23) was not benched against 0.1.69
on its own update, so this compares across two releases of the engine, both run by the 0.2.24 server.

| Metric (fwd / rev) | 0.1.70 | 0.1.72 |
| --- | ---: | ---: |
| 4K prompt tok/s | 1938 / 1967 | 1969 / 1975 |
| 4K first token (s) | 2.11 / 2.07 | 2.07 / 2.06 |
| 16K prompt tok/s | 2736 / 2740 | 2732 / 2715 |
| 16K first token (s) | 5.90 / 5.89 | 5.91 / 5.96 |
| chat decode tok/s | 90.7 / 85.5 | 89.7 / 93.8 |
| chat first token (s) | 0.39 / 0.39 | 0.38 / 0.38 |
| agent decode tok/s | 103.3 / 97.9 | 107.1 / 99.0 |
| agent turn first token (s) | 1.88 / 1.86 | 1.84 / 1.90 |

Result: **no measurable change.** The only difference in both orders is 4K prompt, +1.6% fwd and +0.4% rev. The
fwd 0.1.70 run came first after the warm-ups, which read 1920, so it was probably still rising. 0.1.70's own rev run
(1967) matched 0.1.72. Decode differences are inside this bench's ±20% decode spread. The release's one Qwen row
(RTX A6000, 50.0 -> 52.1 tok/s) did not show here. Both engines turn on the same 17 sm_86 switches, with
7,498-7,533 expert cache slots and a 5,120-5,888 MiB conversation cache. No WDDM or low-VRAM warnings.

The 0.2.24 FP8 K/V default (`--kv auto`) is Inkling only. This config, like `qwenflash-st.json`, sets `--kv int8`.

The pagefile is now 230 GB (it was 32 GB on 11-24) and its peak use since boot was 202 GB. The OS reports 320 GiB of
commit, so free commit in `summary.md` reads 254-257 GiB instead of the 0.1-1.6 GiB of earlier runs. What grew it is
not known; the bench ran with 68-70 GiB of RAM free and the numbers match 11-26, so it did not affect this run.

Kept: 0.1.72 with its defaults. Nothing was changed in the profile. llama-swap was started again by the script.

### 2026-11-28: Inkling-2-Mini setup D at 160K (engine strata-inkling 0.1.70)

Setup D from the next section (SQv2-20, `--kv fp8`, DFlash 2, `--vision off`, `--vram-experts-gb 14.66`) with
`--max-context 163840` instead of 131072, to see whether coding sessions can go past 128K (Hermes compacts at 75%).
Started with `strata.py serve` from `inkling.json` with the context changed, port 8090, llama-swap stopped, one run,
12:09-12:31. Folder: `bench\results\inkling-sqv2-20-160k-2026-11-28\` (`run-config.json`, the engine log, `bench\`,
`needles.json` and the script).

| Metric | D at 128K | D at 160K |
| --- | ---: | ---: |
| conversation memory on the card (tokens) | 49,152 | 46,592 |
| conversation memory in host RAM | 1,320 MiB | 1,889 MiB |
| chat decode tok/s | 98.2 | 98.2 |
| chat decode min-max | 92.6-168.4 | 93.0-174.6 |
| 4K prompt tok/s | 2093 | 2141 |
| 16K prompt tok/s | 1985 | 1998 |
| 32K prompt tok/s | 1832 | 1848 |
| 32K first token (s) | 17.62 | 17.48 |
| agent decode tok/s | 87.4 | 89.0 |
| agent turn first token (s) | 2.15 | 2.15 |
| agent cache hit % | 70.8 | 70.8 |
| drafts accepted | 1172 / 1810 | 1174 / 1811 |

Long context, `tools\needle_bench.py --lengths 32k,64k,120k,150k --depths 10,50,90`. Median time of the 3 depths:

| Prompt tokens | Found at 160K | D at 128K | D at 160K |
| ---: | :---: | ---: | ---: |
| 34,461 | 3 of 3 | 23.1 s | 23.0 s |
| 66,580 | 3 of 3 | 51.9 s | 52.2 s |
| 125,956 | 3 of 3 | 126.4 s | 127.9 s |
| 157,351 | 3 of 3 | - | 180.4 s |

Result: **160K costs nothing measurable.** Every speed is within this bench's run-to-run spread of the 128K run, and
the drafter accepted the same share. 2,560 fewer tokens of conversation memory fit on the card; the rest goes to host
RAM (1.9 GB at 160K). Recall held at 157K. A cold read of a full 157K prompt takes 3 minutes (about 870 tok/s over
the whole request); later turns of a session reuse what was read.

Kept: `Strata-data\inkling.json` now has `--max-context 163840`, so Hermes compacts at about 120K instead of 96K.
Not tried: more than 160K.

### 2026-11-28: Inkling-2-Mini SQv2-20 at 128K: DFlash 2 and fp8 KV (engine strata-inkling 0.1.70)

Strata 0.2.23 brought a new model file (`Inkling-2-Mini-SQv2-20.strata`) and the DFlash 2 drafter
(`dflash2.safetensors`, replaces DSpark). Four setups, all SQv2-20, 131072 context, `--vision off`,
`--vram-experts-gb 14.66`, port 8090, llama-swap stopped. One run each, 11-27 23:14 to 11-28 00:11.
Folder: `bench\results\inkling-sqv2-20-128k-matrix-2026-11-28\` (one subfolder per run with `run-config.json`, the
engine log, `bench\`, `needles.json`, and the two scripts that ran it).

- A and C were started with `strata launch ... --drafting off --kv fp16|fp8`.
- B and D are A's and C's run configs with `"drafting": "dflash2"` and launch's `--draft off` removed, started with
  `strata.py serve --profile` (as llama-swap does). **launch bug:** `--drafting dflash2` keeps a `--draft off` that
  is already in the run config it starts from (from an earlier `--drafting off` run, or from setup's own
  `strata-inkling-2-mini-sq-20.json`). The engine then starts without a drafter. Check the `engine started` line
  for `--draft dflash2`.

| Metric | A: off, fp16 | B: DFlash 2, fp16 | C: off, fp8 | D: DFlash 2, fp8 |
| --- | ---: | ---: | ---: | ---: |
| conversation memory on the card (tokens) | 32,000 | 25,856 | 67,584 | 49,152 |
| chat decode tok/s | 81.1 | 97.6 | 79.3 | 98.2 |
| chat decode min-max | 80.3-81.3 | 91.1-169.6 | 78.8-79.8 | 92.6-168.4 |
| chat first token (s) | 0.10 | 0.10 | 0.10 | 0.11 |
| 4K prompt tok/s | 2175 | 2136 | 2115 | 2093 |
| 16K prompt tok/s | 2052 | 2024 | 2024 | 1985 |
| 32K prompt tok/s | 1883 | 1846 | 1862 | 1832 |
| 32K first token (s) | 17.14 | 17.49 | 17.33 | 17.62 |
| agent decode tok/s | 74.2 | 93.9 | 72.5 | 87.4 |
| agent decode min-max | 71.6-78.3 | 70.3-101.3 | 66.6-74.8 | 65.9-101.6 |
| agent turn first token (s) | 2.07 | 2.11 | 2.11 | 2.15 |
| agent cache hit % | 70.9 | 70.8 | 70.9 | 70.8 |
| drafts accepted | - | 1200 / 1851 | - | 1172 / 1810 |

Long context, `tools\needle_bench.py --lengths 32k,64k,120k --depths 10,50,90`. Median time of the 3 depths:

| Prompt tokens | A | B | C | D |
| ---: | ---: | ---: | ---: | ---: |
| 34,461 | 22.5 s | 23.1 s | 22.8 s | 23.1 s |
| 66,580 | 54.7 s | 56.8 s | 49.9 s | 51.9 s |
| 125,956 | 139.7 s | 145.9 s | 120.8 s | 126.4 s |

All four found 9 of 9, with the same answer text.

Result: **D (DFlash 2 + fp8) is the best overall.**

- **DFlash 2** decodes about 20% faster (chat 81 to 98 tok/s, agent 74 to 94 with fp16). The drafter takes 432 MiB
  of VRAM, so less conversation memory fits on the card and long cold prompts read 4-5% slower.
- **fp8 conversation memory** fits about twice the tokens on the card (32,000 to 67,584 without a drafter). That
  makes a full 126K prompt about 14% faster (140 to 121 s). Short prompts read 1-3% slower. Precision: the needle
  answers did not change; no perplexity or coding-quality test was run on Inkling with fp8 alone.
- **D against A:** decode +18-21%, 126K cold read 10% faster (140 to 126 s), prompts up to 32K 2-4% slower.
- **The decode gain may be smaller in real use.** The bench runs with thinking off at temperature 0; Hermes coding
  runs thinking at temperature 1.0. The drafter's spread is wide (66 to 170 tok/s per request).
- **The memory on the card moves with free VRAM.** Through llama-swap, D's config kept 47,872 tokens on the card
  (3.38 GiB free) against 49,152 in the bench run (3.41 GiB).

Kept: `Strata-data\inkling.json` is now setup D (SQv2-20, `--kv fp8`, `"drafting": "dflash2"`, no `--draft off`)
behind llama-swap as model `inkling`. The first request took 16 s including the load. A short coding answer decoded at
130 tok/s, with 57 of 77 drafted tokens accepted. Before this it ran SQ-20 with fp16 and drafting off (the 11-27
section below).

### 2026-11-27: Inkling-2-Mini SQ-20 at 128K (engine strata-inkling 0.1.70)

A different family, not an engine A/B. Goal: coding sessions at 128K or more (Hermes compacts at 75%).
Folders: `bench\results\inkling-sq20-128k-2026-11-27\` (pictures on) and
`bench\results\inkling-sq20-128k-novision-2026-11-27\` (`--vision off`). Each has `bench\` (strata_bench.py
`--long`), `needles.json` and the logs.

Set up with `strata launch --family inkling-2-mini --model SQ-20 --context 128k --port 8090` from the source
checkout (Strata 0.2.22). Inkling has its own engine package in
`%LOCALAPPDATA%\Strata\components\shapes\inkling2\engine\`; `terminal\engine` is not used. llama-swap was stopped
from 21:45. The benches ran from about 22:05, so after the slow-start window. One run of each setup, run against the
launched server with `--url`, so the server's settings are the launch's, not `strata-iq3_s.json`'s.

| Metric | pictures on | pictures off | qwenflash-st 0.1.69 (11-26, fwd) |
| --- | ---: | ---: | ---: |
| chat decode tok/s | 80.6 | 80.2 | 91.5 |
| chat first token (s) | 0.11 | 0.11 | 0.38 |
| 4K prompt tok/s | 2166 | 2140 | 1951 |
| 16K prompt tok/s | 2052 | 2030 | 2698 |
| 16K first token (s) | 7.89 | 7.99 | 5.99 |
| 32K prompt tok/s | 1889 | 1864 | - |
| 32K first token (s) | 17.10 | 17.34 | - |
| agent decode tok/s | 74.9 | 73.8 | 103.9 |
| agent turn first token (s) | 2.01 | 2.03 | 1.88 |
| agent cache hit % | 70.7 | 70.7 | - |

Long context, `tools\needle_bench.py --lengths 32k,64k,120k --depths 10,50,90` (thinking at the model's default,
`low`). Time is the whole request:

| Prompt tokens | Found | Time, pictures on / off |
| ---: | :---: | ---: |
| 34,461 | 3 of 3 | 23 / 23 s |
| 66,580 | 3 of 3 | 51 / 52 s |
| 126,307 | 3 of 3 | 131 / 132 s |

Result: **it works at 128K on the 3090, with one limit**. All the experts fit on the card (`experts=3072 VRAM / 0
host`, 14.66 GB), but the conversation memory does not: `global KV = 47360 VRAM + 83712 mapped host tokens (2616
MiB host RAM)`. Prompt reading falls from about 2,170 tok/s at 4K to about 960 tok/s at 126K (prompt tokens over the
whole request time), so a cold read of a full 128K conversation takes about 2 minutes. Recall held at every depth. The
server also cut the prompt chunk to 512 tokens (`4025 MiB free after the experts`).

- **Pictures off changes nothing.** The picture reader goes on the card only with the first picture, so free VRAM
  after load was 4025 MiB with pictures on and 4030 MiB with them off. The two columns are within 1-2%, which is
  also this bench's run-to-run spread.
- **DSpark drafting is off.** launch's probe measured 0.99x (32K) and 1.00x (128K) at about 80 tok/s plain decoding,
  below its 1.10x bar. The docs say it pays off on cards that keep experts in RAM, not on this one.
- **Not tried yet:** `--kv q4_0` (about twice the tokens on the card), and 150-160K context (launch's plan accepts
  160K; more of the conversation would go to RAM).

Kept: `Strata-data\inkling.json` (the launch's run config: SQ-20, 131072 context, `--vram-experts-gb 14.66`,
drafting off, no picture reader, port 8082) behind llama-swap as model `inkling` in `configs\devbox.yaml`. Through
llama-swap the first request took 28 s including the load, and the engine log gave the same split (48128 VRAM +
82944 host tokens).

### 2026-11-26: 0.2.22 / engine 0.1.69 (from 0.1.67)

Folder: `bench\results\strata-ab-2026-11-26-0.1.69-r1600\`. The standard run: `--vram-reserve-mib 1600`
(`base-iq3_s-r1600.json`, its args identical to the 11-24 run's), a 15-minute settle, 2 discarded warm-ups (0.1.67).
No slow start: the warm-ups gave 4K 1927 / 1917 tok/s.

| Metric (fwd / rev) | 0.1.67 | 0.1.69 |
| --- | ---: | ---: |
| 4K prompt tok/s | 1944 / 1982 | 1951 / 1941 |
| 16K prompt tok/s | 2703 / 2712 | 2698 / 2712 |
| 16K first token (s) | 5.97 / 5.96 | 5.99 / 5.96 |
| chat decode tok/s | 90.9 / 87.4 | 91.5 / 89.8 |
| chat first token (s) | 0.39 / 0.39 | 0.38 / 0.37 |
| agent decode tok/s | 102.0 / 101.3 | 103.9 / 102.9 |
| agent turn first token (s) | 1.94 / 1.86 | 1.88 / 1.90 |

Result: **no measurable change**, as expected: 0.2.22 has no Qwen engine change on NVIDIA. No difference holds in
both orders. 0.1.67's last run (rev) read 4K 2% higher than its first, and 0.1.69 sat between the two. Both
engines turn on the same 17 sm_86 switches, with 7,376-7,444 expert cache slots. No WDDM or low-VRAM warnings.

From 0.2.22 the server sizes the conversation cache from free RAM (#7044). Here that gave 4096-5120 MiB, varying
from start to start, and the same for both engines, because the server, not the engine, decides it. llama-swap's
profile gets the same (4096 MiB at the first start). Free commit during the runs was 0.4-1.6 GiB, about the same as
on 11-24 (0.1-1.1 GiB, before this change), so the cache did not make the commit limit worse.

The pagefile held 3.8 GB when the stack was stopped, before the bench started. That was left over from two days of
llama-swap running, and the cause is not known. It reached 6.2 GB during the bench. The bench numbers match 0.1.67,
so this is an observation, not a change between versions.

Kept: 0.1.69 with its defaults. Nothing was changed in the profile.

### 2026-11-24: 0.2.21 / engine 0.1.67 (from 0.1.66)

Folder: `bench\results\strata-ab-2026-11-24-0.1.67-r1600\`. Config `--vram-reserve-mib 1600`
(`base-iq3_s-r1600.json`, otherwise the same as `terminal\strata-iq3_s.json`). It ran after a 15-minute settle,
with 2 discarded warm-ups (0.1.66), and llama-swap was stopped throughout.

| Metric (fwd / rev) | 0.1.66 | 0.1.67 |
| --- | ---: | ---: |
| 4K prompt tok/s | 1886 / 1902 | 1897 / 1887 |
| 16K prompt tok/s | 2753 / 2739 | 2748 / 2741 |
| 16K first token (s) | 5.86 / 5.90 | 5.88 / 5.89 |
| chat decode tok/s | 93.8 / 91.8 | 93.0 / 91.4 |
| chat first token (s) | 0.38 / 0.37 | 0.37 / 0.37 |
| agent decode tok/s | 106.4 / 105.7 | 101.1 / 101.9 |
| agent turn first token (s) | 1.89 / 1.89 | 1.87 / 1.90 |

Result: **no measurable change**, as the release notes say for Qwen. Prompt speed and first-token times match within
1%. Agent decode is 4-5% lower in both orders, but its ranges are ±20% (81-131 tok/s), so that is noise. Both
engines turn on the same 17 sm_86 switches. Expert cache: 7,330-7,439 slots on 0.1.66 and 7,439-7,524 on 0.1.67
(it varies from start to start). No WDDM or low-VRAM warnings were logged. 0.1.67's Qwen change is an accuracy
fix in prompt reading (#6776), which can change answers after a few tokens. This bench does not check answers.

Kept: 0.1.67 with its defaults. Nothing was changed in the profile.

### 2026-11-22 (evening): 0.2.20 / engine 0.1.66 (from 0.1.65)

Two runs, both with `STRATA_SM86_PERF=0` on 0.1.66 as a variant:

- `bench\results\strata-ab-2026-11-22-0.1.66\`: the default bench config (`--vram-reserve-mib 700`), after a
  15-minute settle.
- `bench\results\strata-ab-2026-11-22-0.1.66-r1600\`: the same config with `--vram-reserve-mib 1600`, as in
  llama-swap's `qwenflash-st.json` (`base-iq3_s-r1600.json` in the folder). **This is the one that counts.**

At 1600 MiB (fwd / rev):

| Metric | 0.1.65 | 0.1.66 | 0.1.66 sm86off |
| --- | ---: | ---: | ---: |
| 4K prompt tok/s | 1935 / 1943 | 1902 / 1907 | 1913 / 1919 |
| 16K prompt tok/s | 2697 / 2651 | 2753 / 2732 | 2721 / 2711 |
| 16K first token (s) | 5.98 / 6.10 | 5.86 / 5.91 | 5.93 / 5.97 |
| chat decode tok/s | 98.3 / 89.5 | 96.3 / 88.4 | 79.8 / 77.0 |
| chat first token (s) | 0.36 / 0.36 | 0.37 / 0.39 | 0.43 / 0.44 |
| agent decode tok/s | 104.5 / 106.2 | 102.7 / 99.4 | 92.5 / 93.8 |
| agent turn first token (s) | 1.97 / 1.96 | 1.91 / 1.93 | 2.00 / 2.00 |

Result: **no measurable change at llama-swap's settings.** 0.1.66 against 0.1.65: 4K prompt -2%, 16K prompt +2-3%,
decode the same within noise. The release notes' CUDA speedups do not show here.

`STRATA_SM86_PERF=0` (all 17 sm_86 switches off): prompt speed the same, chat decode 13-17% lower and agent decode
6-10% lower in both orders, and the same direction in the 700 MiB run. The switches help decode; keep them on.

At 700 MiB, 0.1.66 read +45% (4K) and +54% (16K) over 0.1.65, in both orders. That is the reserve, not the engine:

- 0.1.66 adds a Windows WDDM floor: `keeping 1280 MiB VRAM reserve (was 700 MiB) so the driver does not page GPU
  memory to host RAM`, so it ran with ~7,570 expert slots. 0.1.65 kept 700 MiB and filled 8,251 slots (15.65 GiB),
  and its 4K prompt fell to 1320 tok/s.
- That morning, 0.1.65 with the same 700 MiB config measured 1957 tok/s. Its engine log was not kept, so why it did
  not page then is not known (free VRAM at start decides the slot count).
- Even at 1600 MiB, 0.1.65 warned twice that under 1024 MiB of VRAM was free at the start of a request. 0.1.66
  did not.

The server picks `--draft-conf` from the slot count (`CONF_STEPS` in `terminal\strata_control\drafting.py`): 0.5 at
700 MiB, 0.7 at 1600 MiB. That is one more reason to bench at the reserve llama-swap uses.

From 0.2.20, `strata_bench.py`'s agent test sends the repo's own documents instead of generated filler (#6628), so
agent rows are not comparable with earlier sections (agent first token 1.15 s -> 1.9 s on the same engine).

Kept: 0.1.66 with its defaults. Nothing was changed in the profile.

### 2026-11-22: 0.2.19 / engine 0.1.65 (from 0.1.64)

Folder: `bench\results\strata-ab-2026-11-22\`. Engines 0.1.62 (v0.2.16 release), 0.1.64 (`engine\.previous`),
0.1.65 (`engine`), and 0.1.65 with `STRATA_VERIFY_DEVICE_HITS=0` (a new sm_86 default that sets `pcie_frac` to 0).
This run was done by hand before the script existed, and its forward series was in the slow state. Only the reverse
series is clean:

| Metric (reverse series) | 0.1.62 | 0.1.64 | 0.1.65 | 0.1.65 vdh0 |
| --- | ---: | ---: | ---: | ---: |
| 4K prompt tok/s | 1935 | 1928 | 1957 | 1940 |
| 16K prompt tok/s | 2614 | 2632 | 2685 | 2690 |
| 16K first token (s) | 6.19 | 6.14 | 6.03 | 6.00 |
| chat decode tok/s | 89.1 | 95.3 | 100.0 | 89.9 |
| chat first token (s) | 0.39 | 0.40 | 0.35 | 0.39 |
| agent decode tok/s | 116.3 | 110.4 | 118.8 | 118.3 |
| agent turn first token (s) | 1.17 | 1.16 | 1.15 | 1.15 |

Result: **no measurable change.** 0.1.65 against 0.1.62: prompt +1% (4K) and +3% (16K), chat decode +12% (inside
the decode noise), agent decode +2%. The release notes claim +12-26% prompt and +13-20% decode for RTX 30 cards
(sm_86); this box does not show it. `STRATA_VERIFY_DEVICE_HITS=0` made no difference. In the slow window
`STRATA_SM86_PERF=0` (all 14 sm_86 switches off) gave 4K 865 tok/s and chat decode 39 tok/s; that run was not
repeated in a clean state.

Kept: 0.1.65 with its defaults. Nothing was changed in the profile.
