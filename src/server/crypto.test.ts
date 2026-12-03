import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  maskApiKey,
  resolveSafeSandboxPath,
  signSessionToken,
  verifyPassword,
  verifyRuntimeCryptoStatus,
  verifySessionToken,
} from './crypto';

test('scrypt password hashing verifies matching password and rejects wrong password', () => {
  const hash = hashPassword('HimiloOwner!2026');
  assert.equal(verifyPassword('HimiloOwner!2026', hash), true);
  assert.equal(verifyPassword('WrongPassword', hash), false);
});

test('AES-256-GCM encryption round-trips provider API keys and masks previews', () => {
  const original = 'sk-test-secret-credential-987654';
  const encrypted = encryptSecret(original);
  assert.notEqual(encrypted, original);
  assert.equal(encrypted.includes(original), false);
  assert.equal(decryptSecret(encrypted), original);
  assert.equal(maskApiKey(original), 'sk-t••••7654');
});

test('HMAC session tokens verify payload and reject tampered signatures', () => {
  const token = signSessionToken({
    ownerId: 1,
    uid: 'owner-1',
    email: 'dev@himilo.local',
    displayName: 'DEV CABAAS',
  });
  const verified = verifySessionToken(token);
  assert.equal(verified?.displayName, 'DEV CABAAS');
  assert.equal(verifySessionToken(`${token}tampered`), null);
});

test('sandbox path confinement blocks escapes outside base directory', () => {
  const base = path.join(os.tmpdir(), 'himilo-test-box');
  const okPath = resolveSafeSandboxPath(base, 'src/index.ts');
  assert.equal(okPath.startsWith(base + path.sep), true);
  assert.throws(() => resolveSafeSandboxPath(base, '../outside.ts'));
});

test('runtime crypto status verification confirms active signing and encryption without exposing keys', () => {
  const status = verifyRuntimeCryptoStatus();
  assert.equal(status.sessionSigningOk, true);
  assert.equal(status.credentialEncryptionOk, true);
  assert.equal('sessionSecret' in status, false);
});
