'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.argv.push(
  '--backend', 'llamacpp',
  '--thinking',
  '--cron-parse-patch',
  '--proxy-host', '127.0.0.1',
  '--proxy-port', '8081',
  '--backend-port', '8082',
);
const {
  transformRequestBody,
  deriveLlamaTimingMetrics,
  runtimeConfig,
  compileModelPolicyConfig,
  resolveModelPolicy,
  requestSwitchesModel,
} = require('./proxy.js');

const modelPolicyConfig = compileModelPolicyConfig(require('./proxy-models.json'), 'test config');

function transform(body) {
  return JSON.parse(transformRequestBody(JSON.stringify(body)));
}

function transformWithPolicy(body, detectedModel = null) {
  return JSON.parse(transformRequestBody(JSON.stringify(body), modelPolicyConfig, detectedModel));
}

test('a request for a different model triggers a /props refresh, repeats and bodiless requests do not', () => {
  assert.equal(requestSwitchesModel(JSON.stringify({ model: 'qwen3vl-8b' })), true);
  assert.equal(requestSwitchesModel(JSON.stringify({ model: 'qwen3vl-8b' })), false);
  assert.equal(requestSwitchesModel(''), false);
  assert.equal(requestSwitchesModel(JSON.stringify({ messages: [] })), false);
  assert.equal(requestSwitchesModel(JSON.stringify({ model: 'qwen3.8-flash-next-coder-iq1_m' })), true);
  assert.equal(requestSwitchesModel(JSON.stringify({ model: 'qwen3vl-8b' })), true);
});

test('resolves request model, detected model, glob, and safe fallback policies', () => {
  assert.equal(resolveModelPolicy('qwen36-35b', null, modelPolicyConfig).name, 'qwen-reasoning');
  assert.equal(resolveModelPolicy('Qwen3.6-35B-A3B-Q4_K_M.gguf', null, modelPolicyConfig).name, 'qwen-reasoning');
  assert.equal(resolveModelPolicy('qwen3-coder', null, modelPolicyConfig).name, 'qwen-coder');
  assert.equal(resolveModelPolicy('unknown-model', null, modelPolicyConfig).name, 'fallback');

  const detected = transformWithPolicy({ messages: [] }, 'gemma4-31b');
  assert.equal(detected.max_tokens, 8192);
  assert.equal(detected.chat_template_kwargs.enable_thinking, false);
});

test('model policy applies defaults, aliases, and ceilings', () => {
  assert.equal(transformWithPolicy({ model: 'qwen36-35b' }).max_tokens, 16384);
  assert.equal(transformWithPolicy({ model: 'qwen36-35b', max_tokens: 100000 }).max_tokens, 32768);
  assert.equal(transformWithPolicy({ model: 'qwen36-35b', max_completion_tokens: 24000 }).max_tokens, 24000);
  assert.equal(transformWithPolicy({ model: 'qwen36-35b', options: { num_predict: 12000 } }).max_tokens, 12000);
  assert.equal(transformWithPolicy({ model: 'qwen36-35b', max_tokens: 'invalid' }).max_tokens, 16384);
});

test('reasoning policy honors caller thinking controls and budgets', () => {
  const defaults = transformWithPolicy({ model: 'qwen36-35b' });
  assert.equal(defaults.chat_template_kwargs?.enable_thinking, undefined);
  assert.equal(defaults.thinking_budget_tokens, 4096);

  const kept = transformWithPolicy({ model: 'qwen36-35b', chat_template_kwargs: { reasoning_effort: 'low' } });
  assert.deepEqual(kept.chat_template_kwargs, { reasoning_effort: 'low' });

  const enabled = transformWithPolicy({ model: 'qwen36-35b', chat_template_kwargs: { enable_thinking: true } });
  assert.equal(enabled.chat_template_kwargs.enable_thinking, true);

  const effortOnly = transformWithPolicy({ model: 'qwen36-35b', reasoning_effort: 'low' });
  assert.equal(effortOnly.chat_template_kwargs.enable_thinking, true);

  for (const [model, budget] of [['qwen4-35b-st', 4096], ['qwen4-35b-a3b-ud-iq4_xs', 4096],
    ['inkling', 8192], ['inkling-2-mini-sq-20', 8192]]) {
    const unnamed = transformWithPolicy({ model });
    assert.equal(unnamed.chat_template_kwargs?.enable_thinking, undefined, model);
    assert.equal(unnamed.thinking_budget_tokens, budget, model);
  }
  assert.equal(transformWithPolicy({ model: 'inkling', reasoning_effort: 'high', thinking_budget_tokens: 50000 })
    .thinking_budget_tokens, 16384);

  const disabled = transformWithPolicy({
    model: 'qwen36-35b',
    chat_template_kwargs: { enable_thinking: false, thinking_budget_tokens: 7000 },
  });
  assert.equal(disabled.chat_template_kwargs.enable_thinking, false);
  assert.equal('thinking_budget_tokens' in disabled, false);

  const clamped = transformWithPolicy({
    model: 'qwen36-35b',
    chat_template_kwargs: { enable_thinking: true },
    thinking_budget_tokens: 100000,
  });
  assert.equal(clamped.thinking_budget_tokens, 8192);

  assert.equal(transformWithPolicy({ model: 'qwen36-35b', reasoning_effort: 'minimal' })
    .thinking_budget_tokens, 1024);
  assert.equal(transformWithPolicy({ model: 'qwen36-35b', reasoning_effort: 'low' })
    .thinking_budget_tokens, 2048);
  assert.equal(transformWithPolicy({ model: 'qwen36-35b', reasoning_effort: 'medium' })
    .thinking_budget_tokens, 4096);
  assert.equal(transformWithPolicy({ model: 'qwen36-35b', reasoning_effort: 'high' })
    .thinking_budget_tokens, 8192);
});

test('thinking precedence and unsupported-model safety are deterministic', () => {
  const explicit = transformWithPolicy({
    model: 'qwen36-35b',
    think: false,
    reasoning_effort: 'high',
    chat_template_kwargs: { enable_thinking: true },
  });
  assert.equal(explicit.chat_template_kwargs.enable_thinking, true);
  assert.equal(explicit.thinking_budget_tokens, 8192);

  const unsupported = transformWithPolicy({
    model: 'qwen3-coder',
    think: true,
    thinking_budget_tokens: 8192,
  });
  assert.equal(unsupported.chat_template_kwargs.enable_thinking, false);
  assert.equal('thinking_budget_tokens' in unsupported, false);

  const fallback = transformWithPolicy({ model: 'unlisted-model', max_tokens: 50000 });
  assert.equal(fallback.max_tokens, 16384);
  assert.equal(fallback.chat_template_kwargs.enable_thinking, false);
});

test('rejects malformed model policy configuration', () => {
  assert.throws(() => compileModelPolicyConfig({ version: 2, fallback: {}, profiles: [] }));
  assert.throws(() => compileModelPolicyConfig({
    version: 1,
    fallback: {
      max_tokens: { default: 20, ceiling: 10 },
      thinking: { supported: false, default_enabled: false, default_budget: 0, ceiling: 0 },
    },
    profiles: [],
  }));
});

test('defaults and clamps max_tokens', () => {
  for (const [value, expected] of [
    [undefined, 8192],
    [0, 8192],
    [-1, 8192],
    [100000, 8192],
    [2000, 2000],
  ]) {
    const input = value === undefined ? {} : { max_tokens: value };
    assert.equal(transform(input).max_tokens, expected);
  }
});

test('resolves token aliases by precedence and removes translated fields', () => {
  const result = transform({
    max_completion_tokens: 3000,
    options: { num_predict: 4000, temperature: 0.5 },
    num_predict: 5000,
  });
  assert.equal(result.max_tokens, 3000);
  assert.equal(result.temperature, 0.5);
  assert.equal(result.max_completion_tokens, undefined);
  assert.equal(result.num_predict, undefined);
  assert.equal(result.options, undefined);

  assert.equal(transform({ options: { num_predict: 4000 } }).max_tokens, 4000);
  assert.equal(transform({ num_predict: 5000 }).max_tokens, 5000);
});

test('invalid numeric types cannot bypass the ceiling', () => {
  assert.equal(transform({ max_tokens: '1000' }).max_tokens, 8192);
  assert.equal(transform({ max_tokens: 1.9 }).max_tokens, 1);
});

test('sets and clamps llama.cpp thinking_budget_tokens', () => {
  assert.equal(transform({}).thinking_budget_tokens, 8192);
  assert.equal(transform({ thinking_budget_tokens: -1 }).thinking_budget_tokens, 8192);
  assert.equal(transform({ thinking_budget_tokens: 100000 }).thinking_budget_tokens, 8192);
  assert.equal(transform({ thinking_budget_tokens: 2000 }).thinking_budget_tokens, 2000);
});

test('preserves model identifiers for llama-swap and llama.cpp', () => {
  assert.equal(transform({ model: 'qwen36-35b-a3b' }).model, 'qwen36-35b-a3b');
});

test('removes only incompatible OpenClaw cron schema constraints', () => {
  const result = transform({
    tools: [{
      type: 'function',
      function: {
        name: 'cron',
        parameters: {
          properties: {
            job: {
              properties: {
                declarationKey: { type: 'string', pattern: '\\S' },
                trigger: {
                  properties: {
                    script: { type: 'string', maxLength: 65536 },
                  },
                },
              },
            },
          },
        },
      },
    }],
  });

  const job = result.tools[0].function.parameters.properties.job.properties;
  assert.equal(job.declarationKey.pattern, undefined);
  assert.equal(job.declarationKey.type, 'string');
  assert.equal(job.trigger.properties.script.maxLength, undefined);
  assert.equal(job.trigger.properties.script.type, 'string');
});

test('parses internal listen and backend ports', () => {
  assert.deepEqual(runtimeConfig, {
    proxyHost: '127.0.0.1',
    proxyPort: 8081,
    backendPort: 8082,
  });
});

test('preserves generation duration precision for Influx metrics', () => {
  const metrics = deriveLlamaTimingMetrics({
    predicted_ms: 1234.567,
    predicted_per_second: 81.25,
    prompt_ms: 500,
    prompt_per_second: 900,
  }, 100);

  assert.equal(metrics.durationSec, 1.234567);
  assert.equal(metrics.totalSec, 1.734567);
  assert.equal(metrics.tokSec, '81.3');
});

test('omits unreliable generation speed without dropping duration', () => {
  for (const [generatedTokens, predictedMs] of [[1, 10], [2, 0.5]]) {
    const metrics = deriveLlamaTimingMetrics({
      predicted_ms: predictedMs,
      predicted_per_second: 1000000,
    }, generatedTokens);

    assert.equal(metrics.tokSec, null);
    assert.equal(metrics.durationSec, predictedMs / 1000);
  }
});

// The wall-clock fallback exists for MLX, which reports usage but no timings.
// These first two tests are the guarantee that it cannot touch llama.cpp.
test('backend timings always win over the wall-clock fallback', () => {
  const wildlyDifferentWallClock = {
    requestStart: 0, firstTokenAt: 10_000, lastTokenAt: 20_000, promptTokens: 500,
  };
  const metrics = deriveLlamaTimingMetrics({
    predicted_ms: 1234.567,
    predicted_per_second: 81.25,
    prompt_ms: 500,
    prompt_per_second: 900,
  }, 100, wildlyDifferentWallClock);

  assert.equal(metrics.tokSec, '81.3');
  assert.equal(metrics.promptTokSec, '900.0');
  assert.equal(metrics.durationSec, 1.234567);
  assert.equal(metrics.totalSec, 1.734567);
});

test('a deliberate null from an unreliable llama.cpp sample is not backfilled', () => {
  const metrics = deriveLlamaTimingMetrics(
    { predicted_ms: 10, predicted_per_second: 1000000 },
    1,
    { requestStart: 0, firstTokenAt: 100, lastTokenAt: 1100, promptTokens: 50 },
  );

  // One token is not a usable speed sample; the fallback must not invent one.
  assert.equal(metrics.tokSec, null);
  assert.equal(metrics.durationSec, 0.01);
});

test('derives speed from wall clock when the backend reports no timings', () => {
  const metrics = deriveLlamaTimingMetrics(undefined, 200, {
    requestStart: 1_000,
    firstTokenAt: 1_500,   // 500ms prompt window
    lastTokenAt:  5_500,   // 4000ms generation window
    promptTokens: 250,
  });

  assert.equal(metrics.tokSec, '50.0');        // 200 tokens / 4.0s
  assert.equal(metrics.promptTokSec, '500.0'); // 250 tokens / 0.5s
  assert.equal(metrics.promptMs, '500');
  assert.equal(metrics.durationSec, 4);
  assert.equal(metrics.totalSec, 4.5);         // whole request, not prompt+gen
});

test('wall-clock fallback applies the same reliability gates', () => {
  const oneToken = deriveLlamaTimingMetrics({}, 1, {
    requestStart: 0, firstTokenAt: 100, lastTokenAt: 1100, promptTokens: 50,
  });
  assert.equal(oneToken.tokSec, null);

  const noTokensArrived = deriveLlamaTimingMetrics({}, 200, {
    requestStart: 0, firstTokenAt: null, lastTokenAt: null, promptTokens: 50,
  });
  assert.equal(noTokensArrived.tokSec, null);
  assert.equal(noTokensArrived.promptTokSec, null);

  const cachedPromptCostsNoTime = deriveLlamaTimingMetrics({}, 200, {
    requestStart: 0, firstTokenAt: 0, lastTokenAt: 4000, promptTokens: 0,
  });
  assert.equal(cachedPromptCostsNoTime.promptTokSec, null);
  assert.equal(cachedPromptCostsNoTime.tokSec, '50.0');
});

test('missing wall-clock data degrades to nulls rather than throwing', () => {
  assert.deepEqual(deriveLlamaTimingMetrics({}, 200), {
    promptTokSec: null, tokSec: null, promptMs: null, durationSec: null, totalSec: null,
  });
});

test('nvidia-smi power sums every GPU line', () => {
  const { parsePowerDraw } = require('./power-nvidia-smi.js');
  assert.deepEqual(parsePowerDraw('24.31\n'), { watts: 24.31, perGpu: [24.31] });
  assert.deepEqual(parsePowerDraw('210.5\r\n198.25\r\n'), { watts: 408.75, perGpu: [210.5, 198.25] });
  assert.equal(parsePowerDraw('[N/A]\n120.0\n'), null);
  assert.equal(parsePowerDraw(''), null);
});
