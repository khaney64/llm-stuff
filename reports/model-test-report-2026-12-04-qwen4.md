# Model Test Comparison Report: Qwen4-35B-A3B vs Qwen3.6-35B-A3B on llama.cpp, 2026-12-04

Qwen4-35B-A3B (`qwen4exp` architecture, Unsloth GGUFs) against the Qwen3.6-35B-A3B it would replace, on the same
RTX 3090 and the same llama.cpp build. Qwen4 was tested in three placements to find one that fits the card, then
both models were tested with MTP speculative decoding.

## TL;DR

- **Use Qwen4 UD-IQ4_XS on one 3090.** It is the only Qwen4 quant tested that fits on the card at 85K context. Q4_K_M
  leaves five to eight expert layers on the CPU and decodes 14–29% slower. `qwen4-35b` now points at IQ4_XS.
- **Qwen4 decodes 16–22% slower than Qwen3.6**, with both entirely on the GPU. MTP doesn't change this: with MTP on,
  Qwen4 is still 10–23% behind.
- **Qwen4 is much better at reasoning.** It solved the reasoning prompt in about 1,000 tokens and 8–9 s. Qwen3.6 used
  the full 6,000-token limit (40 s) and never answered, with or without MTP. That is one prompt, so a strong hint, not
  a measurement.
- **Long prompts favour Qwen4.** At 60K tokens it prefills 21% faster than Qwen3.6.
- **Agentic tool calling with thinking off:** both scored A (10.0). Qwen3.6 was faster, 16 s against 22 s.
- **MTP is a mixed result on this card.** It speeds up code, JSON, tool calls and long-context decode by 6–22%, but
  slows prose. It also cuts prefill by 24–47%, because the MTP layer's extra VRAM pushes some experts onto the CPU.
  Qwen4 MTP started and ran despite the open llama.cpp bugs. Its output is not token-identical to the non-MTP run,
  but every answer, needle and tool call was still correct.
- **Recommendation:** with thinking off and short prompts, keep Qwen3.6. Use Qwen4 IQ4_XS for reasoning-heavy or
  long-context work. Don't adopt MTP for either model at 85K until it fits without offloading experts.

## 0. Test environment

**Hardware:** one NVIDIA RTX 3090 (24 GB, sm_86) on `devbox`, 96 GB RAM.

| | Qwen3.6 | Qwen4 Q4_K_M 131K | Qwen4 Q4_K_M 85K | Qwen4 IQ4_XS 85K |
| --- | --- | --- | --- | --- |
| Weights | `Qwen3.6-35B-A3B-UD-Q4_K_M` (20.6 GiB) | `Qwen4-35B-A3B-UD-Q4_K_M` (22.0 + 10.7 GiB) | same | `Qwen4-35B-A3B-UD-IQ4_XS` (19.1 + 10.7 GiB) |
| Context | 85,000 | 131,072 | 85,000 | 85,000 |
| Expert layers on the CPU | none (`-ngl auto`) | 32–39 | 35–39 | **none** |
| VRAM in use | 23.8 GB | 23.9 GB | 23.9 GB | 22.5 GB |

Common settings: llama.cpp **b12991** (pre-built, CUDA 12.4) for every run, `--parallel 1`, q8_0 K/V cache,
flash attention, batch and ubatch 2048. No speculative decoding except in §5. Qwen4 has no `-ngl`, so `-fit` places
the experts.

**The Qwen4 GGUF:** each quant is two files. The second holds one tensor, `per_layer_token_embd.weight`, the
10.7 GiB n-gram ("Engram") table. It is a row lookup, so it sits in system RAM at no real cost. It is byte-identical
across quants (same SHA-256), so the IQ4_XS part 2 is a hard link to the Q4_K_M part 2. Not counting that table,
Qwen4's Q4_K_M is 1.4 GiB larger than Qwen3.6's. That is enough to push five to eight layers of experts onto the CPU.

**Build:** b12359 cannot load these files. Qwen4 support (llama.cpp #33626, first in b12974) adds the `qwen4`
pre-tokenizer named in the GGUF, plus the parser for Qwen4's tool-response turn and compact `<think></think>`. Every
llama.cpp entry in `devbox.yaml` moved from b12359 to b12991 for this test.

**How the measurements were taken:**
- **Path:** a standalone server on `:8082` with llama-swap stopped, so there is no proxy in the path.
- **Sampling:** every request was streamed at temperature 0 (the agentic task uses its own temperature).
  Thinking was off except in §3.
- **Timing:** TTFT and decode speed were measured on the client side. Decode speed is generated tokens divided by the
  time from the first to the last streamed token.

## 1. Decode speed by content type

Decode in tok/s; total time in brackets.

| Prompt | Qwen3.6 | Qwen4 Q4_K_M 131K | Qwen4 Q4_K_M 85K | **Qwen4 IQ4_XS 85K** | IQ4_XS vs 3.6 |
| --- | ---: | ---: | ---: | ---: | ---: |
| prose (short story) | **140.2** (4.4 s) | 80.3 (6.7 s) | 85.1 (6.8 s) | 113.7 (4.6 s) | −19% |
| code: new module + tests (2000-token cap) | **135.7** (14.9 s) | 82.1 (24.6 s) | 86.3 (23.4 s) | 113.5 (17.7 s) | −16% |
| code: C# refactor | **141.2** (2.5 s) | 82.0 (6.5 s) | 92.7 (5.6 s) | 115.9 (4.5 s) | −18% |
| JSON extraction (3.6K-token doc) | **143.7** (3.5 s) | 80.9 (7.3 s) | 90.8 (6.6 s) | 112.0 (5.0 s) | −22% |
| summary (3.6K-token doc) | **142.0** (4.3 s) | 81.1 (6.5 s) | 89.8 (6.4 s) | 111.1 (6.0 s) | −22% |
| single tool call | **181.9** (0.5 s) | 107.2 (0.8 s) | 121.1 (0.7 s) | 141.4 (0.6 s) | −22% |

- **Getting the experts off the CPU is the big win:** at the same 85K context, IQ4_XS decodes 17–34% faster than
  Q4_K_M, and 32–42% faster than the first Q4_K_M run at 131K. Cutting Q4_K_M's context to 85K freed only three
  expert layers and gained 5–13%.
- **Qwen4 is still ~20% slower than Qwen3.6 with nothing on the CPU.** That gap belongs to the model, not the
  placement. Likely causes: the n-gram lookups run on the CPU every token, and there are 4 hyper-connection streams per
  layer. Neither was profiled.
- **Output:** both models made the same tool call, `get_weather {"city":"Pittsburgh","units":"f"}`. Both hit the
  2000-token cap on the new-module prompt.

## 2. Long-prompt prefill and retrieval

TensorFold documentation with one hidden "needle" sentence. Time to first token (TTFT), with prefill speed in
brackets.

| Prompt | Qwen3.6 | Qwen4 Q4_K_M 131K | Qwen4 Q4_K_M 85K | **Qwen4 IQ4_XS 85K** | Needle (all four) |
| --- | ---: | ---: | ---: | ---: | :---: |
| 8K (7.8K tok) | 1.86 s (4,182) | 3.25 s (2,399) | 3.03 s (2,571) | **1.85 s (4,218)** | ✓ |
| 32K (30.3K tok) | 7.91 s (3,837) | 12.22 s (2,483) | 11.62 s (2,612) | **7.65 s (3,965)** | ✓ |
| 60K (61.2K tok) | 18.32 s (3,343) | 23.44 s (2,613) | 22.04 s (2,780) | **15.09 s (4,060)** | ✓ |
| Decode after the 60K prompt | **90.6** tok/s | 58.4 | 65.2 | 74.6 | |

- **On prefill, Qwen4 IQ4_XS matches Qwen3.6 at 8K and 32K, and beats it at 60K:** 21% faster prefill, so the
  first token comes 18% sooner. Its prefill speed barely
  changes between 8K and 60K (4,218 → 4,060 tok/s). Qwen3.6 loses 20% over the same range. That fits Qwen4's sparse
  attention, but this test does not isolate it.
- Decode slows as the context grows for both models. Qwen4 loses a little less (−27% from 8K to 60K, vs −37%).
- All four runs found the needle at every size.

## 3. Reasoning (thinking on)

A two-train meeting problem; the answer is 10:56:40, 155.6 km from A. Limit 6000 tokens.

| | Answer | Tokens | Time |
| --- | --- | ---: | ---: |
| Qwen3.6 | **none**: still thinking at the 6000-token cap (15.7K chars of reasoning) | 6000 | 42.3 s |
| Qwen4 Q4_K_M 131K | 10:57, 155.6 km ✓ | 942 | 12.2 s |
| Qwen4 Q4_K_M 85K | 10:57, 155.6 km ✓ | 991 | 11.2 s |
| Qwen4 IQ4_XS 85K | 10:57, 155.56 km ✓ | 982 | **9.0 s** |

Qwen4 answered in about a sixth of the token limit. Its reasoning was about 1,000 characters, against Qwen3.6's
15,700 without an answer. This matches Qwen's claim that Qwen4's thinking is "markedly more concise". It is one
prompt, so it is a strong hint, not a measurement.

## 4. Agentic tool calling (`ollama-model-tests` agentic-chat)

The suite's multi-turn portfolio-risk task: 8 tools and 3 portfolios, managed context, `num_ctx` 65536, **thinking
off**. Run with `bench/agentic_chat_oa.py` and scored with `evaluate_agentic_chat.py --mode gpu --ctx-size 65536`.
Qwen4 is the IQ4_XS build (the new `qwen4-35b` profile).

| | Grade | Turns | Tool calls | Tools used | Tokens (prompt + gen) | Decode | Wall time |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Qwen3.6 | **A (10.0)** | 7 | 16 / 16 ok | 6/8 | 23,395 + 2,134 | 148.0 tok/s | **15.9 s** |
| Qwen4 IQ4_XS | **A (10.0)** | 6 | 17 / 17 ok | 6/8 | 18,393 + 2,210 | 110.3 tok/s | 21.6 s |

- Both were perfect on this task. Qwen4 took one fewer turn and 21% fewer prompt tokens.
- With thinking off, Qwen3.6's faster decode wins on time. The concise-thinking advantage from §3 only applies with
  thinking on, which this run did not test.

## 5. MTP speculative decoding

Both models have a built-in MTP head that drafts tokens for the main model to verify (`--spec-type draft-mtp
--spec-draft-n-max 2`, one slot, as Unsloth's README recommends).
- **Qwen4:** same IQ4_XS file as above, profile `qwen4-35b-mtp`.
- **Qwen3.6:** the plain Unsloth GGUFs have **no** MTP layer (40 blocks, no `nextn` tensors), including the file named
  `-non-mtp`. So this run used `unsloth/Qwen3.6-35B-A3B-MTP-GGUF` UD-Q4_K_M (21.1 GiB), profile `qwen36-35b-mtp`.
  Apart from the MTP layer, it gives the same output as the plain file (identical text on 4 of 10 prompts, including
  the 6,000-token thinking run), so the main weights appear to be the same.

**Placement caveat:** both non-MTP runs kept every weight on the GPU. Both MTP runs logged `tensor overrides to CPU
are used`, so the MTP layer's extra VRAM made `-fit` move some experts onto the CPU. VRAM in use was 23.7 GB for
Qwen3.6 and 23.8 GB for Qwen4. The number of layers moved wasn't measured, because the card was in use afterwards.
This costs prefill, and holds back some of MTP's decode gain.

**Decode, tok/s (draft acceptance in brackets):**

| Prompt | Qwen3.6 | Qwen3.6 MTP | Qwen4 IQ4_XS | Qwen4 IQ4_XS MTP | Qwen4 vs 3.6, both MTP |
| --- | ---: | ---: | ---: | ---: | ---: |
| prose | 140.2 | 121.5 (53%) | 113.7 | 94.5 (38%) | −22% |
| code: new module + tests | 135.7 | **154.8** (94%) | 113.5 | **131.8** (74%) | −15% |
| code: C# refactor | 141.2 | **158.8** (91%) | 115.9 | **127.8** (73%) | −20% |
| JSON extraction | 143.7 | **152.7** (100%) | 112.0 | **123.6** (79%) | −19% |
| summary | 142.0 | 131.3 (68%) | 111.1 | **117.8** (68%) | −10% |
| single tool call | 181.9 | **213.8** (100%) | 141.4 | **164.4** (65%) | −23% |
| thinking (train problem) | 142.7 | **153.4** (87%) | 112.7 | **128.7** (72%) | −16% |
| decode after 60K prompt | 90.6 | **106.4** (77%) | 74.6 | **90.7** (56%) | −15% |

**Prefill, 60K prompt:** Qwen3.6 3,343 → 2,556 tok/s with MTP, first token 18.3 → 24.0 s. Qwen4 4,060 → 2,435 tok/s,
first token 15.1 → 25.2 s. 8K and 32K lose a similar share: 25% for Qwen3.6, 43–47% for Qwen4.

- **MTP helps predictable output and hurts prose.** Code, JSON and tool calls gain 6–18%, long-context decode gains
  17–22%, and Qwen4's thinking gains 14%. Prose loses 13–17%, where acceptance falls to 38–53%.
- **Qwen3.6's MTP head is more accurate:** 91–100% acceptance on code, JSON and tool calls, against Qwen4's 65–79%.
  So MTP doesn't close the gap between them. Qwen4 is still 10–23% slower.
- **Qwen4 MTP works on b12991 with one slot.** It loaded, ran all ten prompts, and its server stayed up. The open
  startup abort (#30860) did not occur in this configuration, and one slot avoids the #33673 crash.
- **Correctness:** with MTP on, output was not token-identical to the non-MTP run for either model. It matched on JSON
  extraction and the tool call for both, then drifted within the first 6–350 characters on the other prompts. Qwen3.6
  drifts the same way, so this looks like llama.cpp's batched draft verification changing floating-point rounding,
  not a Qwen4-specific fault. But this test can't rule out a small MTP bug. The final results all held: every needle
  found, the same tool call, Qwen4's thinking answer still correct (10:57, 155.6 km), and Qwen3.6 still unanswered at
  6,000 tokens.

## 6. Takeaways

1. **Use UD-IQ4_XS for Qwen4 on a single 3090.** It is the only quant tested that keeps every expert on the GPU at
   85K, with 1.3 GB of VRAM to spare. `qwen4-35b` now points at it. Q4_K_M stays available as `qwen4-35b-q4km` in
   `server.ps1` (no llama-swap entry).
2. **Thinking off, Qwen3.6 is still faster.** Decode is ~20% faster, and on the agentic task it finished in 16 s
   against 22 s, with the same grade.
3. **Thinking on, Qwen4 looks better.** On the one reasoning prompt it was right in 8–9 s with or without MTP.
   Qwen3.6 ran ~40 s and never answered. If that holds on more tasks, Qwen4 finishes reasoning work faster despite the
   slower decode.
4. **Long prompts favour Qwen4.** At 60K tokens, IQ4_XS prefills 21% faster than Qwen3.6, and its first token
   comes 18% sooner.
5. **MTP isn't worth it at 85K yet, for either model.** The decode gain on code and tool calls is real (6–18%), but
   the MTP layer pushes experts onto the CPU, which costs 24–47% of prefill, and prose gets slower. A profile that fits
   MTP without offloading (smaller context or ubatch) might change that. The `qwen36-35b-mtp` and `qwen4-35b-mtp`
   profiles stay in `server.ps1` with no llama-swap entries.
6. **Not tested yet:**
   - The agentic task with thinking on.
   - `long_session.py`.
   - MTP with a smaller context or ubatch, so that nothing is offloaded.
   - Anything at 131K on IQ4_XS.

## Appendix: harness and data

- **Raw results:** `bench/results/qwen4-vs-qwen36-35b-2026-12-04/`.
  - `qwen36-35b-oa.json` is Qwen3.6.
  - `qwen4-35b-oa.json` is Qwen4 Q4_K_M at 131K, the first run, before the profile changed.
  - `qwen4-35b-85k-oa.json` is Qwen4 Q4_K_M at 85K.
  - `qwen4-35b-iq4xs-85k-oa.json` is Qwen4 IQ4_XS at 85K.
  - `qwen36-35b-mtp-oa.json` and `qwen4-35b-mtp-oa.json` are the MTP runs. Their `server_timings` include
    `draft_n` and `draft_n_accepted`.
  - `*-fit.txt` is the `llama-fit-params` placement output.
  - `*-agentic.log` holds the agentic runs.
- **Agentic results:** `ollama-model-tests/models/{qwen36-35b,qwen4-35b}/results/agentic-chat/gpu/ctx-65536`. The
  report card is `ollama-model-tests/reports/gpu/report_card_agentic_chat.md`.
- **Commands:** each is run against `http://127.0.0.1:8082`, with llama-swap stopped.
  - `oa_bench.py <base> <model> <label> <out.json>`
  - `agentic_chat_oa.py <base> <model> --ctx 65536`
- **Config changes made for this test:**
  - `llama.cpp/pre-built/server.ps1`: added `qwen4-35b` (IQ4_XS, 85K), `qwen4-35b-q4km` (Q4_K_M, 85K),
    `qwen4-35b-mtp` and `qwen36-35b-mtp` (both 85K, `Mtp = $true`).
  - `llama-swap/configs/devbox.yaml`: added a `qwen4-35b` entry, and moved every llama.cpp entry from b12359 to
    b12991.
  - `proxy-models.json`: added the Qwen4 names to the `qwen-reasoning` profile. Before this, the proxy used the
    fallback policy for `qwen4-35b`, which forced thinking off and capped `max_tokens` at 8K.
  - `llama-swap/configs/devbox.yaml`: removed the `qwen36-35b-mtp` entry. It pointed at a `server.ps1` profile that
    didn't exist then, so it could never start. The new profile has no llama-swap entry.
  - **Model files:** `D:\models\Qwen4-35B-A3B` and `D:\models\Qwen3.6-35B-A3B-MTP`, each reached through a junction
    under `llama.cpp\models` (C: is nearly full). `server.ps1` resolves paths relative to itself, so an absolute
    `D:\` path does not work.
- **Qwen3.6 moved builds too.** All the Qwen3.6 numbers here are on b12991, not the b12359 it used to run on. That
  build includes in-place recurrent-state reads (#30139), which should make it slightly faster than before. No
  b12359 baseline was taken.
