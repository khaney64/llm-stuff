# Community benchmark on NVIDIA GeForce RTX 3090

Measured on 2026-11-28 with `tools/strata_bench.py` (suite 1, 3 runs per test, medians with ranges). Speeds are the engine's own timings; first-token times are measured by the client over HTTP. Speed only: no correctness check was run.

## Hardware and software

- GPU and VRAM: NVIDIA GeForce RTX 3090, 24 GiB VRAM
- CPU: 13th Gen Intel(R) Core(TM) i7-13700K (16 cores, 24 threads); installed RAM: 95.8 GiB; storage: not read
- OS: Windows 11 (10.0.26200); GPU driver: 616.92; CUDA (driver supports up to): 13.4
- Strata: project 0.1.70, commit not a git checkout; engine strata-inkling-0.1.70
- GPU detail (after the run, near idle): power_limit_w=260.00, power_draw_w=257.75, pcie=gen4 x16, pstate=P2, temp_c=53
- Background workloads: not recorded (GPU power limit/draw read above)

## Model and configuration

- Model and quantization: inkling-2-mini-sq-20
- Context: 163840 tokens; parallel slots: 1
- Settings: the install's own configuration, unchanged; thinking off for the suite; temperature 0

## Method

Run by `python tools/strata_bench.py --long` against the HTTP API of a Strata server (already running); model loading is not timed. One warm-up chat and a 1K prompt are discarded first. Every prompt starts with a unique tag, so the conversation cache cannot help the fresh-prompt tests.

- short chat: the three questions of `tools/ab_engine.py`, up to 100 new tokens, 3 runs
- 4K / 16K prompts: generated word lists sized by a calibration request, 24 new tokens, 3 fresh prompts each
- agent session: system prompt and four tools, then 5 turns that each add about 1500 words of a project file and continue from the model's own earlier answers (the way agent clients resend a conversation), 64 new tokens per turn, 3 sessions; the cache numbers come from the answer's usage (`cached_tokens`) and timings (`prompt_n`)
- concurrency (when run): N requests sent at the same moment, total tokens over the wall time of the burst, latency over all requests

## Results

| Configuration | Actual prompt tokens | Reused tokens | Generated tokens | Runs | Prompt tok/s median and range | Decode tok/s median and range | TTFT seconds median and range |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| short chat | 44 (43-50) | 0 | 100 (100-100) | 9 | not measured | 98.2 (93.0-174.6) | 0.10 (0.09-0.11) |
| 4K prompt, fresh | 4075 (4075-4075) | 0 (0-0) | 24 cap | 3 | 2140.6 (2136.1-2148.5) | not measured | 1.92 (1.92-1.93) |
| 16K prompt, fresh | 16128 (16128-16128) | 0 (0-0) | 24 cap | 3 | 1998.2 (1978.8-2030.1) | not measured | 8.11 (7.99-8.17) |
| 32K prompt, fresh | 32208 (32208-32208) | 0 (0-0) | 24 cap | 3 | 1848.4 (1843.2-1852.6) | not measured | 17.48 (17.44-17.53) |
| agent session, follow-up turns | 16242 (16229-16258) at the last turn | see below | up to 64 | 3 | see below | 89.0 (67.7-101.1) | 2.15 (1.18-3.22) |

Ranges are the lowest and highest of the runs; `Runs` counts requests that returned a token.

### Agent session (conversation cache)

Cache hit over the follow-up turns: 70.8 % (70.7-70.9); earlier-turn tokens read again per session: 197 (196-261) (earlier turns that the cache did not hold; the 15400 (15384-15400) new tokens of the files are read once); first turn (nothing cached) first token: 0.42 s (0.41-0.43). Corpus: `repo_docs` (a9fd55a499a7) [README.md, docs/HOW_IT_WORKS.md, docs/DETAILS.md, docs/INSTALL.md, docs/MODELS.md].

| Turn (run 1) | Prompt tokens | Reused | Read | Prompt tok/s | First token (s) | Decode tok/s |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 556 | 0 | 556 | 1233.1 | 0.428 | 141.5 |
| 1 | 5837 | 555 | 5282 | 1636.6 | 3.17 | 101.1 |
| 2 | 7452 | 5836 | 1616 | 1455.2 | 1.178 | 90.7 |
| 3 | 10820 | 7451 | 3369 | 1583.8 | 2.203 | 74.5 |
| 4 | 13115 | 10819 | 2296 | 1502.4 | 1.639 | 84.5 |
| 5 | 16242 | 13160 | 3082 | 1466.7 | 2.174 | 67.7 |

Per-request data: `results.json`. Engine log lines from the start: `engine-log-excerpt.txt` (when this run started the server).

## Correctness and limitations

Not measured: this is a speed suite. The conversation uses the model's own replies, so token counts differ a little between runs. Machine details come from the server, `nvidia-smi`/`rocm-smi` and the OS; background load is not recorded. Total time of the suite: 139 s.
