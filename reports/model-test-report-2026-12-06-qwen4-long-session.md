# Model Test Report: Qwen4-35B-A3B in a long coding session, 2026-12-06

Does Qwen4 slow down at high context? The question came from a Hermes run of the 3H Downloader task on 2026-12-04
(11:00-14:00), which felt much slower on Qwen4 than on `qwenflash-st`. That run used llama-swap's **`qwen4-35b`
(llama.cpp)**: `qwen4-35b-st` (Strata) was set up that evening. This report runs the same growing session on four
setups: Strata Qwen4 on the new engine `strata-q4-lite` 0.1.75.1 and on 0.1.74, Strata Qwen3.8-Flash-Next
(`qwenflash-st`), and llama.cpp Qwen4 (`qwen4-35b`).

## TL;DR

- **The slowdown is llama.cpp's.** Its Qwen4 decode falls by a third as the context grows: 98 tok/s at 19K, 73 at 62K,
  66 at 82K. An 800-token answer at 83K takes ~12 s.
- **Strata does not slow down with context.** Qwen4 decodes at 208-238 tok/s from 19K to 120K, Qwen Flash at
  108-124 tok/s. Both keep only 32K of the K/V on the card and stream the rest from pinned RAM; that costs no
  measurable speed here.
- **Strata Qwen4 runs the session about 2x faster than either alternative.** To 62K (the turns all four share):
  22.8 s on Strata Qwen4 0.1.75.1, 41.1 s on llama.cpp Qwen4, 43.6 s on Strata Qwen Flash.
- **0.1.75.1 is 12% faster than 0.1.74 over the whole session** (50.4 s against 57.4 s), all of it in prompt reading:
  each file turn starts 19-20% sooner. Decode is the same.
- **All prompt caches work.** Follow-ups at the top of the context compute only the new tokens and start in
  0.15-0.55 s.

## Setup

RTX 3090 (24 GB, sm_86) on devbox, 96 GB RAM. `bench/long_session.py` (the session of the 11-21 Qwen Flash report,
section 5): each turn pastes TensorFold `.zig` files and asks for up to 800 tokens of code, thinking off, greedy. The
context grows through ~19K, 36K, 62K, 98K and 119K, then two short follow-ups; the full history is resent every turn.
One session per setup, 22:02-22:09, each on a standalone server on `:8082` with llama-swap stopped, after one warm-up
request.

| Setup | Engine | Context | K/V | Drafting |
| --- | --- | --- | --- | --- |
| Strata Qwen4 (`qwen4-35b-st` profile) | `strata-q4-lite` 0.1.75.1 / 0.1.74 | 131,072 (32,768 on the card) | int8 | MTP + suffix |
| Strata Qwen Flash (`qwenflash-st` profile) | `strata` 0.1.73 | 204,800 (32,768 on the card) | int8 | MTP + suffix |
| llama.cpp Qwen4 (`qwen4-35b`, `server.ps1`) | b12991 | 85,000 | q8_0 | none |

Qwen4 on both engines reads the same file, Unsloth UD-IQ4_XS. llama.cpp's 85K context stops its session at 82K
(targets 16K, 32K, 64K, 80K), so its last file turn adds fewer tokens than Strata's.

## Results

Time to first token, decode tok/s in brackets.

| Turn | Context | Strata Qwen4 0.1.75.1 | Strata Qwen4 0.1.74 | Strata Qwen Flash | llama.cpp Qwen4 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0 files | 18.9K | 4.19 s (238) | 5.23 s (237) | 7.83 s (82) | 5.04 s (98) |
| 1 files | 35.5K | 3.64 s (229) | 4.53 s (230) | 6.88 s (109) | 4.55 s (86) |
| 2 files | 62.5K | 6.06 s (229) | 7.56 s (232) | 10.94 s (120) | 6.70 s (73) |
| 3 files | 97.7K (llama.cpp: 82.2K, +18.8K) | 8.52 s (220) | 10.54 s (208) | 14.68 s (116) | 5.22 s (66) |
| 4 files | 118.8K | 5.78 s (214) | 7.04 s (219) | 9.22 s (114) | - |
| follow-up 1 | ~120K (llama.cpp ~83K) | 0.16 s (249) | 0.51 s (266) | 0.50 s (118) | 0.18 s (66) |
| follow-up 2 | ~120K (llama.cpp ~84K) | 0.15 s (327) | 0.18 s (319) | 0.55 s (124) | 0.20 s (66) |
| **Turns 0-2** | to 62.5K | **22.8 s** | 26.2 s | 43.6 s | 41.1 s |
| **Session** | | **50.4 s** (to 120K) | 57.4 s (to 120K) | 94.1 s (to 120K) | 83.1 s (to 84K) |

- **llama.cpp b13041** (installed after these runs; llama-swap's 17 llama.cpp entries now use it): the same session,
  22:16-22:18, gave 4.73 s (100), 4.40 s (88), 6.44 s (74), 5.04 s (66.5), follow-ups 0.18/0.20 s (65.6), session
  81.9 s against b12991's 83.1 s. Decode +1-2%, first token 3-6% sooner: within single-run noise, and the decode still
  falls by a third with context. The build's Qwen4 change for this setup is `#33707` (fuses three CUDA ops that ran 80
  times per token); its MTP fixes do not apply to `qwen4-35b`.
- **Prompt reading:** llama.cpp is close to Strata 0.1.74 and a little behind 0.1.75.1. Its 82K turn is quick only
  because it added 18.8K tokens, against Strata's 34.3K at 97.7K.
- **Decode** is where the setups part: Strata Qwen4 ~230, Strata Qwen Flash ~115, llama.cpp Qwen4 98 falling to 66.
  The follow-ups' higher Strata Qwen4 numbers (249-327) are drafting on text already in the conversation.
- **0.1.74's first follow-up** computed 840 tokens instead of 35 (one assistant turn re-read), hence 0.51 s.
- **Qwen Flash matches 11-21** (94.1 s against 95.4 s), so the machine was in its normal state.
- A CPU-only video render (~2.7 cores) ran on the machine during these runs; no setup had experts on the CPU except
  Qwen Flash (7,486 of its experts on the GPU).

## Update: `qwen4-35b-st` at 256K (23:08-23:14)

After this report the profile went from `--max-context 131072` to `262144`, because Hermes compacted three times at
75% of 131K in an orchestrator run. Strata lists 128K/256K/512K/1M for the UD GGUF builds and calls the model natively
1M (its claim, from `strata_control/qwen4_fit.py`). The card keeps the same 32,768 tokens of K/V; the whole K/V is in
2.58 GiB of pinned RAM (1.29 GiB at 128K). Same session, targets to 250K, engine 0.1.75.1. Folder:
`bench/results/qwen4-256k-2026-12-06/`.

| Context | New tokens | First token | Prompt tok/s (new tokens) | Decode tok/s |
| ---: | ---: | ---: | ---: | ---: |
| 18.9K | 18.9K | 4.25 s | ~4,440 | 237 |
| 62.7K | 26.2K | 6.22 s | ~4,210 | 229 |
| 97.8K | 34.3K | 8.65 s | ~3,970 | 214 |
| 128.8K | 30.1K | 8.25 s | ~3,650 | 221 |
| 161.1K | 31.6K | 9.31 s | ~3,390 | 248 |
| 194.7K | 32.7K | 10.08 s | ~3,250 | 291 |
| 227.1K | 31.6K | 10.42 s | ~3,030 | 193 |
| 246.5K | 18.6K | 6.46 s | ~2,880 | 260 |
| follow-ups at ~248K | 34-42 | 0.19-0.22 s | | 297-305 |

- **Decode holds to 248K** (193-305 tok/s, no trend). Session total 102.5 s.
- **Reading new tokens slows with depth:** ~4,000 tok/s at 98K, ~3,000 at 227K (-25%). A 30K-token turn at 227K
  still starts in ~10 s.
- **Turns to 98K match the 128K profile** (4.25/3.71/6.22/8.65 s against 4.19/3.64/6.06/8.52 s), so the larger
  context costs nothing below 128K.
- **Needles (Strata's `tools/needle_bench.py`, depths 10/50/90): 9 of 9 found.** Its "128k/196k/256k" lengths are
  character estimates; Qwen4's tokenizer made them 108.7K, 165.5K and **212.7K** prompt tokens. A cold 212.7K read took
  54 s (~3,940 tok/s). Recall above 213K was not tested.

llama-swap: the `qwen4-35b-st` entry name says 256K; nothing else in it changed. Hermes needs its own context setting
for the model raised to 262,144, or it keeps compacting at 75% of 131K.

## Not tested

- Thinking on. Hermes runs with thinking, which adds reasoning tokens at each setup's decode speed, so the decode gap
  above grows with it.
- llama.cpp `qwen4-35b-mtp`. b13041 has two MTP fixes (`#33702`, `#33778`: draft acceptance on code 66.8% -> 73.2% at
  depth 3) that would apply there. The MTP bugs `#33673` and `#30860` are still open.
- One session per setup: decode ranges on this card are wide (the Strata bench sees +/-20%), but the gaps here are
  2x and hold on every turn.

## Data

`bench/results/long-session-2026-12-06/`: `run.ps1` (the three Strata sessions) and `run-llamacpp.ps1`, per setup the
run config, `*-session.json` (every turn), `*-session.log`, the engine or server log and the VRAM in use.
