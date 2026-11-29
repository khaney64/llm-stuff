# Agent Model Bake-off: Hermes Implementer on a Wide Ticket, 2026-11-29

Eight runs of one Jira ticket through the Hermes jira-dev-orchestrator: three cloud models, three local models, and
re-runs of two local models under changed conditions. Each run's PR got an automated first-pass review, at most one
`@agent` fix round, and a re-review. Every PR was then closed, because the ticket had already been implemented and
merged by the first (2026-11-18) run.

## 0. Setup

**The ticket.** It touches a private C# repo. It adds a shared helper library class plus wiring and unit tests in six
institution-specific scrapers, and ends up changing 16 files and about 800 lines. The ticket spells out every
signature, file and acceptance check. So the test measures how well each model carries out a long, wide, fully
specified change. It does not test design judgement.

**The pipeline.** Hermes runs these stages for every ticket: analyzer → implementer → PR-maker, and pr-followup for
each `@agent` review reply. Only the **implementer** and **pr-followup** stages ran on the model under test. The
analyzer, PR-maker and follow-up reviewer step always ran on `gpt-5.6-sol`. Starting code was identical for every run
(the same base commit).

**The models.**

| Profile | Model | Where it runs | Context window |
| --- | --- | --- | --- |
| `opus55` | claude-opus-5-5 | cloud (Anthropic) | n/a |
| `sol` | gpt-5.6-sol | cloud (OpenAI, Codex subscription) | n/a |
| `carbon` | gemini-4-carbon | cloud (Google) | n/a |
| `qflash-st` | Qwen3.8-Flash-Next on Strata | devbox (11-29) / llmserver (11-18) | 204,800 / 131,072 |
| `qwen27` | qwen38-27b | devbox | 131,072 |
| `inkling` | inkling | devbox | 163,840 |

Local compaction starts at 75% of the window. The iteration cap (`agent.max_turns`) was 80 on 11-18 and 100 on
11-29. When an implementer hit the cap or overflowed its context, an operator or a watcher agent continued it as a new
job, which reuses the stored analysis.

**Conditions changed between runs:**
- `todo_list` was a deferred tool (reached through `tool_search` → `tool_describe` → `tool_call`) until about
  2026-11-29 04:50 UTC. Inkling and both re-runs had it as a direct tool.
- The `qflash-st` re-run moved from llmserver (131K) to devbox (205K). `qwen27`'s re-run changed only the `todo_list`
  exposure. Its window stayed at 131K, which makes it the control.
- The reviewer prompt for the two re-runs added one instruction: check each purchase predicate against how each
  institution's export actually signs quantities. See §3.

## 1. Implementer work

Implementer time and calls are the fair comparison. "AI Ready → PR" also includes the Jira poller pickup delay
(1–7 min) and the sol-run analyzer (2–3.5 min) and PR-maker (about 1 min).

| Run | API calls | Tool calls | Implementer wall time | Compactions | Stopped early? | AI Ready → PR |
| --- | ---: | ---: | ---: | --- | --- | ---: |
| **opus55** | 44 | 48 | **6m31s** | 0 | no | 17m02s |
| **sol** | 69 | 94 | 9m04s | 0 | no | **13m55s** |
| **carbon** | **37** | 126 | 17m06s | 0 | no | 24m47s |
| **qflash-st re-run** (205K) | 68 | 96 | 18m27s | 1 (2m36s) | no | 27m41s |
| qflash-st 11-18 (131K) | 80 + 22 | 175 | 55m19s | 4 (13m48s) | cap (80) | 1h01m48s |
| qwen27 (131K) | 100 + 34 | 165 | 1h15m06s | 4 (17m49s), 1 failed | cap (100) | 1h29m14s |
| qwen27 re-run (131K) | 88 + 20 | 158 | 1h18m29s | 3 (29m14s), 3 failed | context overflow | 1h28m27s |
| inkling (164K) | 100 + 34 | 138 | 2h08m33s | 1 (1m36s) | cap (100) | 2h19m54s |

Every run finished with a passing build and test gate (574–591 tests, depending on how many each model added).

| Run | Decode tok/s | Input / output tokens | `todo_list` calls | Cost |
| --- | ---: | ---: | --- | ---: |
| opus55 | cloud | 4.79M / 38k | 0 | $2.41 (estimate) |
| sol | cloud | 5.54M / 17k | 3 (via bridge) | $0 (subscription) |
| carbon | cloud | 7.50M / 74k | 9 (via bridge) | $2.15 (estimate) |
| qflash-st re-run | 86.6 | 6.68M / 60k | 4 (direct) | local |
| qflash-st 11-18 | 61.3 / 58.9 | 6.42M / 102k | 9 (via bridge) | local |
| qwen27 | 48.6 / 45.9 | 8.84M / 113k | 2 (via bridge), plus 11 `tool_search` calls | local |
| qwen27 re-run | 49.5 / 53.5 | 7.74M / 86k | 8 (direct) | local |
| inkling | 7.4 / 12.4 | 10.48M / 50k | 1 (direct) | local |

Input tokens include cached prompt reads; 6.52M of the qflash-st re-run's 6.68M were cache hits. Inkling decodes
slowly because its KV cache spills from the GPU to host RAM once the context passes about 48K tokens.

## 2. Review results

| Run | Round 1 | Fix round (`@agent` → commit) | Final review |
| --- | --- | ---: | --- |
| opus55 | clean | — | clean |
| carbon | 1 nit, a reviewer error (it called a reflection-only test target unused) | 10m52s | carbon followed the bad nit and edited an existing test |
| sol | 1 nit (line endings in one email literal) | 5m17s | clean |
| qflash-st re-run | 1 major (purchase rule, see §3) | 4m37s | clean |
| qwen27 re-run | 1 major (purchase rule) | 8m17s | clean |
| qwen27 | 1 major (dropped rows with no ticker when the active list is empty) | 8m14s | clean |
| inkling | 1 major (changed a private signature and edited an existing test, which the ticket forbids) + 1 minor (test gap) | 5m14s | 1 major (purchase rule) + 1 minor, left open after the one fix round |
| qflash-st 11-18 | 1 minor (purchase rule, part) | 5m40s, then 6m44s | clean after a second fix round; merged |

Follow-up jobs were short on every model: 14–29 calls and 3–9 minutes.

## 3. The flaw every model shared

The ticket's table defined one institution's "purchase" as `Quantity > 0`. That institution's export also reports
redemptions, exchanges out and outbound transfers with a positive quantity, so all eight first pushes would have
listed some sales as new-fund purchases. The reviews of the first five runs on 11-29 did not check that rule, and
missed it. The 11-18 review caught it over two rounds, which is why the merged code is correct. Adding the instruction
to the re-run reviews caught it on the first pass. Correcting for this, the first push from opus55, carbon, sol, the
qflash-st re-run and the qwen27 re-run had no defect beyond the shared one.

Lesson: when a ticket hands the model a rule, the models apply it as written. Catching a wrong rule falls to the
ticket review and the code review.

## 4. Findings

1. **opus55 is the best all-round implementer**: the fastest, clean, with the fewest tool calls. `sol` is a close
   second. `carbon` is just as clean but about 2.5× slower, using fewer, larger turns (126 tool calls in 37 API calls).
2. **The context window decides how the local models do on wide tickets.** The same `qflash-st` model went from 102
   calls, four compactions and a cap hit at 131K to 68 calls, one compaction and no continuation at 205K. That puts it
   level with `sol` on calls and about 2× `sol` on time.
3. **Direct `todo_list` did not rescue `qwen27`.** The re-run removed the `tool_search` loop (11 calls to 0). But at
   131K it still compacted repeatedly, failed three compactions (29 minutes stalled) and overflowed, ending at the
   same overall time.
4. **Compaction thrash costs tokens as well as time.** The 131K local runs read 7.7–8.8M input tokens, against
   4.8–6.7M for runs that compacted once or not at all, because they re-read files after each compaction.
5. **Inkling's quality is reasonable, but its speed rules it out** until it fits in VRAM: 7–12 tok/s once the KV
   cache spills.
6. **Review bots make mistakes too.** One reviewer finding was wrong (a member it called unused was a reflection
   target), and a model followed it into a regression. Another candidate was dropped on verification. Reviewer prompts
   now tell the reviewer to search test projects for string-based reflection before calling anything unused.

## 5. Implications for model routing and spend

- **Local models.** With more VRAM, and so a ≥200K window held fully on the GPU, the local models look competitive on
  wide tickets. The qflash-st re-run is the evidence. Until then, 131K models suit single-component tickets.
- **carbon.** Paid from existing API credits, and its quality matched the best runs. Its extra wall time (about 17 min
  of implementer time against 6–9) doesn't matter for unattended runs.
- **opus55.** Runs on the $40/month of API credits included with the team subscription. At about $2.41 per
  implementer run on this ticket, that covers roughly 16 wide-ticket runs a month, and more for small tickets.
- **Dropping the $20 OpenAI subscription.** This removes `sol` both as an implementer and from the non-implementer
  roles (analyzer, PR-maker, follow-up reviewer step). Those roles are small: the analyzer took 5–12 calls in 2–3.5
  minutes, the PR-maker 7–10 calls in about 1 minute, and the reviewer step 6–41 seconds. Candidates to take them over:
  - `qflash-st` on devbox. It costs nothing, decodes at 87 tok/s, and these roles stay well inside 205K. When the
    implementer is also `qflash-st`, no model swap is needed.
  - `carbon` on credits.
  - `opus55` on credits. This eats into the implementer budget, although these roles use far fewer tokens than
    implementation.

  None of these has been measured in those roles yet. A short trial is the next step: route the analyzer, PR-maker
  and reviewer to `qflash-st` (or `carbon`) for a few tickets and compare the specs, PR bodies and triage decisions
  with `sol`'s.

## 6. Data sources

Per-job figures come from the orchestrator's session health table and the Hermes transcripts (`state.db`). Decode
speed comes from the LLM proxy's per-request records in InfluxDB. Review findings, timings and fix rounds come from
the `/review-pr` runs. All times are UTC.
