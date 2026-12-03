import React, { useState } from 'react';
import { Lock, ShieldCheck, KeyRound, ArrowRight } from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import { api } from '../api/client';
import { AuthStatus, OwnerUser } from '../types';
import { StatusNotice, uiTokens } from './ui/DesignSystem';

interface AuthGateProps {
  status: AuthStatus;
  onAuthenticated: (token: string, owner: OwnerUser) => void;
  onRefreshStatus: () => Promise<void>;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  status,
  onAuthenticated,
  onRefreshStatus,
}) => {
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('DEV CABAAS');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 10) {
      setError('Owner password must be at least 10 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.request<{ token: string; owner: OwnerUser }>(
        '/api/auth/bootstrap',
        {
          method: 'POST',
          body: JSON.stringify({ email, password, displayName }),
        },
      );
      await onRefreshStatus();
      onAuthenticated(res.token, res.owner);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Owner setup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.request<{ token: string; owner: OwnerUser }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        },
      );
      onAuthenticated(res.token, res.owner);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const res = await api.request<{ token: string; owner: OwnerUser }>(
        '/api/auth/firebase',
        {
          method: 'POST',
          body: JSON.stringify({ idToken }),
        },
      );
      await onRefreshStatus();
      onAuthenticated(res.token, res.owner);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Google authentication failed.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#040605] himilo-canvas-glow text-[#F4F6F5] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md himilo-surface rounded-3xl p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-lg font-extrabold tracking-[0.03em] leading-tight text-balance text-[#F4F6F5]">
              HIMILO AI DEVELOPMENT CENTER
            </h1>
            <p className="text-xs text-[#A1ABA6] mt-0.5 truncate">
              Private Platform · Owner: {status.ownerDisplayName || 'DEV CABAAS'}
            </p>
          </div>
        </div>

        <div className="pb-4 border-b border-white/[0.08]">
          {!status.initialized ? (
            <>
              <h2 className="font-display text-base font-bold text-[#F4F6F5]">
                First-Time Owner Setup
              </h2>
              <p className="text-sm text-[#A1ABA6] mt-1 leading-relaxed">
                Claim this private console once. Public registration locks permanently after setup.
              </p>
            </>
          ) : (
            <>
              <h2 className="font-display text-base font-bold text-[#F4F6F5]">
                Owner Sign In
              </h2>
              <p className="text-sm text-[#A1ABA6] mt-1">
                Single-owner access locked
                {status.ownerEmailMasked ? ` · ${status.ownerEmailMasked}` : ''}.
              </p>
            </>
          )}
        </div>

        {error && (
          <StatusNotice type="err" text={error} onDismiss={() => setError(null)} />
        )}

        {!status.initialized ? (
          <form onSubmit={handleBootstrapSubmit} className="space-y-4">
            <div>
              <label htmlFor="owner-name" className={uiTokens.label}>
                Owner Display Name
              </label>
              <input
                id="owner-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className={uiTokens.input}
              />
            </div>

            <div>
              <label htmlFor="owner-email" className={uiTokens.label}>
                Owner Email
              </label>
              <input
                id="owner-email"
                type="email"
                required
                placeholder="owner@domain.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={uiTokens.input}
              />
            </div>

            <div>
              <label htmlFor="owner-password" className={uiTokens.label}>
                Master Password (min 10 characters)
              </label>
              <input
                id="owner-password"
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={uiTokens.input}
              />
            </div>

            <div>
              <label htmlFor="owner-confirm" className={uiTokens.label}>
                Confirm Password
              </label>
              <input
                id="owner-confirm"
                type="password"
                required
                minLength={10}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={uiTokens.input}
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className={`${uiTokens.btnPrimary} w-full`}
            >
              <KeyRound className="w-4 h-4" />
              <span>{submitting ? 'Initializing...' : 'Initialize Owner Account'}</span>
            </button>
          </form>
        ) : (
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-email" className={uiTokens.label}>
                Owner Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                placeholder="owner@domain.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={uiTokens.input}
              />
            </div>

            <div>
              <label htmlFor="login-password" className={uiTokens.label}>
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={uiTokens.input}
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className={`${uiTokens.btnPrimary} w-full`}
            >
              <Lock className="w-4 h-4" />
              <span>{submitting ? 'Verifying...' : 'Sign In'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        )}

        <div className="pt-4 border-t border-white/[0.08]">
          <button
            type="button"
            disabled={submitting}
            onClick={handleGoogleSignIn}
            className={`${uiTokens.btnSecondary} w-full`}
          >
            <span>
              {status.initialized
                ? 'Sign In with Google'
                : 'Claim Ownership with Google'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
