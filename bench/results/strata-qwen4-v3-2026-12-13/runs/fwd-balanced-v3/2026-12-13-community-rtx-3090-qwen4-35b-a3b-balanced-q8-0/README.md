# Community benchmark on NVIDIA GeForce RTX 3090

Measured on 2026-12-13 with `tools/strata_bench.py` (suite 1, 3 runs per test, medians with ranges). Speeds are the engine's own timings; first-token times are measured by the client over HTTP. Speed only: no correctness check was run.

## Hardware and software

- GPU and VRAM: NVIDIA GeForce RTX 3090, 24 GiB VRAM
- CPU: 13th Gen Intel(R) Core(TM) i7-13700K (16 cores, 24 threads); installed RAM: 95.8 GiB; storage: not read
- OS: Windows 11 (10.0.26300); GPU driver: 616.92; CUDA (driver supports up to): 13.4
- Strata: project 0.1.79, commit not a git checkout; engine 0.1.79
- GPU detail (after the run, near idle): power_limit_w=260.00, power_draw_w=242.94, pcie=gen4 x16, pstate=P2, temp_c=56
- Background workloads: not recorded (GPU power limit/draw read above)

## Model and configuration

- Model and quantization: qwen4-35b-a3b-balanced-Q8_0
- Context: 262144 tokens; parallel slots: 1
- Settings: the install's own configuration, unchanged; thinking off for the suite; temperature 0

```text
component:strata-q4-lite --pack pack --native Balanced.gguf --native-dense-gguf Balanced.gguf --ple-gguf Qwen4-35B-A3B-PLE-Q8_0.gguf --expert-profile profile.bin --ple-io direct --expert-cache auto --kv-grow --prefill 4096 --kv int8 --spec 2 --max-context 262144
```

Environment of the config: `STRATA_PREFILL_CPU_SHARE=auto`

## Method

Run by `python tools/strata_bench.py --long` against the HTTP API of a Strata server (started by the benchmark from the install configuration); model loading is not timed. One warm-up chat and a 1K prompt are discarded first. Every prompt starts with a unique tag, so the conversation cache cannot help the fresh-prompt tests.

- short chat: the three questions of `tools/ab_engine.py`, up to 100 new tokens, 3 runs
- 4K / 16K prompts: generated word lists sized by a calibration request, 24 new tokens, 3 fresh prompts each
- agent session: system prompt and four tools, then 5 turns that each add about 1500 words of a project file and continue from the model's own earlier answers (the way agent clients resend a conversation), 64 new tokens per turn, 3 sessions; the cache numbers come from the answer's usage (`cached_tokens`) and timings (`prompt_n`)
- concurrency (when run): N requests sent at the same moment, total tokens over the wall time of the burst, latency over all requests

## Results

| Configuration | Actual prompt tokens | Reused tokens | Generated tokens | Runs | Prompt tok/s median and range | Decode tok/s median and range | TTFT seconds median and range |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| short chat | 57 (54-62) | 0 | 100 (100-100) | 9 | not measured | 105.8 (85.0-110.0) | 0.27 (0.23-0.32) |
| 4K prompt, fresh | 4020 (4020-4020) | 0 (0-0) | 24 cap | 3 | 2901.7 (2836.0-2911.8) | not measured | 1.40 (1.40-1.45) |
| 16K prompt, fresh | 16058 (16058-16058) | 0 (0-0) | 24 cap | 3 | 3263.2 (3242.3-3265.6) | not measured | 4.94 (4.94-4.97) |
| 32K prompt, fresh | 32049 (32049-32049) | 0 (0-0) | 24 cap | 3 | 3236.3 (3232.5-3253.1) | not measured | 9.94 (9.89-9.95) |
| agent session, follow-up turns | 15609 (15589-15627) at the last turn | see below | up to 64 | 3 | see below | 112.5 (96.0-120.6) | 1.10 (0.65-1.95) |

Ranges are the lowest and highest of the runs; `Runs` counts requests that returned a token.

### Agent session (conversation cache)

Cache hit over the follow-up turns: 71.3 % (71.3-71.3); earlier-turn tokens read again per session: 5 (5-5) (earlier turns that the cache did not hold; the 14820 (14819-14820) new tokens of the files are read once); first turn (nothing cached) first token: 0.51 s (0.50-0.51). Corpus: `repo_docs` (07c37be00a6a) [README.md, docs/HOW_IT_WORKS.md, docs/DETAILS.md, docs/INSTALL.md, docs/MODELS.md].

| Turn (run 1) | Prompt tokens | Reused | Read | Prompt tok/s | First token (s) | Decode tok/s |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 546 | 0 | 546 | 1165.9 | 0.505 | 107.9 |
| 1 | 5687 | 558 | 5129 | 2658.8 | 1.949 | 106.2 |
| 2 | 7221 | 5750 | 1471 | 2160.1 | 0.697 | 96.0 |
| 3 | 10515 | 7284 | 3231 | 2635.4 | 1.257 | 112.0 |
| 4 | 12645 | 10577 | 2068 | 2340.7 | 0.912 | 113.0 |
| 5 | 15627 | 12701 | 2926 | 2586.2 | 1.155 | 111.3 |

Per-request data: `results.json`. Engine log lines from the start: `engine-log-excerpt.txt` (when this run started the server).

## Correctness and limitations

Not measured: this is a speed suite. The conversation uses the model's own replies, so token counts differ a little between runs. Machine details come from the server, `nvidia-smi`/`rocm-smi` and the OS; background load is not recorded. Total time of the suite: 92 s.
