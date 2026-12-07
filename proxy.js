// proxy.js - Ollama / llama.cpp debug proxy
// Usage: node proxy.js [options]
//   --help               print full options list and exit
//   --filter-thinking    suppress thinking chunks from log output entirely
//   --buffer-thinking    buffer and reassemble thinking into larger chunks (default)
//   --raw                show every raw chunk as-is (original behavior)
//   --dump-messages      print full messages array for each request
//   --dump-request       print full transformed request body (params + all messages)
//   --message-size N     max chars per message preview (default 300, 0 = no limit)
//   --default-ctx N      fallback context size for pressure calc (default: none)
//   --thinking           inject think:true into requests (default: injects think:false)
//   --thinking-budget N  max thinking tokens for llama.cpp (default: 8192)
//   --max-tokens-ceiling N hard completion ceiling for llama.cpp (default: 8192)
//   --model-config PATH  per-model generation policy JSON
//   --log-file [path]    append [done] lines to file (default: ./proxy-done.log)
//   --usage-probe-file [path] append compact OpenAI usage/timings probe JSONL
//   --backend ollama|llamacpp   force backend mode (default: auto-detect from port)
//   --proxy-host HOST     proxy listen host (default: all interfaces)
//   --power              enable GPU power monitoring and energy cost tracking
//   --power-provider P   path to power provider module (default: ./power-nvidia-smi.js)
//   --electric-rate N    electricity rate in $/kWh (default: 0.18947)
//   --gpu-idle N         GPU idle watts to subtract for incremental cost (default: 0)
//   --power-interval N   power sampling interval in ms (default: 1000)
//   --log-mode M         logging mode: file|influxdb|none (default: none; auto 'file' if --log-file)
//   --influxdb-url URL   InfluxDB server URL (or env INFLUXDB_URL)
//   --influxdb-org ORG   InfluxDB organization (or env INFLUXDB_ORG)
//   --influxdb-bucket B  InfluxDB bucket (or env INFLUXDB_BUCKET)
//   --influxdb-token T   InfluxDB auth token (or env INFLUXDB_TOKEN)
//
// Port config:
//   Ollama mode:    PROXY_PORT=11434, BACKEND_PORT=11435
//   llama.cpp mode: PROXY_PORT=8080,  BACKEND_PORT=8081
//   Override with --proxy-port N and --backend-port N

const http = require('http');
const fs   = require('fs');
const path = require('path');
const os   = require('os');

const args = process.argv.slice(2);

function argVal(flag) {
  const i = args.indexOf(flag);
  return i !== -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
}

function positiveIntegerArg(flag, defaultValue) {
  const raw = argVal(flag);
  if (raw == null) return defaultValue;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${flag} must be a positive integer`);
  }
  return value;
}

const EFFORT_BUDGETS = Object.freeze({
  minimal: 1024,
  low: 2048,
  medium: 4096,
  high: 8192,
});

function isPositiveInteger(value) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function normalizePolicy(raw, label) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${label} must be an object`);
  }
  const policy = {
    maxTokensDefault: raw.maxTokensDefault,
    maxTokensCeiling: raw.maxTokensCeiling,
    thinkingSupported: raw.thinkingSupported === true,
    thinkingDefault: raw.thinkingDefault === true,
    thinkingBudgetDefault: raw.thinkingBudgetDefault ?? 0,
    thinkingBudgetCeiling: raw.thinkingBudgetCeiling ?? 0,
  };
  if (!isPositiveInteger(policy.maxTokensDefault) || !isPositiveInteger(policy.maxTokensCeiling)) {
    throw new Error(`${label} maxTokensDefault and maxTokensCeiling must be positive integers`);
  }
  if (policy.maxTokensDefault > policy.maxTokensCeiling) {
    throw new Error(`${label} maxTokensDefault cannot exceed maxTokensCeiling`);
  }
  if (!policy.thinkingSupported) {
    if (policy.thinkingDefault || policy.thinkingBudgetDefault !== 0 || policy.thinkingBudgetCeiling !== 0) {
      throw new Error(`${label} unsupported thinking requires false/0 thinking settings`);
    }
  } else {
    if (!isPositiveInteger(policy.thinkingBudgetDefault) || !isPositiveInteger(policy.thinkingBudgetCeiling)) {
      throw new Error(`${label} thinking budgets must be positive integers`);
    }
    if (policy.thinkingBudgetDefault > policy.thinkingBudgetCeiling) {
      throw new Error(`${label} thinkingBudgetDefault cannot exceed thinkingBudgetCeiling`);
    }
  }
  return policy;
}

function globToRegex(glob) {
  const escaped = glob
    .split('*')
    .map(part => part.replace(/[.*+?^$\{}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}$`, 'i');
}

function compileModelPolicyConfig(raw, sourceLabel = 'model config') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${sourceLabel} must contain an object`);
  }
  if (raw.version !== 1) throw new Error(`${sourceLabel} version must be 1`);
  if (!Array.isArray(raw.models)) throw new Error(`${sourceLabel} models must be an array`);

  const seenMatches = new Set();
  const profiles = raw.models.map((entry, index) => {
    const label = `${sourceLabel} models[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`${label} must be an object`);
    }
    if (typeof entry.name !== 'string' || !entry.name.trim()) {
      throw new Error(`${label} name must be a non-empty string`);
    }
    if (!Array.isArray(entry.match) || entry.match.length === 0) {
      throw new Error(`${label} match must be a non-empty array`);
    }
    const match = entry.match.map((value, matchIndex) => {
      if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`${label} match[${matchIndex}] must be a non-empty string`);
      }
      const normalized = value.trim().toLowerCase();
      if (seenMatches.has(normalized)) throw new Error(`${sourceLabel} duplicate matcher: ${value}`);
      seenMatches.add(normalized);
      return { value: value.trim(), regex: globToRegex(value.trim()) };
    });
    return {
      name: entry.name.trim(),
      match,
      ...normalizePolicy(entry, label),
    };
  });

  return {
    version: 1,
    source: sourceLabel,
    fallback: normalizePolicy(raw.fallback, `${sourceLabel} fallback`),
    profiles,
  };
}

function loadModelPolicyConfig(configPath) {
  const resolved = path.resolve(configPath);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch (error) {
    throw new Error(`Could not load --model-config ${resolved}: ${error.message}`);
  }
  const compiled = compileModelPolicyConfig(raw, resolved);
  compiled.path = resolved;
  return compiled;
}

function resolveModelPolicy(requestModel, detectedModel, config) {
  if (!config) return null;
  for (const [source, value] of [['request', requestModel], ['detected', detectedModel]]) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const profile = config.profiles.find(candidate =>
      candidate.match.some(matcher => matcher.regex.test(value.trim())));
    if (profile) return { profile, name: profile.name, matched: true, source, model: value.trim() };
  }
  const model = typeof requestModel === 'string' && requestModel.trim()
    ? requestModel.trim()
    : (typeof detectedModel === 'string' && detectedModel.trim() ? detectedModel.trim() : '(missing)');
  return { profile: config.fallback, name: 'fallback', matched: false, source: 'fallback', model };
}

function parseThinkingControl(value) {
  if (typeof value === 'boolean') return { enabled: value, effort: null };
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (['false', 'off', 'none', 'disabled'].includes(normalized)) {
    return { enabled: false, effort: null };
  }
  if (['true', 'on', 'enabled'].includes(normalized)) {
    return { enabled: true, effort: null };
  }
  if (Object.hasOwn(EFFORT_BUDGETS, normalized)) {
    return { enabled: true, effort: normalized };
  }
  return null;
}

function positiveIntegerOrNull(value) {
  return isPositiveInteger(value) ? value : null;
}

const warnedUnknownModels = new Set();

function applyModelGenerationPolicy(payload, config, detectedModel) {
  const resolved = resolveModelPolicy(payload.model, detectedModel, config);
  const policy = resolved.profile;
  if (!resolved.matched && !warnedUnknownModels.has(resolved.model)) {
    warnedUnknownModels.add(resolved.model);
    console.warn(`[model-policy] unknown model "${resolved.model}"; using safe fallback`);
  }

  const requestedMaxTokens = payload.max_tokens
    ?? payload.max_completion_tokens
    ?? payload.options?.num_predict
    ?? payload.num_predict;
  const validMaxTokens = positiveIntegerOrNull(requestedMaxTokens);
  payload.max_tokens = Math.min(validMaxTokens ?? policy.maxTokensDefault, policy.maxTokensCeiling);

  const templateControl = parseThinkingControl(payload.chat_template_kwargs?.enable_thinking);
  const thinkControl = parseThinkingControl(payload.think);
  const effortControl = parseThinkingControl(payload.reasoning_effort);
  const control = templateControl ?? thinkControl ?? effortControl;
  const thinkingEnabled = policy.thinkingSupported
    ? (control?.enabled ?? policy.thinkingDefault)
    : false;

  // A caller that names no thinking control on a model whose policy thinks by default gets the
  // server's own default (a Strata profile's effort), not a forced enable_thinking=true.
  if (control || !thinkingEnabled) {
    if (!payload.chat_template_kwargs || typeof payload.chat_template_kwargs !== 'object' ||
        Array.isArray(payload.chat_template_kwargs)) {
      payload.chat_template_kwargs = {};
    }
    payload.chat_template_kwargs.enable_thinking = thinkingEnabled;
  }

  if (thinkingEnabled) {
    const requestedBudget = positiveIntegerOrNull(payload.thinking_budget_tokens);
    const effortBudget = effortControl?.effort ? EFFORT_BUDGETS[effortControl.effort] : null;
    payload.thinking_budget_tokens = Math.min(
      requestedBudget ?? effortBudget ?? policy.thinkingBudgetDefault,
      policy.thinkingBudgetCeiling,
    );
  } else {
    delete payload.thinking_budget_tokens;
  }

  delete payload.max_completion_tokens;
  delete payload.num_predict;
  delete payload.num_ctx;
  delete payload.options;
  delete payload.think;
  return resolved;
}

function printHelp() {
  console.log('Usage: node proxy.js [options]');
  console.log('');
  console.log('Options:');
  console.log('  --help, -h                  print this help and exit');
  console.log('  --backend ollama|llamacpp   force backend mode (default: auto from port)');
  console.log('  --proxy-host HOST           proxy listen host (default: all interfaces)');
  console.log('  --proxy-port N              proxy listen port (default: 11434)');
  console.log('  --backend-port N            backend port (default: 11435)');
  console.log('  --filter-thinking           hide thinking chunks entirely');
  console.log('  --buffer-thinking           reassemble thinking into blocks (default)');
  console.log('  --raw                       show every raw chunk');
  console.log('  --dump-messages             print full messages array');
  console.log('  --dump-request              print full transformed request body');
  console.log('  --message-size N            max chars per message preview (default 300)');
  console.log('  --default-ctx N             fallback context size for pressure calc');
  console.log('  --thinking                  inject think:true (Ollama) / thinking object (llama.cpp)');
  console.log('  --thinking-budget N         thinking budget tokens for llama.cpp (default: 8192)');
  console.log('  --max-tokens-ceiling N      hard max_tokens ceiling for llama.cpp (default: 8192)');
  console.log('  --model-config PATH         per-model generation policy JSON');
  console.log('  --cron-parse-patch          remove OpenClaw cron pattern rejected by llama.cpp');
  console.log('  --debug-labels              dump first user message for label tuning');
  console.log('  --log-file [path]           append [done] lines to file');
  console.log('  --usage-probe-file [path]   append compact OpenAI usage/timings probe JSONL');
  console.log('  --power                     enable GPU power monitoring');
  console.log('  --power-provider P          power provider module (default: ./power-nvidia-smi.js)');
  console.log('  --electric-rate N           electricity rate in $/kWh (default: 0.18947)');
  console.log('  --gpu-idle N                GPU idle watts to subtract (default: 0)');
  console.log('  --power-interval N          sampling interval in ms (default: 1000)');
  console.log('  --dump-request-file [path]  write raw request body to files (default: ./request-dumps)');
  console.log('  --dump-transformed-request-file [path]');
  console.log('                              write transformed request to files (default: ./request-dumps)');
  console.log('  --log-mode M                logging mode: file | influxdb | none (default: none)');
  console.log('  --influxdb-url URL          InfluxDB server URL (or env INFLUXDB_URL)');
  console.log('  --influxdb-org ORG          InfluxDB organization (or env INFLUXDB_ORG)');
  console.log('  --influxdb-bucket B         InfluxDB bucket (or env INFLUXDB_BUCKET)');
  console.log('  --influxdb-token T          InfluxDB auth token (or env INFLUXDB_TOKEN)');
}

if (args.includes('--help') || args.includes('-h')) {
  printHelp();
  process.exit(0);
}

const FILTER_THINKING = args.includes('--filter-thinking');
const RAW_MODE        = args.includes('--raw');
const DUMP_MESSAGES   = args.includes('--dump-messages');
const DUMP_REQUEST    = args.includes('--dump-request');
const MESSAGE_SIZE    = argVal('--message-size') != null ? parseInt(argVal('--message-size'), 10) : 300;
const DEFAULT_CTX     = argVal('--default-ctx')  != null ? parseInt(argVal('--default-ctx'),  10) : null;
const INJECT_THINKING = args.includes('--thinking');
const THINKING_BUDGET = positiveIntegerArg('--thinking-budget', 8192);
const MAX_TOKENS_CEILING = positiveIntegerArg('--max-tokens-ceiling', 8192);
const MODEL_CONFIG_PATH = argVal('--model-config');
const MODEL_POLICY_CONFIG = MODEL_CONFIG_PATH ? loadModelPolicyConfig(MODEL_CONFIG_PATH) : null;
const CRON_PARSE_PATCH = args.includes('--cron-parse-patch');
const DEBUG_LABELS    = args.includes('--debug-labels');
const LOG_FILE        = argVal('--log-file') ?? (args.includes('--log-file') ? './proxy-done.log' : null);
const USAGE_PROBE_FILE = argVal('--usage-probe-file') ?? (args.includes('--usage-probe-file') ? './proxy-usage-probe.jsonl' : null);
const DUMP_REQUEST_FILE     = argVal('--dump-request-file') ?? (args.includes('--dump-request-file') ? './request-dumps' : null);
const DUMP_TRANSFORMED_FILE = argVal('--dump-transformed-request-file') ?? (args.includes('--dump-transformed-request-file') ? './request-dumps' : null);
const BACKEND_ARG     = argVal('--backend'); // 'ollama' | 'llamacpp' | null

// Logging mode: file | influxdb | none
const LOG_MODE = argVal('--log-mode') || (LOG_FILE ? 'file' : 'none');

// InfluxDB config (env vars take precedence over CLI flags)
const INFLUXDB_URL    = (process.env.INFLUXDB_URL    || argVal('--influxdb-url')    || '').trim();
const INFLUXDB_ORG    = (process.env.INFLUXDB_ORG    || argVal('--influxdb-org')    || '').trim();
const INFLUXDB_BUCKET = (process.env.INFLUXDB_BUCKET || argVal('--influxdb-bucket') || '').trim();
const INFLUXDB_TOKEN  = (process.env.INFLUXDB_TOKEN  || argVal('--influxdb-token')  || '').trim();

if (LOG_MODE === 'influxdb') {
  const missing = [['url', INFLUXDB_URL], ['org', INFLUXDB_ORG], ['bucket', INFLUXDB_BUCKET], ['token', INFLUXDB_TOKEN]]
    .filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    console.error(`Error: --log-mode influxdb requires ${missing.map(k => `--influxdb-${k} or INFLUXDB_${k.toUpperCase()}`).join(', ')}`);
    process.exit(1);
  }
}

let influxClient = null;
let influxErrorCount = 0;
let influxLastErrorTime = 0;
const INFLUX_ERROR_LOG_INTERVAL = 60000; // only log InfluxDB errors once per 60s
if (LOG_MODE === 'influxdb') {
  const { createInfluxClient } = require('./influxdb-client.js');
  influxClient = createInfluxClient({ url: INFLUXDB_URL, org: INFLUXDB_ORG, bucket: INFLUXDB_BUCKET, token: INFLUXDB_TOKEN });
}

// Power monitoring
const POWER_ENABLED    = args.includes('--power');
const POWER_PROVIDER_PATH = argVal('--power-provider') || './power-nvidia-smi.js';
const ELECTRIC_RATE    = argVal('--electric-rate') != null ? parseFloat(argVal('--electric-rate')) : 0.18947;
const GPU_IDLE         = argVal('--gpu-idle')      != null ? parseFloat(argVal('--gpu-idle'))      : 0;
const POWER_INTERVAL   = argVal('--power-interval') != null ? parseInt(argVal('--power-interval'), 10) : 1000;

let powerProvider = null;
if (POWER_ENABLED) {
  try { powerProvider = require(path.resolve(POWER_PROVIDER_PATH)); }
  catch (e) { console.error(`⚠ Power provider not found: ${POWER_PROVIDER_PATH} (${e.message})`); }
}

// Port overrides
const PROXY_HOST       = argVal('--proxy-host') || null;
const PROXY_PORT_ARG   = argVal('--proxy-port')   ? parseInt(argVal('--proxy-port'),   10) : null;
const BACKEND_PORT_ARG = argVal('--backend-port') ? parseInt(argVal('--backend-port'), 10) : null;

// Detect backend: explicit arg > port heuristic (needed before port defaults)
// We do a preliminary check on BACKEND_ARG and PROXY_PORT_ARG to set defaults
const IS_LLAMACPP_ARG = BACKEND_ARG === 'llamacpp';
const IS_OLLAMA_ARG   = BACKEND_ARG === 'ollama';

// Default ports depend on backend:
//   llama.cpp: proxy=8080, backend=8081
//   ollama:    proxy=11434, backend=11435
const DEFAULT_PROXY_PORT   = PROXY_PORT_ARG   ?? (IS_LLAMACPP_ARG ? 8080  : 11434);
const DEFAULT_BACKEND_PORT = BACKEND_PORT_ARG ?? (IS_LLAMACPP_ARG ? 8081  : 11435);

const PROXY_PORT   = PROXY_PORT_ARG   ?? DEFAULT_PROXY_PORT;
const BACKEND_PORT = BACKEND_PORT_ARG ?? DEFAULT_BACKEND_PORT;

// Final backend determination: explicit arg > port heuristic
const IS_LLAMACPP = IS_LLAMACPP_ARG || (!BACKEND_ARG && PROXY_PORT === 8080);
const IS_OLLAMA   = !IS_LLAMACPP; // derived

let serverCtx = null; // auto-detected from llama.cpp /props endpoint
let serverBuildInfo = null; // auto-detected from llama.cpp /props endpoint (release number only)
let serverModel = null; // auto-detected from llama.cpp /props endpoint (basename, .gguf stripped)
let serverSlots = null; // auto-detected from llama.cpp /props or /slots endpoint

const BUFFER_THINKING = !FILTER_THINKING && !RAW_MODE;

// ── ANSI colors ───────────────────────────────────────────────────────────────
const C = {
  reset:   '\x1b[0m',
  cyan:    '\x1b[36m',
  yellow:  '\x1b[33m',
  green:   '\x1b[32m',
  gray:    '\x1b[90m',
  magenta: '\x1b[35m',
  red:     '\x1b[31m',
  blue:    '\x1b[34m',
};

function stripAnsi(s) { return s.replace(/\x1b\[[0-9;]*m/g, ''); }

function logDoneLine(line) {
  if (LOG_MODE !== 'file' || !LOG_FILE) return;
  fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${stripAnsi(line)}\n`);
}

function appendUsageProbe(record) {
  if (!USAGE_PROBE_FILE) return;
  try {
    fs.appendFileSync(USAGE_PROBE_FILE, JSON.stringify(record) + '\n');
  } catch (e) {
    console.error(`${C.red}Failed to write usage probe file: ${e.message}${C.reset}`);
  }
}

// --- request dump helpers ---
function tsFilePart() {
  return new Date().toISOString().replace(/:/g, '-');
}

function safePath(urlPath) {
  return (urlPath || '/').replace(/\//g, '_');
}

function resolveDumpPath(basePath, filename) {
  // If basePath has a file extension, treat as direct file path
  if (path.extname(basePath)) return basePath;
  // Otherwise treat as directory
  fs.mkdirSync(basePath, { recursive: true });
  return path.join(basePath, filename);
}

function writeDumpFile(basePath, prefix, req, bodyStr) {
  const filename = `${prefix}-${tsFilePart()}-${req.method}${safePath(req.url)}.json`;
  const filePath = resolveDumpPath(basePath, filename);
  fs.writeFileSync(filePath, bodyStr);
  console.log(`${C.green}[dump] ${prefix} body -> ${filePath}${C.reset}`);
}

function writeHeadersFile(basePath, prefix, req) {
  const filename = `${prefix}-${tsFilePart()}-${req.method}${safePath(req.url)}.headers.json`;
  const filePath = resolveDumpPath(basePath, filename);
  fs.writeFileSync(filePath, JSON.stringify(req.headers, null, 2));
  console.log(`${C.green}[dump] ${prefix} headers -> ${filePath}${C.reset}`);
}

function modeLabel() {
  const parts = [];
  const backendTag = IS_LLAMACPP ? `${C.cyan}llama.cpp${C.reset}` : `${C.yellow}ollama${C.reset}`;
  parts.push(backendTag);
  if (FILTER_THINKING)  parts.push(`${C.yellow}filter-thinking${C.reset}`);
  else if (RAW_MODE)    parts.push(`${C.gray}raw${C.reset}`);
  else                  parts.push(`${C.magenta}buffer-thinking${C.reset}`);
  if (DUMP_MESSAGES)    parts.push(`${C.cyan}dump-messages${C.reset}`);
  parts.push(INJECT_THINKING ? `${C.green}think:true${C.reset}` : `${C.red}think:false${C.reset}`);
  if (DEBUG_LABELS) parts.push(`${C.yellow}debug-labels${C.reset}`);
  if (LOG_MODE === 'file')     parts.push(`${C.green}log-file${C.reset}`);
  if (LOG_MODE === 'influxdb') parts.push(`${C.green}log-influxdb${C.reset}`);
  if (powerProvider) parts.push(`${C.blue}power${C.reset}`);
  return `[${parts.join(' + ')}]`;
}

// ── Session tracking ──────────────────────────────────────────────────────────
const sessions    = new Map();
const SESSION_GAP = 60000;

function getSession(label, requestStart) {
  let s = sessions.get(label);
  if (!s || (s.lastDoneTime && (requestStart || Date.now()) - s.lastDoneTime > SESSION_GAP)) {
    s = { sessionStart: requestStart || Date.now(), lastDoneTime: 0, sessionGen: 0, sessionPrompt: 0, requestCount: 0, sessionEnergyWh: 0, sessionCost: 0 };
    sessions.set(label, s);
  }
  return s;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.lastDoneTime > 5 * 60 * 1000) sessions.delete(k);
}, 5 * 60 * 1000).unref();

// ── Power tracker ────────────────────────────────────────────────────────────
function createPowerTracker(provider) {
  const samples = [];
  let interval = null;
  let startTime = null;
  let stopTime = null;
  let stopped = false;

  function takeSample() {
    provider.sample((watts) => { if (watts !== null) samples.push(watts); });
  }

  return {
    start() {
      startTime = Date.now();
      takeSample();
      interval = setInterval(takeSample, POWER_INTERVAL);
    },
    stop(cb) {
      if (stopped) { if (cb) cb(); return; }
      stopped = true;
      if (interval) { clearInterval(interval); interval = null; }
      stopTime = Date.now();
      provider.sample((watts) => {
        if (watts !== null) samples.push(watts);
        if (cb) cb();
      });
    },
    summary() {
      const durationSec = ((stopTime || Date.now()) - (startTime || Date.now())) / 1000;
      if (!samples.length) return null;
      const avgWatts  = samples.reduce((a, b) => a + b, 0) / samples.length;
      const peakWatts = Math.max(...samples);
      const energyWh  = avgWatts * durationSec / 3600;
      const incrWatts = Math.max(0, avgWatts - GPU_IDLE);
      const incrWh    = incrWatts * durationSec / 3600;
      return {
        avgWatts:  Math.round(avgWatts * 10) / 10,
        peakWatts: Math.round(peakWatts * 10) / 10,
        sampleCount: samples.length,
        durationSec: Math.round(durationSec * 100) / 100,
        energyWh:    Math.round(energyWh * 10000) / 10000,
        incrementalWh: Math.round(incrWh * 10000) / 10000,
        costTotal:       energyWh / 1000 * ELECTRIC_RATE,
        costIncremental: incrWh   / 1000 * ELECTRIC_RATE,
      };
    }
  };
}

// ── Thinking buffer flush ─────────────────────────────────────────────────────
function flushThinkingBuffer(buf) {
  if (!buf.length) return;
  console.log(`${C.magenta}<think>${C.reset} ${C.gray}${buf.join('')}${C.reset} ${C.magenta}</think>${C.reset}`);
}

// ── Request body transform ────────────────────────────────────────────────────
let cronParsePatchLogged = false;

function applyCronParsePatch(payload) {
  if (!CRON_PARSE_PATCH || !Array.isArray(payload.tools)) return 0;

  let patched = 0;
  for (const tool of payload.tools) {
    if (tool?.type !== 'function' || tool.function?.name !== 'cron') continue;

    const parameters = tool.function.parameters;
    const declarationKey = parameters?.properties?.job?.properties?.declarationKey;
    if (declarationKey?.pattern === '\\S') {
      delete declarationKey.pattern;
      patched += 1;
    }

    const triggerScripts = [
      parameters?.properties?.job?.properties?.trigger?.properties?.script,
      parameters?.properties?.patch?.properties?.trigger?.anyOf?.[0]?.properties?.script,
    ];
    for (const triggerScript of triggerScripts) {
      if (triggerScript?.maxLength !== 65536) continue;
      delete triggerScript.maxLength;
      patched += 1;
    }
  }
  return patched;
}

// Translates OpenClaw's Ollama-flavoured fields to what each backend expects.
function transformRequestBody(bodyStr, policyConfig = MODEL_POLICY_CONFIG, detectedModel = serverModel) {
  let p;
  try { p = JSON.parse(bodyStr); } catch { return bodyStr; }

  if (IS_OLLAMA) {
    // Preserve legacy Ollama behavior. Model profiles govern the deployed llama.cpp path.
    p.think = INJECT_THINKING;
    if (!p.options) p.options = {};
    if (p.options.num_predict == null) p.options.num_predict = 8192;

  } else {
    // llama.cpp / OpenAI-compat mode
    // 1. OpenClaw 2026.7.1 emits an unanchored cron pattern that llama.cpp rejects.
    const patchedCronConstraints = applyCronParsePatch(p);
    if (patchedCronConstraints > 0 && !cronParsePatchLogged) {
      console.log(
        `${C.yellow}[cron-parse-patch] removed ${patchedCronConstraints} incompatible cron schema constraints${C.reset}`,
      );
      cronParsePatchLogged = true;
    }

    // 2. Ollama options block -> top-level OpenAI fields.
    if (p.options) {
      if (p.options.temperature != null && p.temperature == null)
        p.temperature = p.options.temperature;
      if (p.options.top_p != null && p.top_p == null)
        p.top_p = p.options.top_p;
      if (p.options.top_k != null && p.top_k == null)
        p.top_k = p.options.top_k;
    }

    if (policyConfig) {
      // 3. Model-aware defaults, caller overrides, and hard ceilings.
      applyModelGenerationPolicy(p, policyConfig, detectedModel);
    } else {
      // Legacy global CLI behavior when no model profile file is configured.
      if (!p.chat_template_kwargs) p.chat_template_kwargs = {};
      p.chat_template_kwargs.enable_thinking = INJECT_THINKING;
      if (INJECT_THINKING)
        p.thinking_budget_tokens = clampPositiveInteger(p.thinking_budget_tokens, THINKING_BUDGET);
      delete p.think;

      const requestedMaxTokens = p.max_tokens
        ?? p.max_completion_tokens
        ?? p.options?.num_predict
        ?? p.num_predict;
      p.max_tokens = clampPositiveInteger(requestedMaxTokens, MAX_TOKENS_CEILING);
      delete p.max_completion_tokens;
      delete p.num_predict;
      delete p.num_ctx;
      delete p.options;
    }
  }

  return JSON.stringify(p);
}

function clampPositiveInteger(value, ceiling) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return ceiling;
  return Math.min(Math.floor(value), ceiling);
}

// Backends that report no timings at all (MLX's mlx_lm.server emits usage but
// no `timings` object) would otherwise log null throughput. `fallback` carries
// the timestamps the proxy takes itself so speed can still be derived.
//
// This is deliberately all-or-nothing: it engages only when the backend
// supplied no usable timing field whatsoever. llama.cpp and Ollama always send
// timings, so their numbers stay backend-reported and their deliberate nulls
// — an unreliable one-token sample, say — are preserved rather than papered
// over with a wall-clock guess.
function deriveWallClockTimings(fallback, generatedTokens) {
  const { requestStart, firstTokenAt, lastTokenAt, promptTokens } = fallback ?? {};
  if (!Number.isFinite(requestStart)) return null;

  const end = Number.isFinite(lastTokenAt) ? lastTokenAt : null;
  const promptMs = Number.isFinite(firstTokenAt) ? firstTokenAt - requestStart : null;
  const genMs = Number.isFinite(firstTokenAt) && end !== null ? end - firstTokenAt : null;

  const genIsReliable = Number.isFinite(generatedTokens) && generatedTokens >= 2
    && genMs !== null && genMs >= 1;
  const promptIsReliable = Number.isFinite(promptTokens) && promptTokens >= 1
    && promptMs !== null && promptMs >= 1;

  return {
    promptTokSec: promptIsReliable ? (promptTokens / (promptMs / 1000)).toFixed(1) : null,
    tokSec: genIsReliable ? (generatedTokens / (genMs / 1000)).toFixed(1) : null,
    promptMs: promptMs !== null && promptMs > 0 ? promptMs.toFixed(0) : null,
    durationSec: genMs !== null && genMs > 0 ? genMs / 1000 : null,
    // Wall-clock total spans the whole request, so unlike llama.cpp's
    // prompt_ms + predicted_ms it also carries queueing and transport.
    totalSec: end !== null ? (end - requestStart) / 1000 : null,
  };
}

function deriveLlamaTimingMetrics(timings, generatedTokens, fallback) {
  const t = timings ?? {};
  const predictedMs = Number(t.predicted_ms);
  const predictedPerSecond = Number(t.predicted_per_second);
  const hasDuration = Number.isFinite(predictedMs) && predictedMs > 0;
  const speedSampleIsReliable = Number.isFinite(generatedTokens) && generatedTokens >= 2
    && hasDuration && predictedMs >= 1
    && Number.isFinite(predictedPerSecond) && predictedPerSecond > 0;

  const backendReportedTiming = [t.prompt_ms, t.prompt_per_second, t.predicted_ms, t.predicted_per_second]
    .some(v => Number.isFinite(Number(v)) && Number(v) > 0);
  if (!backendReportedTiming) {
    const wallClock = deriveWallClockTimings(fallback, generatedTokens);
    if (wallClock) return wallClock;
  }

  return {
    promptTokSec: Number.isFinite(Number(t.prompt_per_second)) && Number(t.prompt_per_second) > 0
      ? Number(t.prompt_per_second).toFixed(1) : null,
    tokSec: speedSampleIsReliable ? predictedPerSecond.toFixed(1) : null,
    promptMs: Number.isFinite(Number(t.prompt_ms)) && Number(t.prompt_ms) > 0
      ? Number(t.prompt_ms).toFixed(0) : null,
    // Keep measurement precision for Influx; formatting belongs in the log output.
    durationSec: hasDuration ? predictedMs / 1000 : null,
    totalSec: Number.isFinite(Number(t.prompt_ms)) && Number(t.prompt_ms) > 0 && hasDuration
      ? (Number(t.prompt_ms) + predictedMs) / 1000 : null,
  };
}

// ── [done] line logger (shared between Ollama and llama.cpp paths) ────────────
function logDone({ jobLabel, modelName, requestStart, prompt, gen, doneReason, durationSec, tokSec, promptTokSec, promptMs, totalMs, numCtx, maxTokens, power, promptPast, promptTotal }) {
  const elapsed = ((Date.now() - requestStart) / 1000).toFixed(2);
  const session = getSession(jobLabel, requestStart);
  session.lastDoneTime = Date.now();
  session.requestCount += 1;
  if (prompt) session.sessionPrompt += prompt;
  if (gen)    session.sessionGen    += gen;
  if (promptPast) session.sessionPromptPast = (session.sessionPromptPast || 0) + promptPast;
  if (power)  { session.sessionEnergyWh += power.energyWh; session.sessionCost += power.costTotal; }
  const sessionElapsed = ((Date.now() - session.sessionStart) / 1000).toFixed(2);

  let pressurePart = '';
  const effectivePromptTotal = promptTotal ?? ((promptPast || 0) + (prompt || 0));
  if (numCtx && effectivePromptTotal) {
    const pct = (effectivePromptTotal / numCtx) * 100;
    const [label, color] =
      pct > 100 ? ['OVER LIMIT', C.red] :
      pct > 90  ? ['HIGH',       C.yellow] :
      pct > 75  ? ['MODERATE',   C.yellow] :
                  ['OK',         C.green];
    pressurePart = ` (${pct.toFixed(1)}% of ${numCtx} ctx) ${color}${label}${C.reset}`;
  }

  const ratio    = prompt && gen ? ((gen / prompt) * 100).toFixed(1) : null;
  const doneColor = doneReason === 'stop' ? C.green : C.yellow;

  // Build timing string — richer for llama.cpp (has promptTokSec), compact for ollama
  let timingStr = '';
  const durationDisplay = durationSec != null ? Number(durationSec).toFixed(2) : null;
  const totalDisplay = totalMs != null ? Number(totalMs).toFixed(2) : null;
  if (promptTokSec && tokSec) {
    timingStr = ` pp=${promptTokSec}tok/s(${promptMs}ms) tg=${tokSec}tok/s(${durationDisplay}s)${totalDisplay ? ` total=${totalDisplay}s` : ''}`;
  } else if (tokSec) {
    timingStr = ` tok/s=${tokSec}${durationDisplay ? ` duration=${durationDisplay}s` : ''}`;
  }

  // Build cache string — only for llama.cpp (promptPast comes from timings)
  let cacheStr = '';
  let cacheStrPlain = '';
  if (promptPast != null && prompt != null && effectivePromptTotal != null) {
    const totalPrompt = effectivePromptTotal;
    const hitPct = totalPrompt > 0 ? ((promptPast / totalPrompt) * 100).toFixed(1) : '0.0';
    cacheStr = ` ${C.magenta}cache=${promptPast}reused+${prompt}computed(${hitPct}%)${C.reset}`;
    cacheStrPlain = ` cache=${promptPast}reused+${prompt}computed(${hitPct}%)`;
  }

  // Build power/energy string
  let powerStr = '';
  let powerStrPlain = '';
  if (power) {
    const incrPart = GPU_IDLE ? `(+${(power.avgWatts - GPU_IDLE).toFixed(1)}W) ` : '';
    const incrWhPart = GPU_IDLE ? `(+${power.incrementalWh}Wh)` : '';
    const costStr = `$${power.costTotal.toFixed(6)}`;
    const incrCostPart = GPU_IDLE ? `(+$${power.costIncremental.toFixed(6)})` : '';
    powerStr = ` ${C.blue}gpu=${power.avgWatts}W${incrPart}peak=${power.peakWatts}W ${power.energyWh}Wh${incrWhPart} ${costStr}${incrCostPart} (${power.sampleCount}samples)${C.reset}`;
    powerStrPlain = ` gpu=${power.avgWatts}W${incrPart}peak=${power.peakWatts}W ${power.energyWh}Wh${incrWhPart} ${costStr}${incrCostPart} (${power.sampleCount}samples)`;
  }

  const sessionEnergyPart = session.sessionEnergyWh > 0
    ? ` energy=${session.sessionEnergyWh.toFixed(4)}Wh cost=$${session.sessionCost.toFixed(6)}`
    : '';
  const sessionPart = ` ${C.yellow}session: prompt=${session.sessionPrompt} gen=${session.sessionGen} elapsed=${sessionElapsed}s${sessionEnergyPart}${C.reset}`;

  const line =
    `${C.gray}[done]${jobLabel}${modelName ? ` ${C.cyan}${modelName}${C.reset}` : ''} ` +
    `${doneColor}reason=${doneReason}${C.reset} ` +
    `${C.gray}prompt=${prompt ?? '?'}${C.reset}${pressurePart} ` +
    `${C.gray}gen=${gen ?? '?'}${ratio ? ` ratio=${ratio}%` : ''}` +
    `${timingStr}${cacheStr} elapsed=${elapsed}s${C.reset}` +
    powerStr +
    sessionPart;

  console.log(line);
  logDoneLine(
    `[done]${jobLabel}${modelName ? ` ${modelName}` : ''} reason=${doneReason} ` +
    `prompt=${prompt ?? '?'}${numCtx && effectivePromptTotal ? ` (${((effectivePromptTotal/numCtx)*100).toFixed(1)}% of ${numCtx} ctx)` : ''} ` +
    `gen=${gen ?? '?'}${ratio ? ` ratio=${ratio}%` : ''}` +
    `${stripAnsi(timingStr)}${cacheStrPlain} elapsed=${elapsed}s` +
    `${powerStrPlain} ` +
    `session: prompt=${session.sessionPrompt} gen=${session.sessionGen} elapsed=${sessionElapsed}s${sessionEnergyPart}`
  );

  // InfluxDB logging
  if (influxClient) {
    const labelMatch = jobLabel.trim().match(/^(\w+)=(.+)$/);
    const jobType = labelMatch ? labelMatch[1] : 'unknown';
    const jobName = labelMatch ? labelMatch[2] : jobLabel.trim() || 'unknown';

    const tags = {
      backend: IS_LLAMACPP ? 'llamacpp' : 'ollama',
      model: modelName || 'unknown',
      job_type: jobType,
      job_name: jobName,
      done_reason: doneReason || 'unknown',
      host: os.hostname(),
      build: serverBuildInfo || 'unknown',
    };

    const fields = {};
    const addInt   = (k, v) => { if (v != null && !isNaN(v)) fields[k] = { value: Math.round(v), type: 'i' }; };
    const addFloat = (k, v) => { if (v != null && !isNaN(v)) fields[k] = { value: parseFloat(v), type: 'f' }; };

    addInt('prompt_tokens', prompt);
    addInt('gen_tokens', gen);
    addFloat('gen_prompt_ratio', prompt && gen ? (gen / prompt) * 100 : null);
    addFloat('elapsed_sec', parseFloat(elapsed));
    addFloat('duration_sec', durationSec ? parseFloat(durationSec) : null);
    addFloat('tok_per_sec', tokSec ? parseFloat(tokSec) : null);
    addFloat('prompt_tok_per_sec', promptTokSec ? parseFloat(promptTokSec) : null);
    addFloat('prompt_ms', promptMs ? parseFloat(promptMs) : null);
    addFloat('total_sec', totalMs ? parseFloat(totalMs) : null);
    addInt('num_ctx', numCtx);
    addFloat('context_pressure_pct', numCtx && effectivePromptTotal ? (effectivePromptTotal / numCtx) * 100 : null);
    addInt('max_tokens', maxTokens);
    addFloat('gen_pressure_pct', maxTokens && gen != null ? (gen / maxTokens) * 100 : null);
    addInt('prompt_tokens_past', promptPast);
    addInt('prompt_tokens_total', effectivePromptTotal);
    addFloat('cache_hit_pct', promptPast != null && effectivePromptTotal != null && effectivePromptTotal > 0
      ? (promptPast / effectivePromptTotal) * 100 : null);

    if (power) {
      addFloat('gpu_avg_watts', power.avgWatts);
      addFloat('gpu_peak_watts', power.peakWatts);
      addFloat('gpu_energy_wh', power.energyWh);
      addFloat('gpu_incremental_wh', power.incrementalWh);
      addFloat('gpu_cost_total', power.costTotal);
      addFloat('gpu_cost_incremental', power.costIncremental);
      addInt('gpu_sample_count', power.sampleCount);
    }

    addInt('session_prompt_tokens', session.sessionPrompt);
    addInt('session_gen_tokens', session.sessionGen);
    addInt('session_request_count', session.requestCount);
    addFloat('session_elapsed_sec', parseFloat(sessionElapsed));
    if (session.sessionPromptPast) addInt('session_prompt_tokens_past', session.sessionPromptPast);
    if (session.sessionEnergyWh) addFloat('session_energy_wh', session.sessionEnergyWh);
    if (session.sessionCost)     addFloat('session_cost', session.sessionCost);

    influxClient.writePoints([{ measurement: 'llm_request', tags, fields }])
      .catch(err => {
        influxErrorCount++;
        const now = Date.now();
        if (now - influxLastErrorTime >= INFLUX_ERROR_LOG_INTERVAL) {
          const suppressed = influxErrorCount > 1 ? ` (${influxErrorCount} errors suppressed)` : '';
          console.error(`InfluxDB write error: ${err.message}${suppressed}`);
          influxErrorCount = 0;
          influxLastErrorTime = now;
        }
      });
  }
}

function isChatUrl(url) {
  return /\/(chat\/completions|completions|api\/chat|api\/generate)\b/.test(url);
}

// ── SSE / llama.cpp response handler ─────────────────────────────────────────
function handleLlamaCppStream(proxyRes, res, { requestStart, jobLabel, numCtx, maxTokens, powerTracker, requestHadUsageInclude, reqUrl }) {
  let rawBuf      = '';
  let thinkingBuf = [];
  let contentBuf  = [];
  let flushTimer  = null;
  let doneLogged  = false;
  let responseFinished = false;
  let doneSeen = false;
  let finalReason = 'stop';
  // Only consulted when the backend reports no timings of its own (MLX).
  let firstTokenAt = null;
  let lastTokenAt  = null;
  let finalModelName = '';
  let finalTimings = null;
  let finalUsage = null;
  let sawUsageAfterFinish = false;
  let sawTimingsAfterFinish = false;
  // Tool call accumulator: map of index -> {name, arguments}
  const toolCallBufs = new Map();

  function pickNumericFields(source) {
    const out = {};
    if (!source || typeof source !== 'object') return out;
    for (const [key, value] of Object.entries(source)) {
      if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    }
    return out;
  }

  function buildUsageProbeRecord() {
    const promptDetails = finalUsage?.prompt_tokens_details;
    return {
      ts: new Date().toISOString(),
      job: jobLabel.trim() || null,
      model: finalModelName || null,
      request: { stream_options_include_usage: requestHadUsageInclude === true },
      response: { finish_reason: finalReason, done_seen: doneSeen },
      usage: {
        seen: Boolean(finalUsage),
        after_finish_reason: sawUsageAfterFinish,
        keys: finalUsage ? Object.keys(finalUsage) : [],
        values: pickNumericFields(finalUsage),
        prompt_tokens_details: promptDetails && typeof promptDetails === 'object' ? pickNumericFields(promptDetails) : {},
      },
      timings: {
        seen: Boolean(finalTimings),
        after_finish_reason: sawTimingsAfterFinish,
        keys: finalTimings ? Object.keys(finalTimings) : [],
        values: pickNumericFields(finalTimings),
      },
    };
  }

  function captureMetrics(json) {
    if (json.model) finalModelName = json.model;
    if (json.timings) {
      if (responseFinished) sawTimingsAfterFinish = true;
      finalTimings = json.timings;
    }
    if (json.usage) {
      if (responseFinished) sawUsageAfterFinish = true;
      finalUsage = json.usage;
    }
  }

  function logDoneOnce() {
    if (doneLogged) return;
    doneLogged = true;

    const t = finalTimings ?? {};
    const u = finalUsage ?? {};
    const promptDetails = u.prompt_tokens_details ?? {};
    const promptTotal   = u.prompt_tokens     ?? (t.cache_n != null && t.prompt_n != null ? t.cache_n + t.prompt_n : null);
    const promptPast    = promptDetails.cached_tokens ?? t.cache_n ?? null;
    const prompt        = u.prompt_tokens != null && promptPast != null
      ? Math.max(0, u.prompt_tokens - promptPast)
      : t.prompt_n ?? u.prompt_tokens ?? null;
    const gen           = u.completion_tokens ?? t.predicted_n ?? null;
    const { promptTokSec, tokSec, promptMs, durationSec, totalSec: totalMs } = deriveLlamaTimingMetrics(
      t, gen, { requestStart, firstTokenAt, lastTokenAt, promptTokens: prompt });

    const finishLlama = (power) => logDone({ jobLabel, modelName: finalModelName, requestStart, prompt, gen, doneReason: finalReason,
              durationSec, tokSec, promptTokSec, promptMs, totalMs, numCtx, maxTokens, power, promptPast, promptTotal });
    if (powerTracker) powerTracker.stop(() => finishLlama(powerTracker.summary()));
    else finishLlama(null);
  }

  // Accumulate content and flush on natural boundaries
  function scheduleContentFlush(token) {
    contentBuf.push(token);
    const text = contentBuf.join('');
    const shouldFlush =
      text.endsWith('.') || text.endsWith('!') || text.endsWith('?') ||
      text.endsWith(':')  || text.endsWith('\n') || contentBuf.length > 20;
    if (shouldFlush) {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      console.log(`${C.green}<content>${C.reset} ${text}`);
      contentBuf = [];
    } else {
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = setTimeout(() => {
        if (contentBuf.length) {
          console.log(`${C.green}<content>${C.reset} ${contentBuf.join('')}`);
          contentBuf = [];
        }
        flushTimer = null;
      }, 300);
    }
  }

  proxyRes.on('data', chunk => {
    res.write(chunk); // always forward unmodified

    if (RAW_MODE) {
      console.log(chunk.toString());
      return;
    }

    rawBuf += chunk.toString();
    const lines = rawBuf.split('\n');
    rawBuf = lines.pop();

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      // SSE format: strip "data: " prefix
      const dataStr = trimmed.startsWith('data: ') ? trimmed.slice(6) : trimmed;
      if (dataStr === '[DONE]') {
        doneSeen = true;
        logDoneOnce();
        continue;
      }

      let json;
      try { json = JSON.parse(dataStr); }
      catch { console.log(`${C.gray}(unparseable) ${trimmed}${C.reset}`); continue; }

      // Extract content from OpenAI-compat delta
      captureMetrics(json);
      const delta        = json.choices?.[0]?.delta ?? json.choices?.[0]?.message ?? {};
      const contentToken = delta.content ?? '';
      const finishReason = json.choices?.[0]?.finish_reason;

      // llama.cpp puts thinking tokens in delta.reasoning_content (some builds)
      // or inside <think>...</think> in content itself — handle both
      const thinkToken = delta.reasoning_content ?? '';

      // Thinking counts: it is generated output, and excluding it would inflate
      // the derived rate for reasoning models.
      if (contentToken || thinkToken) {
        lastTokenAt = Date.now();
        if (firstTokenAt === null) firstTokenAt = lastTokenAt;
      }

      if (thinkToken) {
        if (!FILTER_THINKING) {
          if (contentBuf.length) {
            if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
            console.log(`${C.green}<content>${C.reset} ${contentBuf.join('')}`);
            contentBuf = [];
          }
          thinkingBuf.push(thinkToken);
        }
      }

      if (contentToken) {
        if (thinkingBuf.length) { flushThinkingBuffer(thinkingBuf); thinkingBuf = []; }
        scheduleContentFlush(contentToken);
      }

      // Tool calls — accumulate streamed fragments by index, flush on finish
      const toolCallChunks = delta.tool_calls;
      if (toolCallChunks?.length) {
        for (const tc of toolCallChunks) {
          const idx = tc.index ?? 0;
          if (!toolCallBufs.has(idx)) toolCallBufs.set(idx, { name: '', arguments: '' });
          const buf = toolCallBufs.get(idx);
          if (tc.function?.name)      buf.name      += tc.function.name;
          if (tc.function?.arguments) buf.arguments += tc.function.arguments;
        }
      }

      // Done — llama.cpp sends finish_reason on last chunk, then [DONE]
      if (finishReason && !responseFinished) {
        responseFinished = true;
        finalReason = finishReason;
        if (thinkingBuf.length) { flushThinkingBuffer(thinkingBuf); thinkingBuf = []; }
        if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
        if (contentBuf.length) {
          console.log(`${C.green}<content>${C.reset} ${contentBuf.join('')}`);
          contentBuf = [];
        }
        // Flush all accumulated tool calls
        if (toolCallBufs.size) {
          for (const [, tc] of [...toolCallBufs.entries()].sort(([a], [b]) => a - b)) {
            console.log(`${C.cyan}<tool_call>${C.reset} ${C.yellow}${tc.name || '(unknown)'}${C.reset}`);
            if (tc.arguments) {
              try { console.log(`${C.gray}${JSON.stringify(JSON.parse(tc.arguments), null, 2)}${C.reset}`); }
              catch { console.log(`${C.gray}${tc.arguments}${C.reset}`); }
            }
          }
          toolCallBufs.clear();
        }
      }
    }
  });

  proxyRes.on('end', () => {
    if (rawBuf.trim() && !RAW_MODE) {
      // process any leftover line
      const dataStr = rawBuf.trim().startsWith('data: ') ? rawBuf.trim().slice(6) : rawBuf.trim();
      if (dataStr && dataStr !== '[DONE]') {
        try {
          const json = JSON.parse(dataStr);
          captureMetrics(json);
          const delta = json.choices?.[0]?.delta ?? json.choices?.[0]?.message ?? {};
          if (delta.reasoning_content && !FILTER_THINKING) thinkingBuf.push(delta.reasoning_content);
          if (delta.content) contentBuf.push(delta.content);
          const finishReason = json.choices?.[0]?.finish_reason;
          if (finishReason) finalReason = finishReason;
        } catch {}
      }
    }
    if (!RAW_MODE) {
      if (thinkingBuf.length) flushThinkingBuffer(thinkingBuf);
      if (flushTimer) clearTimeout(flushTimer);
      if (contentBuf.length) console.log(`${C.green}<content>${C.reset} ${contentBuf.join('')}`);
      if (isChatUrl(reqUrl)) logDoneOnce();
    }
    if (powerTracker) powerTracker.stop(); // safety: ensure interval is cleared
    appendUsageProbe(buildUsageProbeRecord());
    console.log(`${C.cyan}<== [stream end]${C.reset}`);
    res.end();
  });
}

// ── NDJSON / Ollama response handler (original logic) ─────────────────────────
function handleOllamaStream(proxyRes, res, { requestStart, jobLabel, numCtx, maxTokens, powerTracker, reqUrl }) {
  let rawBuf      = '';
  let thinkingBuf = [];
  let contentBuf  = [];
  let flushTimer  = null;
  let doneLogged  = false;

  function scheduleContentFlush(token) {
    contentBuf.push(token);
    const text = contentBuf.join('');
    const shouldFlush =
      text.endsWith('.') || text.endsWith('!') || text.endsWith('?') ||
      text.endsWith(':')  || text.endsWith('\n') || contentBuf.length > 20;
    if (shouldFlush) {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      console.log(`${C.green}<content>${C.reset} ${text}`);
      contentBuf = [];
    } else {
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = setTimeout(() => {
        if (contentBuf.length) {
          console.log(`${C.green}<content>${C.reset} ${contentBuf.join('')}`);
          contentBuf = [];
        }
        flushTimer = null;
      }, 300);
    }
  }

  proxyRes.on('data', chunk => {
    res.write(chunk);

    if (RAW_MODE) {
      const str = chunk.toString();
      try { console.log(JSON.stringify(JSON.parse(str), null, 2)); }
      catch { console.log(str); }
      return;
    }

    rawBuf += chunk.toString();
    const lines = rawBuf.split('\n');
    rawBuf = lines.pop();

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let json;
      try { json = JSON.parse(trimmed); }
      catch { console.log(`${C.gray}(unparseable) ${trimmed}${C.reset}`); continue; }

      const thinkToken   = json.message?.thinking ?? '';
      const contentToken = json.message?.content  ?? '';
      const done         = json.done;

      if (thinkToken) {
        if (!FILTER_THINKING) {
          if (contentBuf.length) {
            if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
            console.log(`${C.green}<content>${C.reset} ${contentBuf.join('')}`);
            contentBuf = [];
          }
          thinkingBuf.push(thinkToken);
        }
      }

      if (contentToken) {
        if (thinkingBuf.length) { flushThinkingBuffer(thinkingBuf); thinkingBuf = []; }
        scheduleContentFlush(contentToken);
      }

      const toolCalls = json.message?.tool_calls;
      if (toolCalls?.length) {
        if (thinkingBuf.length) { flushThinkingBuffer(thinkingBuf); thinkingBuf = []; }
        if (contentBuf.length) {
          if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
          console.log(`${C.green}<content>${C.reset} ${contentBuf.join('')}`);
          contentBuf = [];
        }
        for (const tc of toolCalls) {
          const name = tc.function?.name ?? '(unknown)';
          const tcArgs = JSON.stringify(tc.function?.arguments ?? {}, null, 2);
          console.log(`${C.cyan}<tool_call>${C.reset} ${C.yellow}${name}${C.reset}`);
          console.log(`${C.gray}${tcArgs}${C.reset}`);
        }
      }

      if (done && !doneLogged && isChatUrl(reqUrl)) {
        doneLogged = true;
        if (thinkingBuf.length) { flushThinkingBuffer(thinkingBuf); thinkingBuf = []; }
        if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
        if (contentBuf.length) {
          console.log(`${C.green}<content>${C.reset} ${contentBuf.join('')}`);
          contentBuf = [];
        }

        const prompt      = json.prompt_eval_count ?? null;
        const gen         = json.eval_count ?? null;
        const tokSec      = json.eval_duration ? (gen / (json.eval_duration / 1e9)).toFixed(1) : null;
        const durationSec = json.total_duration ? (json.total_duration / 1e9).toFixed(2) : null;
        const doneReason  = json.done_reason ?? 'stop';
        const modelName   = json.model ?? '';

        const finishOllama = (power) => logDone({ jobLabel, modelName, requestStart, prompt, gen, doneReason, durationSec, tokSec, numCtx, maxTokens, power });
        if (powerTracker) powerTracker.stop(() => finishOllama(powerTracker.summary()));
        else finishOllama(null);
      }
    }
  });

  proxyRes.on('end', () => {
    if (rawBuf.trim() && !RAW_MODE) {
      try {
        const json = JSON.parse(rawBuf.trim());
        if (json.message?.thinking && !FILTER_THINKING) thinkingBuf.push(json.message.thinking);
        if (json.message?.content) contentBuf.push(json.message.content);
      } catch {}
    }
    if (!RAW_MODE) {
      if (thinkingBuf.length) flushThinkingBuffer(thinkingBuf);
      if (flushTimer) clearTimeout(flushTimer);
      if (contentBuf.length) console.log(`${C.green}<content>${C.reset} ${contentBuf.join('')}`);
    }
    if (powerTracker) powerTracker.stop(); // safety: ensure interval is cleared
    console.log(`${C.cyan}<== [stream end]${C.reset}`);
    res.end();
  });
}

// ── Main proxy server ─────────────────────────────────────────────────────────
const proxy = http.createServer((req, res) => {
  let body = '';
  req.on('data', chunk => body += chunk);
  req.on('end', () => {
    // After llama-swap swaps models, /props still describes the old backend until
    // the next 60s poll; re-read it before the first request for a new model.
    if (IS_LLAMACPP && requestSwitchesModel(body)) {
      fetchServerCtx(handleRequest);
    } else {
      handleRequest();
    }
  });

  const handleRequest = () => {
    const rawBody = body;

    // Dump raw request body + headers to file before any transformation
    if (DUMP_REQUEST_FILE) {
      writeDumpFile(DUMP_REQUEST_FILE, 'raw-request', req, rawBody);
      writeHeadersFile(DUMP_REQUEST_FILE, 'raw-request', req);
    }

    body = transformRequestBody(body);

    // Dump transformed request body to file
    if (DUMP_TRANSFORMED_FILE) {
      writeDumpFile(DUMP_TRANSFORMED_FILE, 'transformed-request', req, body);
    }

    let numCtx       = DEFAULT_CTX;
    let maxTokens    = null;
    let jobLabel     = '';
    let requestHadUsageInclude = false;
    const requestStart = Date.now();

    console.log(`\n${C.cyan}==> ${req.method} ${req.url}${C.reset}`);
    try {
      const parsed = JSON.parse(body);

      // numCtx: for llama.cpp use max_tokens as proxy; for ollama use options.num_ctx
      numCtx = IS_LLAMACPP
        ? (serverCtx || DEFAULT_CTX || 4096)
        : (parsed.options?.num_ctx || DEFAULT_CTX || 4096);

      // maxTokens: the client-requested output-token ceiling, post-transform
      // (transformRequestBody always fills this in, so it's never left unset).
      maxTokens = IS_LLAMACPP
        ? (parsed.max_tokens ?? parsed.max_completion_tokens ?? null)
        : (parsed.options?.num_predict ?? null);

      const summary = {
        model:       parsed.model,
        stream:      parsed.stream,
        think:       parsed.think ?? '(not set)',
        temperature: IS_LLAMACPP
          ? (parsed.temperature ?? '(not set)')
          : (parsed.options?.temperature ?? '(not set)'),
        max_tokens:  IS_LLAMACPP
          ? (parsed.max_tokens ?? parsed.max_completion_tokens ?? '(not set)')
          : (parsed.options?.num_predict ?? '(not set)'),
        messages: parsed.messages
          ? `[${parsed.messages.length} messages, last role: ${parsed.messages.at(-1)?.role}]`
          : undefined,
        stream_options: parsed.stream_options
          ? JSON.stringify(parsed.stream_options)
          : undefined,
        tools: parsed.tools?.length
          ? `[${parsed.tools.length} tools]`
          : undefined,
        generation_policy: MODEL_POLICY_CONFIG
          ? resolveModelPolicy(parsed.model, serverModel, MODEL_POLICY_CONFIG).name
          : 'legacy-cli',
      };
      console.log(JSON.stringify(summary, null, 2));
      requestHadUsageInclude = parsed.stream_options?.include_usage === true;

      // --dump-request: print full transformed request body with complete message content
      if (DUMP_REQUEST) {
        const dumpBody = JSON.parse(body);
        // Pretty print with message content limited by MESSAGE_SIZE
        if (dumpBody.messages && MESSAGE_SIZE > 0) {
          dumpBody.messages = dumpBody.messages.map(m => ({
            ...m,
            content: typeof m.content === 'string' && m.content.length > MESSAGE_SIZE
              ? m.content.slice(0, MESSAGE_SIZE) + `... [+${m.content.length - MESSAGE_SIZE} chars]`
              : m.content,
          }));
        }
        console.log(`${C.yellow}--- full request ---${C.reset}`);
        console.log(JSON.stringify(dumpBody, null, 2));
        console.log(`${C.yellow}--- end request ---${C.reset}`);
      }

      try {
        if (parsed.messages) {
          const firstUser = parsed.messages.find(m => m.role === 'user');
        if (firstUser) {
          // content may be string, array, or null
          const content = typeof firstUser.content === 'string'
            ? firstUser.content
            : Array.isArray(firstUser.content)
              ? firstUser.content.map(p => p.text ?? '').join(' ')
              : '';
          if (DEBUG_LABELS) console.log(`${C.yellow}[debug-labels]${C.reset}\n${content.slice(0, 500)}`);
          const cronMatch    = content.match(/\[cron:[^\s]+ ([^\]]+)\]/);
          const agentMatch   = content.match(/\[agent:[^\s]+ ([^\]]+)\]/);
          const sessionMatch = content.match(/\[session:[^\s]+ ([^\]]+)\]/);
          if (cronMatch)         jobLabel = ` job=${cronMatch[1]}`;
          else if (agentMatch)   jobLabel = ` agent=${agentMatch[1]}`;
          else if (sessionMatch) jobLabel = ` session=${sessionMatch[1]}`;
          else                   jobLabel = ' session=chat';
        }
      }

      if (DUMP_MESSAGES && parsed.messages) {
        console.log(`${C.cyan}--- messages ---${C.reset}`);
        for (const [i, msg] of parsed.messages.entries()) {
          // content can be: string | array of {type,text} | null (tool calls)
          let raw;
          if (msg.content == null) {
            raw = '(null)';
          } else if (typeof msg.content === 'string') {
            raw = msg.content;
          } else if (Array.isArray(msg.content)) {
            // OpenAI multipart: extract text parts
            raw = msg.content
              .map(p => p.type === 'text' ? p.text : `[${p.type}]`)
              .join(' ');
          } else {
            raw = JSON.stringify(msg.content);
          }
          const preview = MESSAGE_SIZE === 0 ? raw : raw.slice(0, MESSAGE_SIZE) + (raw.length > MESSAGE_SIZE ? '...' : '');
          console.log(`${C.yellow}[${i}] ${msg.role}${C.reset}: ${preview}`);
          if (msg.tool_calls?.length) {
            for (const tc of msg.tool_calls) {
              console.log(`  ${C.cyan}tool_call: ${C.yellow}${tc.function?.name ?? '(unknown)'}${C.reset}`);
              const args = tc.function?.arguments;
              if (args) {
                try { console.log(`  ${C.gray}${JSON.stringify(JSON.parse(args), null, 2)}${C.reset}`); }
                catch { console.log(`  ${C.gray}${args}${C.reset}`); }
              }
            }
          }
          // tool result messages
          if (msg.role === 'tool') {
            console.log(`  ${C.gray}tool_call_id: ${msg.tool_call_id ?? '?'}${C.reset}`);
          }
        }
        console.log(`${C.cyan}--- end messages ---${C.reset}`);
        }
      } catch (innerErr) {
        console.log(`${C.red}(message parse error: ${innerErr.message})${C.reset}`);
      }
    } catch {
      if (body.length === 0) {
        console.log(`${C.gray}(no body)${C.reset}`);
      } else if (RAW_MODE) {
        console.log(body);
      } else {
        const cap = MESSAGE_SIZE > 0 ? MESSAGE_SIZE : 300;
        const preview = body.length > cap
          ? body.slice(0, cap) + `... [+${body.length - cap} chars]`
          : body;
        console.log(`${C.red}(non-JSON body, ${body.length} bytes)${C.reset}`);
        console.log(`${C.gray}${preview}${C.reset}`);
      }
    }

    const options = {
      hostname: 'localhost',
      port:     BACKEND_PORT,
      path:     req.url,
      method:   req.method,
      // Response handlers inspect JSON/SSE text. Force an identity response so
      // compressed chunks are not misread and written as binary log noise.
      headers:  {
        ...req.headers,
        host: `localhost:${BACKEND_PORT}`,
        'content-length': Buffer.byteLength(body),
        'accept-encoding': 'identity',
      },
    };

    const proxyReq = http.request(options, proxyRes => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      console.log(`${C.green}<== Status: ${proxyRes.statusCode}${C.reset}`);

      const powerTracker = powerProvider ? createPowerTracker(powerProvider) : null;
      if (powerTracker) powerTracker.start();
      const ctx = { requestStart, jobLabel, numCtx, maxTokens, powerTracker, requestHadUsageInclude, reqUrl: req.url };
      if (IS_LLAMACPP) {
        handleLlamaCppStream(proxyRes, res, ctx);
      } else {
        handleOllamaStream(proxyRes, res, ctx);
      }
    });

    proxyReq.on('error', e => {
      console.error(`${C.red}Proxy error: ${e.message}${C.reset}`);
      // A streaming upstream can reset after its response headers have already
      // been forwarded.  Writing a second set of headers throws
      // ERR_HTTP_HEADERS_SENT and terminates the proxy process.
      if (res.headersSent) {
        res.destroy(e);
        return;
      }
      res.writeHead(502);
      res.end('Proxy error: ' + e.message);
    });

    proxyReq.write(body);
    proxyReq.end();
  };
});

let lastRequestModel = null;

function requestSwitchesModel(bodyStr) {
  let model;
  try { model = JSON.parse(bodyStr).model; } catch (e) { return false; }
  if (!model || model === lastRequestModel) return false;
  lastRequestModel = model;
  return true;
}

function updateServerSlots(slots) {
  if (Number.isFinite(slots) && slots > 0 && slots !== serverSlots) {
    console.log(`${serverSlots ? 'Updated' : 'Detected'} llama.cpp slots: ${slots}`);
    serverSlots = slots;
  }
}

function fetchServerSlots(cb) {
  const req = http.get(`http://localhost:${BACKEND_PORT}/slots`, (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
      try {
        const slots = JSON.parse(data);
        if (Array.isArray(slots)) updateServerSlots(slots.length);
      } catch (e) { /* ignore parse errors */ }
      if (cb) cb();
    });
  });
  req.on('error', () => {
    if (cb) cb();
  });
  req.setTimeout(3000, () => { req.destroy(); });
}

// Fetch server metadata from llama.cpp /props endpoint; calls cb() when done
function fetchServerCtx(cb) {
  const req = http.get(`http://localhost:${BACKEND_PORT}/props`, (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
      let fetchSlotsFallback = false;
      try {
        const props = JSON.parse(data);
        const ctx = props.default_generation_settings?.n_ctx || null;
        if (ctx && ctx !== serverCtx) {
          console.log(`${serverCtx ? 'Updated' : 'Detected'} llama.cpp server n_ctx: ${ctx}`);
          serverCtx = ctx;
        }
        const build = props.build_info ? props.build_info.split('-')[0] : null;
        if (build && build !== serverBuildInfo) {
          console.log(`${serverBuildInfo ? 'Updated' : 'Detected'} llama.cpp build: ${build}`);
          serverBuildInfo = build;
        }
        const rawModel = props.default_generation_settings?.model
                      || props.model_path
                      || props.default_generation_settings?.model_path
                      || null;
        const model = rawModel ? rawModel.split(/[\\/]/).pop().replace(/\.gguf$/i, '') : null;
        if (model && model !== serverModel) {
          console.log(`${serverModel ? 'Updated' : 'Detected'} llama.cpp model: ${model}`);
          serverModel = model;
        }
        const slots = Number(props.total_slots);
        if (Number.isFinite(slots) && slots > 0) {
          updateServerSlots(slots);
        } else {
          fetchSlotsFallback = !!props.endpoint_slots;
        }
      } catch (e) { /* ignore parse errors */ }
      if (fetchSlotsFallback) {
        fetchServerSlots(cb);
        return;
      }
      if (cb) cb();
    });
  });
  req.on('error', () => {
    if (!serverCtx) console.log('Could not fetch /props from llama.cpp — using --default-ctx fallback');
    if (cb) cb();
  });
  req.setTimeout(3000, () => { req.destroy(); });
}

function startProxy() {
  proxy.listen(PROXY_PORT, PROXY_HOST, () => {
    const backendName = IS_LLAMACPP ? 'llama.cpp' : 'Ollama';
    console.log(`\nDebug proxy ${modeLabel()}`);
    console.log(`Listening on ${PROXY_HOST || '*'}:${PROXY_PORT}  ->  ${backendName} localhost:${BACKEND_PORT}`);
    if (serverModel) console.log(`Server model: ${serverModel}`);
    if (serverCtx) console.log(`Server n_ctx: ${serverCtx} (auto-detected from /props)`);
    if (serverSlots) console.log(`Server slots: ${serverSlots}`);
    if (serverBuildInfo) console.log(`Server build: ${serverBuildInfo}`);
    console.log('');
    // Active configuration summary
    const outputMode = FILTER_THINKING ? 'filter-thinking' : (RAW_MODE ? 'raw' : 'buffer-thinking');
    console.log('Active config:');
    console.log(`  Output mode:    ${outputMode}`);
    console.log(`  Message size:   ${MESSAGE_SIZE === 0 ? 'unlimited' : MESSAGE_SIZE}`);
    console.log(`  Log mode:       ${LOG_MODE}`);
    if (MODEL_POLICY_CONFIG) {
      console.log(`  Model config:   ${MODEL_POLICY_CONFIG.path} (${MODEL_POLICY_CONFIG.profiles.length} profiles)`);
    } else if (INJECT_THINKING) {
      console.log(`  Thinking:       on (budget: ${THINKING_BUDGET})`);
    }
    if (DEFAULT_CTX) console.log(`  Default ctx:    ${DEFAULT_CTX}`);
    if (DUMP_MESSAGES) console.log(`  Dump messages:  on`);
    if (DUMP_REQUEST) console.log(`  Dump request:   on`);
    if (DUMP_REQUEST_FILE) console.log(`  Dump request file:  ${path.resolve(DUMP_REQUEST_FILE)}`);
    if (DUMP_TRANSFORMED_FILE) console.log(`  Dump transformed:   ${path.resolve(DUMP_TRANSFORMED_FILE)}`);
    if (USAGE_PROBE_FILE) console.log(`  Usage probe:    ${path.resolve(USAGE_PROBE_FILE)}`);
    if (CRON_PARSE_PATCH) console.log(`  Cron parse patch: on`);
    if (DEBUG_LABELS) console.log(`  Debug labels:   on`);
    if (LOG_MODE === 'file' && LOG_FILE) console.log(`  Log file:       ${path.resolve(LOG_FILE)}`);
    if (LOG_MODE === 'influxdb') console.log(`  InfluxDB:       ${INFLUXDB_URL} org=${INFLUXDB_ORG} bucket=${INFLUXDB_BUCKET}`);
    if (powerProvider) {
      powerProvider.test((result) => {
        if (result.ok) {
          const perGpu = result.perGpu ? ` (${result.perGpu.map(w => `${w}W`).join(' + ')})` : '';
          console.log(`Power: ${powerProvider.name} — current ${result.watts}W${perGpu} | rate $${ELECTRIC_RATE}/kWh | idle baseline ${GPU_IDLE}W | poll ${POWER_INTERVAL}ms`);
        } else {
          console.error(`Power: ${powerProvider.name} — FAILED: ${result.reason} (power tracking disabled)`);
          powerProvider = null;
        }
      });
    }
    // Periodically re-check /props to detect server restarts with different properties
    if (IS_LLAMACPP) setInterval(() => fetchServerCtx(null), 60000);
  });
}

if (require.main === module) {
  // For llama.cpp, auto-detect n_ctx from /props before starting.
  if (IS_LLAMACPP) {
    fetchServerCtx(() => startProxy());
  } else {
    startProxy();
  }
}

module.exports = {
  transformRequestBody,
  compileModelPolicyConfig,
  resolveModelPolicy,
  applyModelGenerationPolicy,
  deriveLlamaTimingMetrics,
  requestSwitchesModel,
  runtimeConfig: {
    proxyHost: PROXY_HOST,
    proxyPort: PROXY_PORT,
    backendPort: BACKEND_PORT,
  },
};
