"""Run ollama-model-tests' agentic-chat task against an OpenAI-compatible server.

Reuses the suite's own loop (spin detection, pruning, classification, saving) by swapping the
`requests` object run_chat_benchmark uses for a shim that speaks /v1/chat/completions (streamed,
so prompt/decode durations are measured the same way for every backend).

Usage: python agentic_chat_oa.py <base_url> <model> [--ctx 65536] [--predict 8192] [--timeout 1800]
"""
import argparse, json, os, sys, time
import requests as real_requests

SUITE = r"C:\development\ai\ollama-model-tests\scripts"
sys.path.insert(0, SUITE)
os.chdir(SUITE)

import run_chat_benchmark as rcb  # noqa: E402
import run_benchmark as rb  # noqa: E402
from config import get_chat_temperature  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("base"); ap.add_argument("model")
ap.add_argument("--ctx", type=int, default=65536)
ap.add_argument("--predict", type=int, default=8192)
ap.add_argument("--timeout", type=int, default=1800)
ap.add_argument("--context-management", default="managed")
ap.add_argument("--thinking", action="store_true")
args = ap.parse_args()


def to_openai(msgs):
    out, pending = [], []
    for m in msgs:
        role = m.get("role")
        if role == "assistant":
            om = {"role": "assistant", "content": m.get("content") or ""}
            tcs = m.get("tool_calls") or []
            if tcs:
                om["tool_calls"], pending = [], []
                for i, tc in enumerate(tcs):
                    fn = tc.get("function", {})
                    a = fn.get("arguments", {})
                    tid = tc.get("id") or f"call_{len(out)}_{i}"
                    om["tool_calls"].append({"id": tid, "type": "function", "function": {
                        "name": fn.get("name"), "arguments": a if isinstance(a, str) else json.dumps(a)}})
                    pending.append(tid)
            out.append(om)
        elif role == "tool":
            out.append({"role": "tool", "tool_call_id": pending.pop(0) if pending else "call_orphan",
                        "content": m.get("content", "")})
        else:
            out.append({"role": role, "content": m.get("content", "")})
    return out


class _Resp:
    def __init__(self, data): self._d = data
    def raise_for_status(self): pass
    def json(self): return self._d


class Shim:
    RequestException = real_requests.RequestException

    @staticmethod
    def post(url, json=None, timeout=None, **kw):
        opts = json.get("options", {}) or {}
        body = {"model": args.model, "messages": to_openai(json["messages"]), "tools": json.get("tools"),
                "max_tokens": opts.get("num_predict", args.predict), "stream": True,
                "stream_options": {"include_usage": True},
                "chat_template_kwargs": {"enable_thinking": bool(args.thinking)}}
        if "temperature" in opts:
            body["temperature"] = opts["temperature"]
        t0 = time.time(); first = last = None
        content, reasoning, usage, tcalls = [], [], {}, {}
        with real_requests.post(args.base + "/v1/chat/completions", json=body, stream=True, timeout=timeout) as r:
            r.raise_for_status()
            for raw in r.iter_lines():
                line = raw.decode("utf-8", "replace").strip() if raw else ""
                if not line.startswith("data:") or line == "data: [DONE]":
                    continue
                ev = __import__("json").loads(line[5:])
                usage = ev.get("usage") or usage
                for ch in ev.get("choices", []):
                    d = ch.get("delta", {}); got = False
                    if d.get("content"): content.append(d["content"]); got = True
                    if d.get("reasoning_content"): reasoning.append(d["reasoning_content"]); got = True
                    for tc in d.get("tool_calls") or []:
                        s = tcalls.setdefault(tc.get("index", 0), {"id": None, "name": "", "arguments": ""})
                        s["id"] = s["id"] or tc.get("id")
                        fn = tc.get("function") or {}
                        s["name"] += fn.get("name") or ""; s["arguments"] += fn.get("arguments") or ""
                        got = True
                    if got:
                        now = time.time(); first = first or now; last = now
        end = time.time()
        msg = {"role": "assistant", "content": "".join(content), "thinking": "".join(reasoning)}
        if tcalls:
            calls = []
            for i in sorted(tcalls):
                s = tcalls[i]
                try:
                    a = __import__("json").loads(s["arguments"]) if s["arguments"] else {}
                except ValueError:
                    a = s["arguments"]
                calls.append({"id": s["id"] or f"call_{i}", "function": {"name": s["name"], "arguments": a}})
            msg["tool_calls"] = calls
        first = first or end; last = last or end
        return _Resp({"message": msg,
                      "prompt_eval_count": usage.get("prompt_tokens", 0),
                      "eval_count": usage.get("completion_tokens", 0),
                      "prompt_eval_duration": int((first - t0) * 1e9),
                      "eval_duration": int((last - first) * 1e9)})


rcb.requests = Shim
rb.unload_model = lambda model: None

rb.run_single_chat_benchmark(
    args.model, "agentic-chat", "gpu", num_ctx_override=args.ctx, num_predict_override=args.predict,
    timeout=args.timeout, context_management=args.context_management,
    temperature=get_chat_temperature(args.model))
