import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildThinkingConfigForModel,
  classifyModelError,
  GEMINI_MODEL_PRIORITY,
  ModelCooldownTracker,
} from './modelRouter.ts';

test('GEMINI_MODEL_PRIORITY puts 500 RPD models first, then latest fallback models', () => {
  const firstTwo = GEMINI_MODEL_PRIORITY.slice(0, 2);
  assert.deepEqual(
    firstTwo.map((m) => m.id),
    ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  );
  assert.equal(firstTwo.every((m) => m.rpdLimit === 500 && m.tier === '500_rpd'), true);

  const fallbacks = GEMINI_MODEL_PRIORITY.slice(2);
  assert.deepEqual(
    fallbacks.map((m) => m.id),
    [
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
    ],
  );
});

test('buildThinkingConfigForModel enables thinkingConfig on Gemini 3/4 and omits on Gemini 2.5', () => {
  const lite35 = GEMINI_MODEL_PRIORITY.find((m) => m.id === 'gemini-3.5-flash-lite')!;
  const hydrogen = GEMINI_MODEL_PRIORITY.find((m) => m.id === 'gemini-4-hydrogen')!;
  const flash25 = GEMINI_MODEL_PRIORITY.find((m) => m.id === 'gemini-2.5-flash')!;
  const lite25 = GEMINI_MODEL_PRIORITY.find((m) => m.id === 'gemini-2.5-flash-lite')!;

  assert.ok(buildThinkingConfigForModel(lite35));
  assert.ok(buildThinkingConfigForModel(hydrogen));
  assert.equal(buildThinkingConfigForModel(flash25), undefined);
  assert.equal(buildThinkingConfigForModel(lite25), undefined);
});

test('ModelCooldownTracker demotes rate-limited models and restores them after cooldown expires', () => {
  let now = 1_000_000;
  const tracker = new ModelCooldownTracker(() => now);

  assert.equal(tracker.getOrderedCandidates()[0].id, 'gemini-3.5-flash-lite');

  tracker.markCooldown('gemini-3.5-flash-lite', 60_000);
  assert.equal(tracker.getOrderedCandidates()[0].id, 'gemini-3.1-flash-lite');

  tracker.markCooldown('gemini-3.1-flash-lite', 60_000);
  assert.equal(tracker.getOrderedCandidates()[0].id, 'gemini-4-hydrogen');

  now += 61_000;
  assert.equal(tracker.getOrderedCandidates()[0].id, 'gemini-3.5-flash-lite');
});

test('classifyModelError distinguishes invalid API key, thinking unsupported, 429 quota, and 404 model not found', () => {
  const apiKeyErr = classifyModelError(new Error('400 API_KEY_INVALID: API key not valid'), true);
  assert.equal(apiKeyErr.action, 'fail_immediately');

  const thinkingErr = classifyModelError(
    Object.assign(new Error('thinkingLevel is not supported for this model'), { status: 400 }),
    true,
  );
  assert.equal(thinkingErr.action, 'retry_without_thinking');

  const quotaErr = classifyModelError(
    Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 }),
    true,
  );
  assert.equal(quotaErr.action, 'fallback');
  assert.equal(quotaErr.cooldownMs, 60_000);

  const notFoundErr = classifyModelError(
    Object.assign(new Error('404 NOT_FOUND'), { status: 404 }),
    false,
  );
  assert.equal(notFoundErr.action, 'fallback');
  assert.equal(notFoundErr.cooldownMs, 300_000);
});
