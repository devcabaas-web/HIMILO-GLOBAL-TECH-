import { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import { eq, asc } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { ownerAccounts, developmentLogs } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
} from './crypto.ts';

export interface OwnerContext {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: string;
}

export interface AuthedRequest extends Request {
  owner?: OwnerContext;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}•••@${domain}`;
}

export async function getPrimaryOwner() {
  const rows = await db
    .select()
    .from(ownerAccounts)
    .orderBy(asc(ownerAccounts.id))
    .limit(1);
  return rows[0] ?? null;
}

export const requireOwnerAuth = async (
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ error: 'Invalid authorization header' });
  }

  try {
    const owner = await getPrimaryOwner();
    if (!owner) {
      return res.status(401).json({
        error: 'Platform owner account is not initialized yet',
      });
    }

    // 1. Check server-signed HMAC session token
    const session = verifySessionToken(token);
    if (session && session.ownerId === owner.id && session.email === owner.email) {
      req.owner = {
        id: owner.id,
        uid: owner.uid,
        email: owner.email,
        displayName: owner.displayName,
        role: owner.role,
      };
      return next();
    }

    // 2. Fallback: verify Firebase ID token (single-owner strict match)
    const decoded = await adminAuth.verifyIdToken(token);
    const decodedEmail = (decoded.email ?? '').toLowerCase();
    if (
      decoded.uid !== owner.uid &&
      decodedEmail !== owner.email.toLowerCase()
    ) {
      return res.status(403).json({
        error: 'Access denied: private single-owner platform',
      });
    }

    req.owner = {
      id: owner.id,
      uid: owner.uid,
      email: owner.email,
      displayName: owner.displayName,
      role: owner.role,
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session token' });
  }
};

export async function handleAuthStatus(_req: Request, res: Response) {
  try {
    const owner = await getPrimaryOwner();
    return res.json({
      initialized: Boolean(owner),
      ownerDisplayName: owner ? owner.displayName : 'DEV CABAAS',
      ownerEmailMasked: owner ? maskEmail(owner.email) : null,
      registrationLocked: Boolean(owner),
    });
  } catch (err) {
    console.error('Auth status check failed:', err);
    return res.status(500).json({ error: 'Unable to check system initialization' });
  }
}

export async function handleOwnerBootstrap(req: Request, res: Response) {
  try {
    const existing = await getPrimaryOwner();
    if (existing) {
      return res.status(403).json({
        error:
          'Owner account already registered. Public registration is permanently disabled.',
      });
    }

    const { email, password, displayName } = req.body ?? {};
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const cleanPass = String(password ?? '');
    const cleanName = String(displayName ?? 'DEV CABAAS').trim() || 'DEV CABAAS';

    if (!cleanEmail || !cleanEmail.includes('@')) {
      return res.status(400).json({ error: 'Valid owner email is required.' });
    }
    if (cleanPass.length < 10) {
      return res.status(400).json({
        error: 'Password must be at least 10 characters for private owner security.',
      });
    }

    const passwordHash = hashPassword(cleanPass);
    const uid = `owner_${crypto.randomUUID()}`;

    const [created] = await db
      .insert(ownerAccounts)
      .values({
        uid,
        email: cleanEmail,
        displayName: cleanName,
        passwordHash,
        role: 'owner',
        lastLoginAt: new Date(),
      })
      .returning();

    await db.insert(developmentLogs).values({
      level: 'info',
      stage: 'Security Bootstrap',
      message: `Single-owner account initialized for ${created.displayName} (${maskEmail(created.email)}). Registration locked.`,
    });

    const token = signSessionToken({
      ownerId: created.id,
      uid: created.uid,
      email: created.email,
      displayName: created.displayName,
    });

    return res.status(201).json({
      token,
      owner: {
        id: created.id,
        email: created.email,
        displayName: created.displayName,
        role: created.role,
      },
    });
  } catch (err) {
    console.error('Owner bootstrap error:', err);
    return res.status(500).json({ error: 'Failed to initialize owner account.' });
  }
}

export async function handleOwnerLogin(req: Request, res: Response) {
  try {
    const owner = await getPrimaryOwner();
    if (!owner) {
      return res.status(400).json({
        error: 'Platform is not initialized yet. Complete first-time owner setup.',
      });
    }

    const { email, password } = req.body ?? {};
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const cleanPass = String(password ?? '');

    if (!cleanEmail || !cleanPass) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    if (cleanEmail !== owner.email.toLowerCase()) {
      return res.status(401).json({ error: 'Invalid owner credentials.' });
    }

    if (!owner.passwordHash || !verifyPassword(cleanPass, owner.passwordHash)) {
      return res.status(401).json({ error: 'Invalid owner credentials.' });
    }

    await db
      .update(ownerAccounts)
      .set({ lastLoginAt: new Date() })
      .where(eq(ownerAccounts.id, owner.id));

    const token = signSessionToken({
      ownerId: owner.id,
      uid: owner.uid,
      email: owner.email,
      displayName: owner.displayName,
    });

    return res.json({
      token,
      owner: {
        id: owner.id,
        email: owner.email,
        displayName: owner.displayName,
        role: owner.role,
      },
    });
  } catch (err) {
    console.error('Owner login error:', err);
    return res.status(500).json({ error: 'Authentication service error.' });
  }
}

export async function handleFirebaseLogin(req: Request, res: Response) {
  try {
    const { idToken } = req.body ?? {};
    if (!idToken || typeof idToken !== 'string') {
      return res.status(400).json({ error: 'Firebase ID token is required.' });
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    const decodedEmail = (decoded.email ?? '').trim().toLowerCase();
    if (!decodedEmail) {
      return res.status(400).json({ error: 'Google account has no verified email.' });
    }

    let owner = await getPrimaryOwner();
    if (!owner) {
      // First-time bootstrap via verified Google owner account
      const [created] = await db
        .insert(ownerAccounts)
        .values({
          uid: decoded.uid,
          email: decodedEmail,
          displayName: decoded.name || 'DEV CABAAS',
          passwordHash: null,
          role: 'owner',
          lastLoginAt: new Date(),
        })
        .returning();
      owner = created;

      await db.insert(developmentLogs).values({
        level: 'info',
        stage: 'Security Bootstrap',
        message: `Single-owner account claimed via Google Auth (${maskEmail(owner.email)}). Registration locked.`,
      });
    } else {
      if (
        decoded.uid !== owner.uid &&
        decodedEmail !== owner.email.toLowerCase()
      ) {
        return res.status(403).json({
          error:
            'Access denied. This private platform is locked to a single owner account.',
        });
      }
      await db
        .update(ownerAccounts)
        .set({ uid: decoded.uid, lastLoginAt: new Date() })
        .where(eq(ownerAccounts.id, owner.id));
    }

    const token = signSessionToken({
      ownerId: owner.id,
      uid: owner.uid,
      email: owner.email,
      displayName: owner.displayName,
    });

    return res.json({
      token,
      owner: {
        id: owner.id,
        email: owner.email,
        displayName: owner.displayName,
        role: owner.role,
      },
    });
  } catch (err) {
    console.error('Firebase login error:', err);
    return res.status(401).json({ error: 'Invalid Firebase authentication token.' });
  }
}
