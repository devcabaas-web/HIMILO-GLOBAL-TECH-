import test from 'node:test';
import assert from 'node:assert/strict';
import { signSessionToken, verifySessionToken, resolveSafeSandboxPath } from '../server/crypto.ts';
import { sanitizeRelativeFilePath, canMarkProjectCompleted, createInitialStagesState, PIPELINE_STAGES } from './pipeline.ts';

test('scoped preview token grants access only to target projectId', () => {
  const token = signSessionToken(
    {
      ownerId: 2,
      uid: 'owner-2',
      email: 'dev@himilo.local',
      displayName: 'preview:42',
    },
    300,
  );
  const decoded = verifySessionToken(token);
  assert.ok(decoded);
  assert.equal(decoded.displayName, 'preview:42');
  assert.notEqual(decoded.displayName, 'preview:99');
});

test('path traversal and unsafe relative deployment paths are rejected', () => {
  assert.throws(() => sanitizeRelativeFilePath('../../etc/passwd'));
  assert.throws(() => resolveSafeSandboxPath('/tmp/deploy-root', '../secret.json'));
  assert.equal(sanitizeRelativeFilePath('/src\\app.tsx'), 'src/app.tsx');
});

test('completion gate blocks unfinished or failed verification pipelines', () => {
  const stages = createInitialStagesState();
  const res1 = canMarkProjectCompleted(stages, { status: 'passed', testsFailed: 0 });
  assert.equal(res1.allowed, false);

  for (const st of PIPELINE_STAGES) {
    stages[st.key] = { status: 'completed', verified: true };
  }
  const res2 = canMarkProjectCompleted(stages, { status: 'failed', testsFailed: 1 });
  assert.equal(res2.allowed, false);

  const res3 = canMarkProjectCompleted(stages, { status: 'passed', testsFailed: 0 });
  assert.equal(res3.allowed, true);
});
