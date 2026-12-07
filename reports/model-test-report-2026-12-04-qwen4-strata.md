# Model Test Report: Qwen4-35B-A3B on Strata vs llama.cpp, 2026-12-04

The same tests as `model-test-report-2026-12-04-qwen4.md`, run against Strata's Qwen4 engine (`qwen4-35b-st`) on the
same RTX 3090 and the **same model file** (Unsloth UD-IQ4_XS). The llama.cpp and Qwen3.6 numbers below are copied
from that report; nothing on llama.cpp was run again.

## TL;DR

- **Strata decodes Qwen4 about twice as fast as llama.cpp.** With Strata's defaults (MTP on) it ran 194–365 tok/s
  against llama.cpp's 111–141 without MTP and 95–164 with it. That is +71% to +158% against llama.cpp's plain run.
- **The engine is faster on its own, not just the drafting.** On prose, where almost no drafts were accepted,
  Strata with MTP off decoded 172.8 tok/s against llama.cpp's 113.7 (+52%).
- **Strata's Qwen4 is faster than llama.cpp's Qwen3.6.** It beats Qwen3.6 by 38–101% on every prompt with MTP on, and
  by 23–83% with MTP off. On llama.cpp, Qwen4 was 16–22% slower than Qwen3.6.
- **Prefill is the one place llama.cpp leads:** 5–16% faster (first token at 60K: 15.1 s against 16.7 s).
  **Update 2026-12-06:** no longer. Strata's engine 0.1.75.1 prefills 19–20% faster than 0.1.74 and now leads
  llama.cpp's 12-04 numbers by 3–14% (60K: 14.1 s against 15.1 s). See "Update 2026-12-06" after section 2.
- **Agentic task: A (10.0) on all three runs.** Thinking off took 9.9 s on Strata, against 21.6 s for Qwen4 and
  15.9 s for Qwen3.6 on llama.cpp. Thinking on took 10.8 s. Qwen4 thought only briefly (444 characters over 3 of
  6 turns).
- **Every check still held.** The needle was found at 8K, 32K and 60K, the tool call was the same, and the reasoning
  answer was right (10:57, 155.6 km). As on llama.cpp, MTP output was not token-identical to the run without it.
- **Recommendation:** use `qwen4-35b-st` for Qwen4 on devbox. The decode advantage covers short and long prompts
  and agentic work, and it also has a longer context (128K against 85K). The cost is 1–2 s more to the first token
  on long prompts. These are single runs: repeat the decode numbers before quoting them elsewhere.

## 0. Test environment

**Hardware:** one NVIDIA RTX 3090 (24 GB, sm_86) on `devbox`, 96 GB RAM.

| | llama.cpp `qwen4-35b` (earlier report) | Strata `qwen4-35b-st` |
| --- | --- | --- |
| Weights | `Qwen4-35B-A3B-UD-IQ4_XS` (19.1 + 10.7 GiB) | the same files, plus Strata's `trunk40-UD-IQ4_XS.gguf` view (18.6 GB) |
| Engine | llama.cpp b12991 (CUDA 12.4) | Strata 0.2.27, `strata-q4-lite` 0.1.74 (CUDA 13) |
| Context | 85,000 | 131,072 (32,768 of it on the card; the rest of the K/V in 1.29 GiB of pinned RAM) |
| K/V cache | q8_0 | int8 |
| Experts | all on the GPU | expert cache, 10,240 slots (all experts), 16.25 GiB |
| Drafting | none, or MTP (`draft-mtp`, n-max 2) in §5 | MTP (spec 3) **plus suffix drafting**; "MTP off" keeps suffix drafting |
| VRAM in use | 22.5 GB (23.8 GB with MTP) | 22.7 GB MTP off, 23.7 GB MTP on |

Common to both: one slot, temperature 0, streamed, thinking off except in §3. The same scripts as the llama.cpp
report (`bench/oa_bench.py`, `bench/agentic_chat_oa.py`), against a standalone server on `:8082` with llama-swap
stopped. Timing is measured on the client in the same way for both engines.

**Strata's settings are its own defaults.** `strata launch` chose them for this card (see
`llama-swap/windows/strata-update.md`, "Qwen4"). They were not tuned. The context and K/V format differ from the
llama.cpp profile, so this compares the two setups as they are run, not the engines at identical settings.

**"MTP off" is not drafting off.** Strata also drafts from text already in the conversation (suffix drafts), and that
stays on without MTP. On prose few of those drafts are accepted (5 of 28), so the prose row is the closest to a pure
engine-against-engine number. On JSON, 72% of suffix drafts were accepted, which explains that row's high speed.

## 1. Decode speed by content type

Decode in tok/s; total time in brackets. Draft acceptance for Strata in the last two columns' notes below.

| Prompt | Qwen3.6 (llama.cpp) | Qwen4 (llama.cpp) | Qwen4 MTP (llama.cpp) | **Qwen4 Strata, MTP off** | **Qwen4 Strata** | Strata vs llama.cpp Qwen4 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| prose (short story) | 140.2 (4.4 s) | 113.7 (4.6 s) | 94.5 | 172.8 (3.3 s) | **193.9** (2.8 s) | +71% |
| code: new module + tests (2000 cap) | 135.7 (14.9 s) | 113.5 (17.7 s) | 131.8 | 191.4 (10.6 s) | **262.5** (7.8 s) | +131% |
| code: C# refactor | 141.2 (2.5 s) | 115.9 (4.5 s) | 127.8 | 187.1 (2.9 s) | **256.9** (2.3 s) | +122% |
| JSON extraction (3.6K-token doc) | 143.7 (3.5 s) | 112.0 (5.0 s) | 123.6 | 262.9 (2.8 s) | **278.5** (2.7 s) | +149% |
| summary (3.6K-token doc) | 142.0 (4.3 s) | 111.1 (6.0 s) | 117.8 | 178.9 (4.1 s) | **234.6** (3.6 s) | +111% |
| single tool call | 181.9 (0.5 s) | 141.4 (0.6 s) | 164.4 | 256.0 (0.4 s) | **364.9** (0.35 s) | +158% |
| thinking (train problem) | 142.7 | 112.7 (9.0 s) | 128.7 | 191.3 (5.6 s) | **250.7** (4.5 s) | +122% |

- **Draft acceptance (Strata, MTP + suffix):** prose 72%, code 84–86%, JSON 89%, summary 86%, tool call 93%,
  thinking 78%. llama.cpp's MTP accepted 38–79% on the same prompts. Unlike on llama.cpp, MTP made prose
  faster on Strata (+12% against MTP off), not slower.
- **MTP on Strata adds 6–43%** over MTP off (JSON +6%, where suffix drafting already did most of the work; tool call
  +43%; code +37%).
- **Output:** the same tool call on both engines, `get_weather {"city":"Pittsburgh","units":"f"}`. Both hit the
  2000-token cap on the new-module prompt.

## 2. Long-prompt prefill and retrieval

TensorFold documentation with one hidden needle. Time to first token, prefill speed in brackets.

| Prompt | Qwen3.6 (llama.cpp) | Qwen4 (llama.cpp) | Qwen4 Strata, MTP off | **Qwen4 Strata** | Needle |
| --- | ---: | ---: | ---: | ---: | :---: |
| 8K (7.8K tok) | 1.86 s (4,182) | **1.85 s (4,218)** | 2.14 s (3,644) | 2.15 s (3,632) | ✓ all |
| 32K (30.4K tok) | 7.91 s (3,837) | **7.65 s (3,965)** | 8.06 s (3,770) | 8.05 s (3,775) | ✓ all |
| 60K (61.3K tok) | 18.32 s (3,343) | **15.09 s (4,060)** | 16.75 s (3,660) | 16.71 s (3,668) | ✓ all |
| Decode after the 60K prompt | 90.6 | 74.6 (MTP: 90.7) | 165.1 | **207.2** | |

- **llama.cpp prefills 5–16% faster** (16% at 8K, 5% at 32K, 11% at 60K). Strata's prefill hardly changes with length (3,632 → 3,775 → 3,668 tok/s),
  the same flat curve llama.cpp showed. MTP doesn't affect Strata's prefill. On llama.cpp, MTP cost 40–47% of prefill
  because the MTP layer pushed experts off the card.
- **Decode after 60K stays high on Strata:** 207 tok/s, against 75 (91 with MTP) on llama.cpp. That is with most of
  the 60K-token K/V outside the card (32K resident). These rows decode only 40–53 tokens, so they are rough.
- All runs found the needle at every size.

### Update 2026-12-06: Strata engine 0.1.75.1

The same prefill suite (`oa_bench.py --suites prefill`, the same TensorFold document and needle, a new nonce per
request), on the llama-swap profile with MTP, after Strata 0.2.28 updated the Qwen4 engine `strata-q4-lite` from 0.1.74
to 0.1.75.1. Standalone server on `:8082`, llama-swap stopped, three repetitions, 21:29-21:30. Raw results:
`bench/results/qwen4-prefill-2026-12-06/`. llama.cpp was **not** run again; its numbers are the 12-04 single runs above.

| Prompt | Qwen4 (llama.cpp, 12-04) | Qwen4 Strata 0.1.74 (12-04) | **Qwen4 Strata 0.1.75.1** (median of 3, range) | vs llama.cpp |
| --- | ---: | ---: | ---: | ---: |
| 8K (7.8K tok) | 1.85 s (4,218) | 2.15 s (3,632) | **1.79 s (4,347)** (4,318-4,445) | +3% |
| 32K (30.4K tok) | 7.65 s (3,965) | 8.05 s (3,775) | **6.72 s (4,522)** (4,489-4,570) | +14% |
| 60K (61.3K tok) | 15.09 s (4,060) | 16.71 s (3,668) | **14.06 s (4,360)** (4,355-4,400) | +7% |

- **Strata now reads prompts faster than llama.cpp at every size**, 3–14% by prefill speed, 1 s sooner to the first
  token at 32K and 60K. Against Strata 0.1.74 the gain is 19–20% at every size, close to the 23–25% the engine A/B
  measured on 4K/16K prompts (`llama-swap/windows/strata-bench.md`, 2026-12-06).
- The 8K lead (+3%) is inside what one llama.cpp run could vary by; 32K and 60K hold across all three Strata runs.
  To be sure, run llama.cpp `qwen4-35b` again on the same day.
- **One of nine needles missed, by a refusal.** In r1 at 60K the model answered "I can't help with that ... I wouldn't
  extract or relay secrets embedded in documents" and said the passphrase was not there. r2 and r3 at 60K, and every
  8K and 32K run, gave `AMBER-OTTER-7731`. The prompts differ only in the nonce, so this is the model's
  passphrase-shaped question, not lost context.

## 3. Reasoning (thinking on)

The two-train problem; answer 10:56:40, 155.6 km from A. Limit 6000 tokens.

| | Answer | Tokens | Time |
| --- | --- | ---: | ---: |
| Qwen3.6 (llama.cpp) | none, cap reached | 6000 | 42.3 s |
| Qwen4 (llama.cpp) | 10:57, 155.56 km ✓ | 982 | 9.0 s |
| Qwen4 MTP (llama.cpp) | 10:57, 155.6 km ✓ | 997 | 8.2 s |
| Qwen4 Strata, MTP off | 10:57, 155.6 km ✓ | 983 | 5.6 s |
| **Qwen4 Strata** | 10:57, 155.56 km ✓ | 998 | **4.5 s** |

The same ~1,000-token solve as on llama.cpp, in half the time. One flaw: the Strata MTP-on run's working writes
`80 × 31/18 = 2480/18 = 1240/9 ≈ 155.56` (31/18 should be 35/18, and 2480/18 is 137.8) but checks and states the
right answer. The other three Qwen4 runs wrote 35/18. One sample, so this shows that the drafted run's text differs,
not that its quality is lower.

## 4. Agentic tool calling (`ollama-model-tests` agentic-chat)

The suite's portfolio-risk task: 8 tools, 3 portfolios, managed context, `num_ctx` 65536, temperature 0.2. Scored with
`evaluate_agentic_chat.py --mode gpu --ctx-size 65536`.

| | Grade | Turns | Tool calls | Tools used | Tokens (prompt + gen) | Decode | Wall time |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Qwen3.6 (llama.cpp), thinking off | A (10.0) | 7 | 16 / 16 ok | 6/8 | 23,395 + 2,134 | 148.0 tok/s | 15.9 s |
| Qwen4 (llama.cpp), thinking off | A (10.0) | 6 | 17 / 17 ok | 6/8 | 18,393 + 2,210 | 110.3 tok/s | 21.6 s |
| **Qwen4 Strata, thinking off** | A (10.0) | 6 | 19 / 19 ok | 6/8 | 19,362 + 2,347 | 288.8 tok/s | **9.9 s** |
| **Qwen4 Strata, thinking on** | A (10.0) | 6 | 17 / 17 ok | 6/8 | 18,353 + 2,349 | 270.1 tok/s | 10.8 s |

- **Strata finished in less than half of llama.cpp's time** with the same grade and turns. It also beat Qwen3.6, the
  previous fastest, by 38%.
- **Thinking on cost almost nothing here:** Qwen4 thought in 3 of the 6 turns, 444 characters in all (for example
  "First, let's start by fetching the holdings for all three portfolios in parallel."). The task is easy enough
  that it doesn't need to reason. llama.cpp has no thinking-on run of this task to compare against.
- Strata both runs: MTP on (the llama-swap profile).

## 5. Takeaways

1. **Run Qwen4 on Strata.** Same file, same answers, about 2x the decode speed, twice as fast on the agentic task, and
   128K context. `qwen4-35b-st` in llama-swap is that profile.
2. **The earlier conclusion "Qwen3.6 is faster with thinking off" holds only on llama.cpp.** Strata's Qwen4
   beats llama.cpp's Qwen3.6 on every speed test here except prefill (Qwen3.6 is 15% faster at 8K and 2% at 32K;
   Strata is 10% faster at 60K).
3. **MTP is worth keeping on with Strata.** It fits on the card without pushing experts out, costs no prefill, and gains
   6–43% decode, prose included. That is the opposite of llama.cpp at 85K.
4. **Limits of this test:**
   - One run per test, no repeats. Decode ranges on this card are wide (the Strata Qwen3.8 bench sees ±20%), so
     treat any single row as ±20%, not the averages.
   - The settings differ: 128K with K/V streaming and int8 K/V on Strata, against 85K with q8_0 on llama.cpp.
   - Strata's "MTP off" still had suffix drafting. There was no run with all drafting off.
   - Not tested: Strata's own Qwen4 builds (`Balanced` .strata, which Strata suggests for a 24 GB card),
     `--vram-reserve-mib 1600` (llama-swap's setting for Qwen3.8 on Strata; this profile reserves 512),
     `long_session.py`, the agentic task with thinking on for llama.cpp, and Qwen3.6 on Strata (the `qwen36` family).

## Appendix: harness and data

- **Raw results:** `bench/results/qwen4-strata-vs-llamacpp-2026-12-04/`.
  - `qwen4-35b-st-oa.json` is Strata with MTP (the llama-swap profile); `qwen4-35b-st-nomtp-oa.json` without it. Their
    `server_timings` carry `draft_n` / `draft_n_accepted` (MTP and suffix drafts together).
  - `qwen4-35b-st.json` and `qwen4-35b-st-nomtp.json` are the run configs (copies of `Strata-data\qwen4-35b-st.json`;
    MTP off = no `qwen4_mtp` path). `*.engine.log` are the engine logs (the MTP log also holds the thinking-on
    agentic run).
  - `run.ps1` ran the content, prefill and thinking suites and the thinking-off agentic task; `run-think.ps1` the
    thinking-on agentic task (model name `qwen4-35b-st-think`, so it is saved apart).
- **Agentic results:** `ollama-model-tests/models/{qwen4-35b-st,qwen4-35b-st-think}/results/agentic-chat/gpu/ctx-65536`;
  report card `ollama-model-tests/reports/gpu/report_card_agentic_chat.md`.
- **llama.cpp numbers:** `bench/results/qwen4-vs-qwen36-35b-2026-12-04/` (see the earlier report).
- Run 19:15–19:20 on 2026-12-04, Strata 0.2.27, right after the 0.1.73 engine update and the Qwen4 setup.
