# Model Test Comparison Report: TensorFold vs llama.cpp, 2026-11-12

Qwen3.8-27B served two ways on the same RTX 3090, each with its own speculative decoder, and tested with the same
prompts.

## 0. Test environment

**Hardware:** one NVIDIA RTX 3090 (24 GB, sm_86) on `devbox`, driver 616.92.

| | TensorFold (`qwen27-tf`) | llama.cpp (`qwen38-27b`) |
| --- | --- | --- |
| Engine | TensorFold v1.2.7, Windows source build, CUDA 13.4 | llama.cpp b12015 (pre-built) |
| Weights | `TensorFold/Qwen3.8-27B-MLX-4bit` (MLX affine 4-bit, 15.0 GiB) | `Qwen3.8-27B-UD-Q4_K_M.gguf` |
| Speculative decoding | DFlash2 drafter (`z-lab/Qwen3.8-27B-DFlash2`, 4-bit at load) | MTP (built-in heads) |
| KV cache | engine default | q8_0 K/V, flash attention |
| Context | 73,728 (the most that fits with the drafter) | 131,072 |
| Prompt cache | none (not supported for this model on CUDA) | yes |
| VRAM in use | 23.5 GiB | 23.5 GiB |

Both servers were launched standalone on `127.0.0.1:8082`, with llama-swap and the debug proxy stopped. TensorFold used
the same flags as its llama-swap entry. llama.cpp was launched with
`server.ps1 -Build b12015 -Model qwen38-27b -Port 8082 -ListenHost 127.0.0.1`.

**How the measurements were taken:**
- Every request was streamed with temperature 0. Thinking was off except in §3.
- Time to first token (TTFT) and decode speed were measured on the client side, the same way for both engines. Decode
  speed is generated tokens divided by the time from the first to the last streamed token.
- Each run began with one warm-up request.

## 1. Decode speed by content type

| Prompt | Prompt tok | Gen tok | TensorFold decode | llama.cpp decode | Speed-up | TF total | llama total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| prose (short story) | 36 | ~670 | **94.8** tok/s | 56.6 | 1.7× | 7.2 s | 12.2 s |
| code: new module + tests | 57 | 2000 | **266.9** | 73.1 | 3.7× | 7.7 s | 27.7 s |
| code: C# refactor | 253 | 306 | **260.5** | 72.4 | 3.6× | 1.5 s | 4.7 s |
| JSON extraction (3.6K-token doc) | 3,639 | 450 | **243.4** | 74.5 | 3.3× | 5.0 s | 9.2 s |
| summary (3.6K-token doc) | 3,625 | ~600 | **99.1** | 63.2 | 1.6× | 9.0 s | 13.2 s |
| single tool call | 298 | 40 | **285.0** | 99.6 | 2.9× | 0.6 s | 1.2 s |

- **Where the drafter helps most:** DFlash2 drafts trees of up to 12 tokens, so on predictable output (code, JSON, tool
  arguments) TensorFold decodes at 240–290 tok/s. llama.cpp's MTP stays around 72–75 tok/s on the same prompts, even
  though its own acceptance was high (code: 1304 of 1388 drafts accepted; JSON: 300 of 300). The ceiling is MTP's short
  draft length, not acceptance.
- **Where it helps least:** on free prose and summaries the gap narrows to about 1.6–1.7×.
- **Output quality:**
  - The JSON was valid on both engines, with the same 7 items.
  - Both tool calls were identical: `get_weather {"city":"Pittsburgh","units":"f"}`.
  - The code and refactor outputs were of similar quality.
  - Both hit the 2000-token cap on the new-module prompt.

## 2. Long-prompt prefill and retrieval

Each prompt is TensorFold documentation with one hidden "needle" sentence in the middle. A unique nonce at the very
start of each prompt stops either engine from reusing a cached prefix.

| Prompt | TensorFold TTFT | TF prefill | llama.cpp TTFT | llama prefill | Needle (TF / llama) | Decode after (TF / llama) |
| --- | ---: | ---: | ---: | ---: | :---: | ---: |
| 8K (7.8K tok) | 6.9 s | 1,136 tok/s | 6.3 s | 1,228 tok/s | ✓ / ✓ | 54 / 68 tok/s |
| 32K (30.4K tok) | 29.4 s | 1,034 tok/s | 26.7 s | 1,138 tok/s | ✓ / ✓ | 60 / 57 tok/s |
| 60K (61.3K tok) | 66.7 s | 920 tok/s | 63.4 s | 966 tok/s | ✓ / ✓ | 49 / 45 tok/s |

- **Prefill speed:** about the same on both, with llama.cpp 5–10% faster. TensorFold's own docs say prefill on the 27B
  is limited by the card's bf16 tensor-core rate.
- **Retrieval:** both engines found the needle and named the surrounding section at every length.
- **Decode on a long prompt:** both are slow, at 45–68 tok/s, because these replies are 20–35 tokens, too short for
  either drafter to get going.

## 3. Reasoning (thinking on)

The prompt was a meeting-trains problem (the answer is 10:56:40 at about 155.6 km).

| | Gen tokens | Decode | Total | Final line |
| --- | ---: | ---: | ---: | --- |
| TensorFold | 3,314 (7.9K reasoning chars) | **152.0** tok/s | 22.1 s | `10:57, 156 km` ✓ |
| llama.cpp | 2,025 (4.7K reasoning chars) | 62.0 tok/s | 34.9 s | `10:57, 156 km` ✓ |

Both answers are correct. TensorFold reasoned for 64% more tokens but still finished 37% sooner.

## 4. Agentic tool calling (`ollama-model-tests` agentic-chat)

This is the suite's multi-turn portfolio-risk task: 8 tools and 3 portfolios, with managed context, temperature 0.2,
`num_ctx` 65536 and thinking off. It was run through an Ollama-to-OpenAI adapter that reuses the suite's own loop,
spin detection and evaluator. Results are saved under
`ollama-model-tests/models/{qwen27-tf,qwen38-27b}/results/agentic-chat/gpu/ctx-65536`, and the report card is in
`reports/gpu/report_card_agentic_chat.md`.

| | Grade | Turns | Tool calls | Coverage | Prompt + gen tokens | Gen speed | Wall time |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| TensorFold | **A (10.0)** | 7 | 22 / 22 ok | 6/8 | 25,312 + 2,799 | 179.0 tok/s | **39.7 s** |
| llama.cpp | **A (10.0)** | 7 | 22 / 22 ok | 6/8 | 25,170 + 2,531 | 70.9 tok/s | 41.2 s |

- **Same behaviour:** both engines produced the same tool-call sequence turn for turn, and both left out
  `generate_report` and `send_notification`.
- **Same wall time, for different reasons:** TensorFold generates 2.5× faster, but it has no prompt cache, so it
  re-prefills the whole conversation every turn. llama.cpp reuses the shared prefix. On this short task (5.4K tokens at
  the end) the two effects cancel out. With longer agent histories, the re-prefill cost grows with every turn and will
  favour llama.cpp.

## 4b. TensorFold with `--kv-cache fp8` at 131,072 context

The same harness, run on TensorFold with an FP8 KV cache. That halves the cache's 64 KiB/token bf16 cost, so the full
131K window fits on the 3090 with the drafter.

| Test | bf16 cache (72K) | fp8 cache (131K) |
| --- | ---: | ---: |
| prose decode | 94.8 tok/s | 99.1 tok/s |
| code (new / refactor) decode | 266.9 / 260.5 | 253.2 / 248.3 |
| JSON / tool-call decode | 243.4 / 285.0 | 221.2 / 257.3 |
| prefill at 8K / 32K / 60K | 1,136 / 1,034 / 920 tok/s | 1,116 / 969 / 819 tok/s |
| 128K prompt (TTFT) | does not fit | 622 tok/s (205.9 s), needle ✓ |
| thinking (train problem) | 3,314 tok, 152 tok/s, ✓ | 4,468 tok, 128 tok/s, ✓ |

- **Quality:** all checks still passed. The JSON was valid with 7 items, the tool call was the same, the reasoning
  answer was correct, and the needle was found at every length, including 128K.
- **Speed:** decode drops 5–10%. Prefill slows more as prompts get longer, because sm_86 converts FP8 in software.
- **One difference:** the thinking run reasoned for longer (4,468 tokens against 3,314) before reaching the same answer.
  This is a single greedy sample that diverged, not a measured quality loss.

## 4c. Long coding session at 131K (`bench/long_session.py`)

This simulates a coding-agent session. Each turn pastes real source files (TensorFold's own `.zig` files) the way an
agent's file reads would, then asks for about 800 tokens of code, with thinking off and greedy decoding. The context
grows through about 19K, 36K, 62K, 98K and 119K. Two short follow-up turns at about 120K then show the steady state of
a long session. The full history is resent every turn, as agent clients do.

The setups:
- **TF fp8:** `--kv-cache fp8 --context 131072` with the DFlash2 drafter.
- **TF fp8+int8:** the same plus `--prompt-precision int8`.
- **TF fp8+int8+cache:** the same plus `--prompt-cache-gib 16`, on a locally patched build (§4d).
- **llama.cpp:** `qwen38-27b` b12015, q8_0 KV, 131K context, MTP, with its normal prompt cache and context checkpoints.

**Time to first token, in seconds (decode tok/s in brackets):**

| Turn | Context | TF fp8 | TF fp8+int8 | TF fp8+int8+cache | llama.cpp |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0 files | 18.8K | 18.2 (134) | 14.7 (116) | 17.6 (13) | 16.8 (61) |
| 1 files | 35.5K | 37.8 (135) | 30.9 (126) | 20.7 (46) | 16.2 (58) |
| 2 files | 62.4K | 75.6 (116) | 64.9 (106) | 41.3 (41) | 31.5 (52) |
| 3 files | 97.6K | 138.9 (73) | 122.9 (66) | 111.6 (20) | 52.8 (43) |
| 4 files | 118.7K | 183.1 (86) | 165.0 (76) | 55.4 (25) | 37.3 (42) |
| 5 follow-up (+39 tok) | 119.5K | **185.7** (121) | **166.6** (98) | **2.7** (69) | **0.7** (44) |
| 6 follow-up (+45 tok) | 120.3K | **187.6** (179) | **168.3** (181) | **3.9** (98) | **0.5** (45) |
| **Session total** | | **873 s** | **787 s** | **423 s** | **265 s** |
| GPU energy (proxy) | | 62.9 Wh | 56.2 Wh | 22.9 Wh | 18.6 Wh |

The TF fp8 row was run twice, once directly and once through the proxy. The two runs agreed within 1% (873 s and
880 s). The energy figure is from the proxy run.

- **Without a prompt cache, TensorFold is unusable for long agent sessions.** Every turn reprocesses the whole
  conversation, so a 39-token follow-up at 120K waits about 3 minutes. llama.cpp starts the same turn in 0.5–0.7 s
  because it only processes the new tokens.
- **Decode slows down a lot at long context.** On short prompts TensorFold writes code at about 250 tok/s. Here it
  writes at 66–135 tok/s at 98K–119K, still faster than llama.cpp's 42–61 tok/s. That alone can't make up for the
  prefill gap.
- **`--prompt-precision int8` cuts prefill time by 10–20%** (session 787 s versus 873 s), with no visible change in
  output.
- **With the cache, follow-ups are fast but decode collapses.** Follow-ups drop to 2.7–3.9 s. But decode falls to
  13–98 tok/s, a 36K-token prefill runs at about 325 tok/s, and the whole machine became sluggish (§4d).

## 4d. Prompt cache on Windows: a port gap and a local fix

TensorFold's CUDA engine for this model can keep a prompt cache in host RAM: states at 4,096-token boundaries, which
the next turn resumes from. On Windows the cache is never enabled:
- `hostCacheBytes` in `zig/src/native/cuda_memory.zig` sizes the cache from Linux's `/proc/meminfo`.
- That file doesn't exist on Windows, so the budget is always 0.
- The startup line then says "no prompt cache", whatever `--prompt-cache-gib` asks for. The flag is accepted silently.
- v1.2.7 and current `main` both have this code.

**The local fix** is on branch `local/windows-host-prompt-cache` in `C:\development\ai\TensorFold`:
- `win_c.zig` gains a `memoryAvailable()` wrapper over `GlobalMemoryStatusEx`, next to the existing `diskAvailable()`.
- `hostCacheBytes` uses that wrapper on Windows.

With the fix, the startup line reads "a 16.0 GiB prompt cache in host memory with 0 MiB of device staging", and the
cache behaves as designed:
- Turns resumed at 16,384, 32,768, 61,440, 94,208 and 118,784 cached tokens.
- Seven states filled the 16 GiB, and one was trimmed.

**What went wrong with it on:**
- **Startup:** about 90–180 s, against about 30 s. The "reserve" phase took 21–39 s, against 0.3 s.
- **Decode:**
  - Short prompts: 20–50% slower, and noisy. Code ran at 211–222 tok/s against 253; JSON at 102–126 against 221. The
    loss was the same with a 4 GiB cache as with 16 GiB.
  - Long context: the session table above shows 13–46 tok/s.
- **GPU memory:** Windows' GPU memory manager did not move allocations into system memory (shared GPU usage
  0.14 GiB), so this isn't VRAM overcommit.
- **The rest of the machine:** it slowed down, then hung, and needed a reboot. The Windows logs show what happened:

  | Time | Event |
  | --- | --- |
  | 00:03:45 | `dxgkrnl` writes `C:\Windows\LiveKernelReports\WATCHDOG-20261113-0003.dmp`, **25.5 GB** |
  | 00:03:51 | Windows Error Reporting: **LiveKernelEvent 0x193** (`VIDEO_DXGKRNL_LIVEDUMP`) |
  | 00:03:56–00:04:00 | `WUDFVerifierFailure` (a user-mode display driver fails a framework check) |
  | 00:08:05–00:08:08 | More `WUDFVerifierFailure` events. The Microsoft Remote Display Adapter (`RdpIdd.dll`) crashes and goes offline. |
  | after 00:12 | Remote Desktop can't reconnect, and the local console (also on the 3090) starts hanging |
  | 00:30 | reboot |

  - **No hard failure was logged:** no `nvlddmkm` error or GPU timeout-and-reset event, and no disk or
    memory-exhaustion events.
  - **What happened:** the Windows graphics kernel's watchdog saw a GPU hang and took a "live dump" instead of
    resetting the GPU.
  - **Why the dump was so large (inferred):** it probably included the GPU-mapped memory, meaning VRAM plus the 16 GiB
    of pinned host cache. Writing 25 GB stalls the kernel.
  - **Why a reboot was needed:** the display drivers for both the Remote Desktop session and the console ran on the
    same 3090, and they were left broken after the dump. Killing TensorFold couldn't repair them.
  - **The trigger was the cache runs:** repeated server restarts, each pinning 4–16 GiB of RAM, with the GPU at about
    23 of 24 GiB and copying GiB-sized states over PCIe. The no-cache TensorFold and llama.cpp runs used the same
    ~23.5 GiB of VRAM without incident.
  - **Unknown:** the exact GPU operation that tripped the watchdog. The dump was deleted unanalysed after the reboot.

  **Rule for this machine:** don't run TensorFold's host prompt cache (`--prompt-cache-gib`) while the 3090 also drives
  the displays.

## 5. Takeaways

1. **For generation-heavy work** (code, structured output, single-shot tool calls, reasoning), TensorFold with DFlash2
   is 1.6–3.7× faster at decode on this card, with output of matching quality.
2. **For long-context and long agent sessions,** llama.cpp still wins:
   - TensorFold can match the 131K window with `--kv-cache fp8` (§4b), at a 5–10% decode cost.
   - llama.cpp's prefill is faster, and the gap widens on long prompts with fp8.
   - llama.cpp has a prompt cache, so a turn deep in a long session doesn't pay for the whole history again.
3. **Cold load:** TensorFold takes about 30 s from a warm file cache, 70 s cold, and about 130 s through llama-swap.
   llama.cpp loads in 17 s.
4. **A sensible split:** keep `qwen38-27b` (llama.cpp) as the default for Hermes and OpenClaw agent sessions. Use
   `qwen27-tf` for one-shot coding, refactoring, extraction and reasoning requests, where its decode speed dominates.
5. **Verdict for coding at 131K on this Windows machine:** stay on llama.cpp. TensorFold needs a working prompt cache
   to be viable, and on Windows that needs the local `/proc/meminfo` fix. Even with the fix, the cache slowed decode
   and the whole machine, so llama.cpp's 265 s session beats TensorFold's best of 423 s.
   - Revisit when the CUDA warm-turn work lands (TensorFold #2812, PRs #2824 and #2873).
   - Also revisit if the Windows host-cache gap is fixed upstream.
   - A Linux host would avoid the `/proc/meminfo` gap entirely, but the pinned-memory cost is untested there.

## Appendix: harness

The harness scripts are in `bench/`:
- `bench/oa_bench.py <base> <model> <label> <out.json> [--suites ...] [--prefill-sizes name=chars,...]`: the content,
  prefill and thinking suites.
- `bench/agentic_chat_oa.py <base> <model> [--ctx N]`: runs the `ollama-model-tests` agentic-chat task through the
  OpenAI API. Afterwards, run `evaluate_agentic_chat.py --mode gpu --ctx-size N` in that repo to score it.
- `bench/long_session.py <base> <model> <label> <out.json> [--targets ...] [--followups N] [--gen N]`: the simulated
  long coding session (§4c). Point it at `:8081` to capture the run through the proxy.

Run both against a server standalone on `:8082`, with llama-swap stopped.
