"""Speed / prefill / thinking bench against an OpenAI-compatible /v1/chat/completions endpoint.

Usage: python oa_bench.py <base_url> <model> <label> <out.json> [--suites content,prefill,thinking]
                          [--prefill-sizes 8k=30000,32k=120000,60k=220000]
Every request is streamed; timings are measured client-side so both backends are judged the same way.
The prefill corpus is TensorFold's docs (C:\\development\\ai\\TensorFold\\docs); ~3.6 chars per token.
"""
import json, sys, time, uuid, glob, os, urllib.request, argparse

ap = argparse.ArgumentParser()
ap.add_argument("base"); ap.add_argument("model"); ap.add_argument("label"); ap.add_argument("out")
ap.add_argument("--suites", default="content,prefill,thinking")
ap.add_argument("--prefill-sizes", default="8k=30000,32k=120000,60k=220000",
                help="comma list of name=chars for the needle-in-a-haystack prefill suite")
args = ap.parse_args()

TF_DOCS = r"C:\development\ai\TensorFold\docs"


def stream(messages, max_tokens, thinking=False, tools=None):
    body = {"model": args.model, "messages": messages, "max_tokens": max_tokens, "temperature": 0,
            "stream": True, "stream_options": {"include_usage": True},
            "chat_template_kwargs": {"enable_thinking": thinking}}
    if tools:
        body["tools"] = tools
    req = urllib.request.Request(args.base + "/v1/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    t0 = time.time(); first = None; first_content = None; last = None
    content, reasoning, usage, timings, tcalls = [], [], None, None, {}
    with urllib.request.urlopen(req, timeout=1800) as resp:
        for raw in resp:
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith("data:") or line == "data: [DONE]":
                continue
            ev = json.loads(line[5:])
            usage = ev.get("usage") or usage
            timings = ev.get("timings") or timings
            for ch in ev.get("choices", []):
                d = ch.get("delta", {})
                got = False
                if d.get("content"):
                    content.append(d["content"]); got = True
                    first_content = first_content or time.time()
                if d.get("reasoning_content"):
                    reasoning.append(d["reasoning_content"]); got = True
                for tc in d.get("tool_calls") or []:
                    slot = tcalls.setdefault(tc.get("index", 0), {"name": "", "arguments": ""})
                    fn = tc.get("function") or {}
                    slot["name"] += fn.get("name") or ""; slot["arguments"] += fn.get("arguments") or ""
                    got = True
                if got:
                    now = time.time(); first = first or now; last = now
    end = time.time()
    gen = (usage or {}).get("completion_tokens", 0)
    decode_s = (last - first) if first and last and last > first else 0
    return {
        "prompt_tokens": (usage or {}).get("prompt_tokens"), "gen_tokens": gen,
        "ttft_s": round(first - t0, 3) if first else None,
        "decode_s": round(decode_s, 3), "total_s": round(end - t0, 3),
        "decode_tps": round((gen - 1) / decode_s, 1) if decode_s > 0 and gen > 1 else None,
        "prefill_tps": round((usage or {}).get("prompt_tokens", 0) / (first - t0), 1) if first else None,
        "reasoning_chars": len("".join(reasoning)),
        "content": "".join(content), "tool_calls": list(tcalls.values()),
        "server_timings": timings,
    }


def doc_corpus():
    files = sorted(glob.glob(os.path.join(TF_DOCS, "**", "*.md"), recursive=True))
    files.sort(key=lambda p: -os.path.getsize(p))
    return [open(f, encoding="utf-8", errors="replace").read() for f in files]


CORPUS = doc_corpus()


def build_doc(target_chars):
    out, n, i = [], 0, 0
    while n < target_chars:
        chunk = CORPUS[i % len(CORPUS)]; i += 1
        out.append(chunk); n += len(chunk)
    return "\n\n".join(out)[:target_chars]


WINDOWS_MD = open(os.path.join(TF_DOCS, "WINDOWS.md"), encoding="utf-8").read()
CSHARP = r'''
public class OrderService {
    private readonly IOrderRepository _repo; private readonly ILogger<OrderService> _log;
    public OrderService(IOrderRepository repo, ILogger<OrderService> log) { _repo = repo; _log = log; }
    public decimal Total(int orderId) {
        var o = _repo.Get(orderId);
        if (o == null) { _log.LogWarning("missing " + orderId); return 0; }
        decimal t = 0;
        foreach (var l in o.Lines) { if (l.Qty > 0) { t = t + l.Qty * l.Price; } }
        if (o.Customer != null && o.Customer.IsVip == true) { t = t - t * 0.1m; }
        if (t > 1000) { t = t - 25; }
        return t;
    }
}'''
WEATHER_TOOL = [{"type": "function", "function": {"name": "get_weather", "description": "Get current weather for a city",
                 "parameters": {"type": "object", "properties": {"city": {"type": "string"},
                                "units": {"type": "string", "enum": ["c", "f"]}}, "required": ["city"]}}}]

CONTENT = [
    ("prose", "Write a 400-word short story about a lighthouse keeper who discovers the light has been signalling to someone.", 900, None),
    ("code-new", "Write a complete Python module implementing an LRU cache class with get/put/delete, O(1) operations using a dict and a doubly linked list, type hints, docstrings, and a set of pytest unit tests.", 2000, None),
    ("code-refactor", "Refactor this C# to be idiomatic modern C# (null handling, LINQ, named constants, structured logging). Return only the full refactored class.\n```csharp" + CSHARP + "\n```", 1200, None),
    ("json-extract", "Extract every model mentioned in the following document as a JSON array of objects with keys name, quantization, gpu, tokens_per_second (number or null). Output only JSON.\n\n" + WINDOWS_MD, 1200, None),
    ("summary", "Summarize the following document in 8 concise bullet points for an engineer deciding whether to deploy it.\n\n" + WINDOWS_MD, 700, None),
    ("tool-call", "What's the weather in Pittsburgh in fahrenheit?", 200, WEATHER_TOOL),
]

NEEDLE = "Note for operators: the maintenance passphrase for the staging cluster is AMBER-OTTER-7731."
PREFILL_SIZES = [(n, int(c)) for n, c in (p.split("=") for p in args.prefill_sizes.split(","))]

results = {"label": args.label, "model": args.model, "base": args.base, "runs": []}


def record(suite, name, r):
    r = dict(r, suite=suite, name=name)
    results["runs"].append(r)
    print(f"[{args.label}] {suite}/{name}: prompt={r['prompt_tokens']} gen={r['gen_tokens']} ttft={r['ttft_s']}s "
          f"prefill={r['prefill_tps']} tok/s decode={r['decode_tps']} tok/s total={r['total_s']}s", flush=True)
    json.dump(results, open(args.out, "w"), indent=2)


suites = args.suites.split(",")
stream([{"role": "user", "content": "Say hi."}], 8)  # warm-up (kernel first-use stalls)

if "content" in suites:
    for name, prompt, mt, tools in CONTENT:
        record("content", name, stream([{"role": "user", "content": prompt}], mt, tools=tools))

if "prefill" in suites:
    for name, chars in PREFILL_SIZES:
        doc = build_doc(chars)
        mid = len(doc) // 2
        doc = doc[:mid] + "\n\n" + NEEDLE + "\n\n" + doc[mid:]
        nonce = uuid.uuid4().hex  # unique prefix so no backend can reuse a cached prefix
        msg = (f"[run {nonce}]\nRead the following documentation, then answer the question after it.\n\n{doc}\n\n"
               "Question: what is the maintenance passphrase for the staging cluster? Reply with the passphrase, "
               "then one sentence naming the section it appeared near.")
        r = stream([{"role": "user", "content": msg}], 120)
        r["needle_found"] = "AMBER-OTTER-7731" in r["content"]
        record("prefill", name, r)

if "thinking" in suites:
    q = ("A train leaves city A at 9:00 travelling 80 km/h toward city B, 300 km away. A second train leaves B at "
         "9:30 travelling 100 km/h toward A. At what time do they meet and how far from A? Show the final answer "
         "on the last line as 'HH:MM, X km'.")
    r = stream([{"role": "user", "content": q}], 6000, thinking=True)
    record("thinking", "train-meet", r)

print("saved", args.out)
