import crypto from 'node:crypto';
import path from 'node:path';

export interface SessionPayload {
  ownerId: number;
  uid: string;
  email: string;
  displayName: string;
  exp: number;
}

let ephemeralSessionSecret: string | null = null;
let ephemeralEncryptionKey: Buffer | null = null;

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (!ephemeralSessionSecret) {
    ephemeralSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralSessionSecret;
}

function getEncryptionKey(): Buffer {
  const configured =
    process.env.CREDENTIAL_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim();
  if (configured) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  if (!ephemeralEncryptionKey) {
    ephemeralEncryptionKey = crypto.randomBytes(32);
  }
  return ephemeralEncryptionKey;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(payload: string): string {
  const parts = payload.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted credential payload');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 8) {
    return '••••' + trimmed.slice(-2);
  }
  const prefix = trimmed.slice(0, Math.min(4, trimmed.length - 4));
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

export function signSessionToken(
  data: Omit<SessionPayload, 'exp'>,
  ttlSeconds = 60 * 60 * 12,
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'HIMILO' }),
  ).toString('base64url');
  const payload: SessionPayload = {
    ...data,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${header}.${body}`)
    .digest('base64url');
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    ) as SessionPayload;
    if (
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function resolveSafeSandboxPath(baseDir: string, relativePath: string): string {
  const normalizedBase = path.resolve(baseDir);
  const cleaned = relativePath.replace(/^\/+/, '');
  const resolved = path.resolve(normalizedBase, cleaned);
  if (
    resolved !== normalizedBase &&
    !resolved.startsWith(normalizedBase + path.sep)
  ) {
    throw new Error(`Unsafe file path rejected: ${relativePath}`);
  }
  return resolved;
}

export function verifyRuntimeCryptoStatus() {
  let sessionSigningOk = false;
  let credentialEncryptionOk = false;

  try {
    const sampleToken = signSessionToken(
      {
        ownerId: 0,
        uid: 'health-probe',
        email: 'probe@local',
        displayName: 'probe',
      },
      60,
    );
    const decoded = verifySessionToken(sampleToken);
    sessionSigningOk = decoded?.uid === 'health-probe';
  } catch {
    sessionSigningOk = false;
  }

  try {
    const sampleSecret = 'himilo-aes-256-gcm-probe';
    const encrypted = encryptSecret(sampleSecret);
    credentialEncryptionOk = decryptSecret(encrypted) === sampleSecret;
  } catch {
    credentialEncryptionOk = false;
  }

  return {
    sessionSecretFromEnv: Boolean(
      process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16,
    ),
    credentialKeyFromEnv: Boolean(
      process.env.CREDENTIAL_ENCRYPTION_KEY &&
        process.env.CREDENTIAL_ENCRYPTION_KEY.trim().length > 0,
    ),
    sessionSigningOk,
    credentialEncryptionOk,
    geminiKeyConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    githubAndroidTokenFromEnv: Boolean(process.env.GITHUB_ANDROID_TOKEN?.trim()),
    githubAndroidRepoFromEnv: process.env.GITHUB_ANDROID_REPO?.trim() || null,
    githubOAuthConfigured: Boolean(
      process.env.GITHUB_OAUTH_CLIENT_ID?.trim() &&
        process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim(),
    ),
  };
}

