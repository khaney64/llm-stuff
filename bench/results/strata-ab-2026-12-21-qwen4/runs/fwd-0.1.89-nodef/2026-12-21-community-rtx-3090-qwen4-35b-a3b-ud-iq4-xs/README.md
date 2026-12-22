# Community benchmark on NVIDIA GeForce RTX 3090

Measured on 2026-12-21 with `tools/strata_bench.py` (suite 1, 3 runs per test, medians with ranges). Speeds are the engine's own timings; first-token times are measured by the client over HTTP. Speed only: no correctness check was run.

## Hardware and software

- GPU and VRAM: NVIDIA GeForce RTX 3090, 24 GiB VRAM
- CPU: 13th Gen Intel(R) Core(TM) i7-13700K (16 cores, 24 threads); installed RAM: 95.8 GiB; storage: Samsung SSD 990 PRO with Heatsink 2TB SSD/NVMe; Samsung SSD 990 PRO with Heatsink 2TB SSD/NVMe
- OS: Windows 11 (10.0.26300); GPU driver: 616.92; CUDA (driver supports up to): 13.4; engine built for CUDA 13.0
- Strata: project 0.1.89, commit not a git checkout; engine 0.1.89
- GPU detail (after the run, near idle): power_limit_w=260.00, power_draw_w=243.70, pcie=gen4 x16, pstate=P2, temp_c=50
- Background workloads: not recorded (GPU power limit/draw read above)

## Model and configuration

- Model and quantization: qwen4-35b-a3b-ud-iq4_xs
- Context: 262144 tokens; parallel slots: 1
- Settings: the install's own configuration, unchanged; thinking off for the suite; temperature 0

```text
strata.exe --pack qwen4-35b-a3b-ud-iq4_xs --native trunk40-UD-IQ4_XS.gguf --native-dense-gguf trunk40-UD-IQ4_XS.gguf --ple-gguf Qwen4-35B-A3B-UD-IQ4_XS-00002-of-00002.gguf --expert-profile expert-profile-40x256.bin --expert-cache auto --prefill 4096 --vram-reserve-mib 512 --kv int8 --spec 2 --max-context 262144 --kv-resident 32768
```

## Method

Run by `python tools/strata_bench.py` against the HTTP API of a Strata server (started by the benchmark from the install configuration); model loading is not timed. One warm-up chat and a 1K prompt are discarded first. Every prompt starts with a unique tag, so the conversation cache cannot help the fresh-prompt tests.

- short chat: the three questions of `tools/ab_engine.py`, up to 100 new tokens, 3 runs
- 4K / 16K prompts: generated word lists sized by a calibration request, 24 new tokens, 3 fresh prompts each
- agent session: system prompt and four tools, then 5 turns that each add about 1500 words of a project file and continue from the model's own earlier answers (the way agent clients resend a conversation), 64 new tokens per turn, 3 sessions; the cache numbers come from the answer's usage (`cached_tokens`) and timings (`prompt_n`)
- concurrency (when run): N requests sent at the same moment, total tokens over the wall time of the burst, latency over all requests

## Results

| Configuration | Actual prompt tokens | Reused tokens | Generated tokens | Runs | Prompt tok/s median and range | Decode tok/s median and range | TTFT seconds median and range |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| short chat | 57 (54-62) | 0 | 100 (100-100) | 9 | not measured | 232.2 (197.6-303.9) | 0.18 (0.17-0.20) |
| 4K prompt, fresh | 4020 (4020-4020) | 0 (0-0) | 24 cap | 3 | 5106.7 (5003.1-5246.0) | not measured | 0.81 (0.79-0.81) |
| 16K prompt, fresh | 16058 (16058-16058) | 0 (0-0) | 24 cap | 3 | 5880.3 (5860.4-5994.3) | not measured | 2.75 (2.69-2.76) |
| agent session, follow-up turns | 17080 (17029-17091) at the last turn | see below | up to 64 | 3 | see below | 228.5 (204.5-252.3) | 0.66 (0.42-1.23) |

Ranges are the lowest and highest of the runs; `Runs` counts requests that returned a token.

### Agent session (conversation cache)

Cache hit over the follow-up turns: 72.4 % (72.3-72.5); earlier-turn tokens read again per session: 5 (5-5) (earlier turns that the cache did not hold; the 16282 (16282-16282) new tokens of the files are read once); first turn (nothing cached) first token: 0.39 s (0.32-0.40). Corpus: `repo_docs` (c687c5999a9e) [README.md, docs/HOW_IT_WORKS.md, docs/DETAILS.md, docs/INSTALL.md, docs/MODELS.md].

| Turn (run 1) | Prompt tokens | Reused | Read | Prompt tok/s | First token (s) | Decode tok/s |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 546 | 0 | 546 | 1760.7 | 0.319 | 245.3 |
| 1 | 7168 | 576 | 6592 | 5514.9 | 1.228 | 246.2 |
| 2 | 8692 | 7222 | 1470 | 3490.9 | 0.454 | 220.2 |
| 3 | 11980 | 8749 | 3231 | 4901.4 | 0.684 | 216.2 |
| 4 | 14106 | 12038 | 2068 | 4179.5 | 0.508 | 240.3 |
| 5 | 17080 | 14154 | 2926 | 4664.4 | 0.64 | 236.5 |

Per-request data: `results.json`. Engine log lines from the start: `engine-log-excerpt.txt` (when this run started the server).

## Correctness and limitations

Not measured: this is a speed suite. The conversation uses the model's own replies, so token counts differ a little between runs. Machine details come from the server, `nvidia-smi`/`rocm-smi` and the OS; background load is not recorded. Total time of the suite: 39 s.
