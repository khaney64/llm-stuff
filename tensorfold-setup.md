# TensorFold on the devbox (`qwen27-tf`)

[TensorFold](https://github.com/ashhart/TensorFold) is a Zig/CUDA inference engine with an OpenAI-compatible server. On
the devbox it serves Qwen3.8-27B with z-lab's DFlash2 speculative drafter as the llama-swap model `qwen27-tf`. Windows
has no release binaries; it is built from source.

## Toolchain

| Piece | Version / location | Notes |
| --- | --- | --- |
| Zig | 0.17.0 at `C:\development\tools\zig-0.17.0` | Portable zip; extract with `C:\Windows\System32\tar.exe -xf`. |
| CUDA Toolkit | 13.4 at `%CUDA_PATH%` | Toolkit components only, no display driver (see below). |
| MSVC | VS 18 (2026) Professional, "Desktop development with C++" (MSVC 14.51) | nvcc's host compiler. |

CUDA 13.4 accepts MSVC `_MSC_VER` 1920–1959 in principle, but VS2019 BuildTools (14.29) fails on every kernel. Use VS
2022 or VS 2026.

CUDA was installed through winget with an explicit component list, so the display driver is left alone:

```powershell
$v='13.4'
$parts = 'nvcc','nvvm','cudart','crt','nvrtc','nvrtc_dev','cublas','cublas_dev','nvfatbin','nvdisasm','cuobjdump','nvjitlink','visual_studio_integration' | % { "${_}_$v" }
winget install --id Nvidia.CUDA --version $v --exact --override ('-s ' + ($parts -join ' '))
```

`nvvm` is required. In CUDA 13 it is a separate component from `nvcc`, and without it nvcc fails every kernel with
"The system cannot find the path specified" (it cannot find `nvvm\bin\cicc.exe`).

## Build

The source is at `C:\development\ai\TensorFold`, tag `v1.2.7`. Run from a `vcvars64.bat` environment. If PATH is
minimal, put `C:\Program Files (x86)\Microsoft Visual Studio\Installer` on it first so vcvars finds `vswhere`.

```bat
call "C:\Program Files\Microsoft Visual Studio\18\Professional\VC\Auxiliary\Build\vcvars64.bat"
set "PATH=C:\development\tools\zig-0.17.0;%PATH%"
cd /d C:\development\ai\TensorFold
zig build native install -Dsm=86 -Dstrip=true -Dnvcc="%CUDA_PATH%\bin\nvcc.exe"
git clone --branch v0.2.8 --recurse-submodules https://github.com/mlc-ai/xgrammar C:\development\ai\xgrammar
zig build grammar -Dxgrammar=C:\development\ai\xgrammar
zig-out\bin\tf-cuda-test.exe info
zig-out\bin\tf-cuda-test.exe smoke
```

The server is `zig-out\native\bin\tensorfold-native.exe`. `tfgrammar.dll` lands in `zig-out\native\lib`. It is needed
for `tool_choice: "required"` or a named tool, and for `response_format`; without it those requests get HTTP 400.

## Models

These are MLX safetensors, not GGUF. They live in the HF cache (`%USERPROFILE%\.cache\huggingface\hub`), and the server
resolves the repo ids from there.

```
tensorfold-native pull TensorFold/Qwen3.8-27B-MLX-4bit   # 15.0 GiB
tensorfold-native pull z-lab/Qwen3.8-27B-DFlash2         # 3.6 GiB bf16, quantized to 4-bit at load
```

## Context size on a 24 GB 3090

TensorFold refuses at startup with the exact figures when a window doesn't fit. The model takes 16.06 GiB with the
drafter (15.05 GiB without it). There is a 1 GiB reserve, and a stream costs about 0.96 GiB plus 64 KB per token.

| `--context` | Drafter | Result |
| --- | --- | --- |
| 131072 | yes | refused: needs 8.96 GiB, 5.70 left |
| 131072 | no (`--no-drafts`) | refused: needs 8.61 GiB, 6.71 left |
| 81920 | yes | refused: needs 5.96 GiB, 5.70 left |
| **73728** | **yes** | **serves: 5.46 GiB window, 23.5 GiB total VRAM** |
| 131072 + `--kv-cache fp8` | yes | serves: 5.02 GiB window, 23.0 GiB total VRAM |

### Why the default (bf16) cache tops out near 77K

Qwen3.8-27B is a hybrid model. Only 16 of its 64 layers use full attention (`full_attention_interval` 4); the other 48
are DeltaNet layers with a fixed-size recurrent state. Each attention layer keeps 4 KV heads × 256 dims for both K and
V, which is 32,768 cache values per token.

| Cache format | Bytes per token | 131072 window |
| --- | ---: | ---: |
| TensorFold default, bf16 (2 B/value) | 64 KiB | 8.0 GiB |
| TensorFold `--kv-cache fp8` (e4m3 plus a scale per row) | ~32 KiB | ~4.0 GiB |
| llama.cpp `q8_0` (34 B per 32 values) | 34 KiB | 4.25 GiB |

- **Fixed cost per stream:** about 0.96 GiB on top of the cache. That's the DeltaNet recurrent state plus the verify
  rows and buffers for the draft model.
- **Weights:** about the same on both, 15.0 GiB of MLX 4-bit versus 15.3 GiB of GGUF Q4_K_M.
- **Overheads llama.cpp doesn't have:** TensorFold holds back a 1 GiB reserve, and loading the DFlash2 drafter takes
  another ~1 GiB.

**Without fp8:** the ceiling is about 77K with the drafter, or about 98K with `--no-drafts`, which decodes plain at
about half speed.

**With `--kv-cache fp8`:** 131072 fits with the drafter. It costs 5–10% of decode speed. Prefill also slows down, more
so on long prompts, because the 3090 (sm_86) has no hardware FP8 and the engine converts in software. Quality checks
still passed: valid JSON, a correct reasoning answer, and the hidden fact found at 8K, 32K, 60K and 128K.

| Prompt length | bf16 cache, prefill (TTFT) | fp8 cache, prefill (TTFT) |
| --- | ---: | ---: |
| 8K | 1,136 tok/s (6.9 s) | 1,116 tok/s (7.0 s) |
| 32K | 1,034 tok/s (29.4 s) | 969 tok/s (31.4 s) |
| 60K | 920 tok/s (66.7 s) | 819 tok/s (74.8 s) |
| 128K | does not fit | 622 tok/s (205.9 s) |

## llama-swap

The `qwen27-tf` entry in `llama-swap/configs/devbox.yaml` runs the exe directly on `:8082`, behind `proxy.js` on `:8081`.
The port-8082 cleanup in `windows/start-swap.ps1` and `manage.ps1` matches `tensorfold-native.exe` as well as
`llama-server.exe`.

- **Cold load:** about 70 s standalone, and about 130 s for a first request through llama-swap (`healthCheckTimeout`
  is 600).
- **First measurements** (one stream, greedy, thinking off):
  - Prose: 78 tok/s.
  - Code: 311 tok/s (240 of 298 drafted tokens accepted).
  - The server logs `accepted=` and `tok/s=` per request.
- **API differences from llama.cpp:**
  - No `/props`: `proxy.js` uses `--default-ctx` (65535), so its context % is relative to that, not to 73728.
  - No `timings`: `proxy.js` uses its token-timestamp fallback.
  - `chat_template_kwargs.enable_thinking` and `thinking_budget` are honoured. Reasoning is returned in
    `reasoning_content`.
- **No prompt cache on Windows,** so every agent turn re-prefills the whole prompt. At 120K that is about 3 minutes
  before the first token, even for a one-line follow-up. See "Prompt cache on Windows" below.

## Prompt cache on Windows

The CUDA engine for this model can keep a host-RAM prompt cache, enabled with `--prompt-cache-gib N`. On Windows the
flag is accepted but does nothing, and the startup line says "no prompt cache":
- `hostCacheBytes` in `zig/src/native/cuda_memory.zig` reads `/proc/meminfo`.
- That file is missing on Windows, so the budget is always 0.
- v1.2.7 and `main` (2026-11-13) both have this code.

**The local fix** is on branch `local/windows-host-prompt-cache`. It adds `memoryAvailable()` over
`GlobalMemoryStatusEx` in `zig/src/platform/win_c.zig` and uses it in `hostCacheBytes` on Windows. With it, the cache
turns on and follow-ups at 120K start in about 3 s.

However, with a 16 GiB cache:
- startup took 90–180 s;
- decode slowed by 20–50% on short prompts and to 13–46 tok/s at long context;
- **the graphics stack failed.** During repeated cache-enabled runs, Windows' graphics kernel took a 25.5 GB watchdog
  live dump (LiveKernelEvent 0x193). The Remote Desktop and console display drivers then failed, and the machine
  needed a reboot.

> **Warning:** don't run `--prompt-cache-gib` on the devbox while the 3090 also drives the displays. If you must test
> it, keep VRAM headroom and a small cache (≤ 4 GiB), and watch `C:\Windows\LiveKernelReports` for new
> `WATCHDOG-*.dmp` files.

So the fixed build isn't used for llama-swap. Details are in `reports/model-test-report-2026-11-12-tensorfold.md` §4c–4d.

**Rebuild note:** the patch touches `win_c.zig`, which every module imports, so `zig build native install` recompiles
everything. That took about 14 minutes. To rebuild only the server, run `zig build native` instead of `native install`.

**Upstream:** the CUDA warm-turn work is tracked in TensorFold #2812 (PRs #2824 and #2873). The paged-KV and radix
prompt-cache roadmap is #2444. The Windows `/proc/meminfo` gap had not been reported as of 2026-11-13.

## Verdict (2026-11-13)

For coding at 131K on this machine, stay on llama.cpp `qwen38-27b`. Its prompt cache and context checkpoints make
follow-ups near-instant. `qwen27-tf` remains in `devbox.yaml` (72K, default cache) for one-shot generation, where
DFlash2's 2.5–3.7× faster decode pays off.
