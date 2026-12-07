"""Simulated long coding-agent session against an OpenAI-compatible /v1/chat/completions endpoint.

Each turn pastes real source files (as an agent's file reads would) and asks for new code, so the context
grows the way a coding session does: through targets of ~16K, 32K, 64K, 96K and 118K tokens, then two small
follow-up turns at the top (the steady state of a long session). The full history is resent every turn, so
a server with a prompt cache only computes the new tokens while one without re-reads everything.

Usage: python long_session.py <base_url> <model> <label> <out.json>
                              [--targets 16000,32000,64000,96000,118000] [--followups 2] [--gen 800]
"""
import argparse, glob, json, os, time, urllib.request, uuid

ap = argparse.ArgumentParser()
ap.add_argument("base"); ap.add_argument("model"); ap.add_argument("label"); ap.add_argument("out")
ap.add_argument("--targets", default="16000,32000,64000,96000,118000")
ap.add_argument("--followups", type=int, default=2)
ap.add_argument("--gen", type=int, default=800)
ap.add_argument("--src", default=r"C:\development\ai\TensorFold\zig\src")
ap.add_argument("--stop-at", type=int, default=130_000, help="stop when the context plus --gen would pass this")
args = ap.parse_args()

FILES = sorted(glob.glob(os.path.join(args.src, "**", "*.zig"), recursive=True))
FILES = [f for f in FILES if not f.endswith("_test.zig") and 2_000 < os.path.getsize(f) < 60_000]

TASKS = [
    "Write a Zig function `parseKeyValue(line: []const u8) ?struct { key: []const u8, value: []const u8 }` in the style of the code above, with doc comments and tests.",
    "Write a Python CLI that tails a log file and prints a rolling per-minute count of lines matching a regex, with argparse and type hints.",
    "Write a TypeScript module implementing a token-bucket rate limiter class with unit tests (vitest).",
    "Write a C# ASP.NET Core minimal-API endpoint that streams server-sent events from an IAsyncEnumerable, with xUnit tests.",
    "Write a Zig generic ring buffer `RingBuffer(T, capacity)` with push/pop/iterator, matching the conventions in the files above, plus tests.",
    "Refactor the ring buffer you wrote to support a runtime capacity using an allocator; show the full updated code.",
    "Add bounds-checked `peek(i)` and `clear()` methods to the ring buffer and the tests for them; show the full updated code.",
    "Write a PowerShell function that restarts a Windows service with retries and exponential backoff, with comment-based help.",
]

_file_idx = 0


def take_files(chars_needed):
    global _file_idx
    parts, n, names = [], 0, []
    while n < chars_needed:
        f = FILES[_file_idx % len(FILES)]; _file_idx += 1
        rel = os.path.relpath(f, args.src).replace("\\", "/")
        body = open(f, encoding="utf-8", errors="replace").read()
        parts.append(f"=== file: {rel} ===\n{body}")
        n += len(body); names.append(rel)
    return "\n\n".join(parts), names


def chat(messages):
    body = {"model": args.model, "messages": messages, "max_tokens": args.gen, "temperature": 0,
            "stream": True, "stream_options": {"include_usage": True},
            "chat_template_kwargs": {"enable_thinking": False}}
    req = urllib.request.Request(args.base + "/v1/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    t0 = time.time(); first = last = None; out = []; usage = {}; timings = None
    with urllib.request.urlopen(req, timeout=3600) as resp:
        for raw in resp:
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith("data:") or line == "data: [DONE]":
                continue
            ev = json.loads(line[5:])
            usage = ev.get("usage") or usage
            timings = ev.get("timings") or timings
            for ch in ev.get("choices", []):
                d = ch.get("delta", {}).get("content")
                if d:
                    now = time.time(); first = first or now; last = now; out.append(d)
    end = time.time()
    gen = usage.get("completion_tokens", 0)
    dec = (last - first) if first and last and last > first else 0
    return "".join(out), {
        "prompt_tokens": usage.get("prompt_tokens"), "gen_tokens": gen,
        "ttft_s": round(first - t0, 2) if first else None, "decode_s": round(dec, 2),
        "decode_tps": round((gen - 1) / dec, 1) if dec > 0 and gen > 1 else None,
        "total_s": round(end - t0, 2),
        "server_prompt_computed": (timings or {}).get("prompt_n"),
        "server_prompt_cached": (timings or {}).get("cache_n"),
        "server_prompt_tps": round((timings or {}).get("prompt_per_second") or 0, 1) or None,
        "server_decode_tps": round((timings or {}).get("predicted_per_second") or 0, 1) or None,
    }


system = (f"[session {uuid.uuid4().hex}] You are a senior software engineer working in a large Zig codebase. "
          "The user pastes files as they read them, then asks for code. Reply with complete code blocks and at "
          "most two sentences of explanation.")
messages = [{"role": "system", "content": system}]
res = {"label": args.label, "model": args.model, "base": args.base, "turns": []}
chars_per_token = 3.2
prev_prompt = 0
plan = [int(t) for t in args.targets.split(",")] + [None] * args.followups
session_t0 = time.time()

for i, target in enumerate(plan):
    task = TASKS[i % len(TASKS)]
    if target is not None:
        need_tokens = max(target - prev_prompt - 1000, 500)
        blob, names = take_files(int(need_tokens * chars_per_token))
        user = f"I opened these files:\n\n{blob}\n\nTask: {task}"
    else:
        names = []
        user = f"Follow-up: {task}"
    messages.append({"role": "user", "content": user})
    text, m = chat(messages)
    messages.append({"role": "assistant", "content": text})
    if target is not None and m["prompt_tokens"] and m["prompt_tokens"] > prev_prompt:
        added_chars = len(user)
        added_tokens = m["prompt_tokens"] - prev_prompt
        chars_per_token = max(2.0, min(5.0, added_chars / max(added_tokens, 1)))
    m.update(turn=i, kind="files" if target else "followup", target=target, files=len(names),
             new_prompt_tokens=(m["prompt_tokens"] or 0) - prev_prompt,
             elapsed_session_s=round(time.time() - session_t0, 1))
    prev_prompt = (m["prompt_tokens"] or 0) + (m["gen_tokens"] or 0)
    res["turns"].append(m)
    json.dump(res, open(args.out, "w"), indent=2)
    print(f"[{args.label}] turn {i} {m['kind']:8s} ctx={m['prompt_tokens']:>6} (+{m['new_prompt_tokens']:>6}) "
          f"ttft={m['ttft_s']:>7}s gen={m['gen_tokens']:>4} decode={m['decode_tps']} tok/s "
          f"total={m['total_s']}s srv_computed={m['server_prompt_computed']}", flush=True)
    if (m["prompt_tokens"] or 0) + args.gen > args.stop_at:
        print("context nearly full; stopping"); break

res["session_total_s"] = round(time.time() - session_t0, 1)
json.dump(res, open(args.out, "w"), indent=2)
print(f"[{args.label}] session total {res['session_total_s']}s")
