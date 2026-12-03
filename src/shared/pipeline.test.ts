import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PIPELINE_STAGES,
  SPECIALIZED_AGENTS,
  canMarkProjectCompleted,
  computeProjectProgress,
  createInitialStagesState,
  sanitizeRelativeFilePath,
  selectBestProvider,
} from './pipeline';

test('initializes all 11 pipeline stages as pending and unverified', () => {
  const state = createInitialStagesState();
  assert.equal(Object.keys(state).length, 11);
  assert.equal(PIPELINE_STAGES.length, 11);
  assert.equal(SPECIALIZED_AGENTS.length, 11);
  assert.deepEqual(computeProjectProgress(state), {
    completedCount: 0,
    totalCount: 11,
    percent: 0,
  });
});

test('prevents marking project completed unless every stage is verified and sandbox tests pass', () => {
  const state = createInitialStagesState();
  for (const stage of PIPELINE_STAGES) {
    state[stage.key] = { status: 'completed', verified: true };
  }

  // Fails if no passing sandbox run exists
  const noRun = canMarkProjectCompleted(state, null);
  assert.equal(noRun.allowed, false);

  // Fails if latest sandbox run has failures
  const failedRun = canMarkProjectCompleted(state, {
    status: 'failed',
    testsFailed: 1,
  });
  assert.equal(failedRun.allowed, false);

  // Succeeds only when all 11 stages are verified AND sandbox passed
  const passedRun = canMarkProjectCompleted(state, {
    status: 'passed',
    testsFailed: 0,
  });
  assert.equal(passedRun.allowed, true);
  assert.equal(computeProjectProgress(state).percent, 100);
});

test('selects fallback provider when primary provider has an error', () => {
  const providers = [
    {
      slug: 'openai',
      name: 'OpenAI',
      providerType: 'openai',
      defaultModel: 'gpt-4o',
      fallbackProviderSlug: 'gemini',
      enabled: true,
      status: 'error',
    },
    {
      slug: 'gemini',
      name: 'Google Gemini',
      providerType: 'gemini',
      defaultModel: 'gemini-4-hydrogen',
      fallbackProviderSlug: null,
      enabled: true,
      status: 'connected',
    },
  ];
  const chosen = selectBestProvider(providers, 'openai');
  assert.equal(chosen?.slug, 'gemini');
});

test('rejects path traversal and unsafe file paths', () => {
  assert.equal(sanitizeRelativeFilePath('/src/app.ts'), 'src/app.ts');
  assert.throws(() => sanitizeRelativeFilePath('../../etc/passwd'));
  assert.throws(() => sanitizeRelativeFilePath('src/../secret.env'));
});
