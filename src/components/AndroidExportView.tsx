import React, { useCallback, useEffect, useState } from 'react';
import {
  Smartphone,
  Download,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Package,
  ShieldCheck,
  GitBranch,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api/client';
import {
  AndroidInfraStatus,
  AndroidWorkflowRun,
  BuildArtifactRecord,
  ProjectRecord,
  SystemEnvStatus,
} from '../types';
import {
  EmptyState,
  PageHeader,
  ProjectPicker,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface AndroidExportViewProps {
  projects: ProjectRecord[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  onRefreshProjects: () => Promise<void>;
}

export const AndroidExportView: React.FC<AndroidExportViewProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onRefreshProjects,
}) => {
  const activeProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;

  const [packageName, setPackageName] = useState('com.devcabaas.himiloapp');
  const [githubRepo, setGithubRepo] = useState('');
  const [newRepoName, setNewRepoName] = useState('himilo-android-builds');
  const [minSdk, setMinSdk] = useState(26);
  const [targetSdk, setTargetSdk] = useState(35);
  const [envStatus, setEnvStatus] = useState<SystemEnvStatus | null>(null);
  const [infra, setInfra] = useState<AndroidInfraStatus | null>(null);
  const [artifacts, setArtifacts] = useState<BuildArtifactRecord[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<AndroidWorkflowRun[]>([]);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [repoBusy, setRepoBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadWorkflowRuns = useCallback(async (projectId: number) => {
    setLoadingRuns(true);
    setRunsError(null);
    try {
      const res = await api.request<{
        configured: boolean;
        repo: string | null;
        runs: AndroidWorkflowRun[];
        error?: string;
      }>(`/api/projects/${projectId}/android-runs`);
      setWorkflowRuns(res.runs);
      if (res.error) setRunsError(res.error);
    } catch (err) {
      setRunsError(
        err instanceof Error ? err.message : 'Unable to query GitHub workflow runs.',
      );
    } finally {
      setLoadingRuns(false);
    }
  }, []);

  const loadEnvAndInfra = useCallback(async (repoOverride?: string) => {
    try {
      const [envRes, statusRes] = await Promise.all([
        api.request<{ env: SystemEnvStatus }>('/api/system/env-status'),
        api.request<{ infra: AndroidInfraStatus }>(
          `/api/android/status?repo=${encodeURIComponent(repoOverride ?? '')}`,
        ),
      ]);
      setEnvStatus(envRes.env);
      setInfra(statusRes.infra);
    } catch {
      // ignore transient load failure
    }
  }, []);

  useEffect(() => {
    const repoOverride = activeProject?.androidConfig?.githubRepo ?? '';
    loadEnvAndInfra(repoOverride);
  }, [
    activeProject?.id,
    activeProject?.androidConfig?.githubRepo,
    loadEnvAndInfra,
  ]);

  useEffect(() => {
    if (!activeProject) return;
    const cfg = activeProject.androidConfig ?? {};
    setPackageName(
      cfg.packageName ||
        `com.devcabaas.${activeProject.name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'app'}`,
    );
    setGithubRepo(cfg.githubRepo || '');
    setMinSdk(cfg.minSdk ?? 26);
    setTargetSdk(cfg.targetSdk ?? 35);

    const loadArtifacts = async () => {
      try {
        const detail = await api.request<{ artifacts: BuildArtifactRecord[] }>(
          `/api/projects/${activeProject.id}`,
        );
        setArtifacts(detail.artifacts);
      } catch {
        // ignore initial load hiccup
      }
    };
    loadArtifacts();
    loadWorkflowRuns(activeProject.id);
  }, [activeProject?.id, loadWorkflowRuns]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (!origin.endsWith('.run.app') && !origin.includes('localhost')) {
        return;
      }
      if (event.data?.type === 'GITHUB_OAUTH_SUCCESS') {
        setOauthBusy(false);
        setError(null);
        setNotice('GitHub account connected and encrypted on server.');
        loadEnvAndInfra(githubRepo);
      } else if (event.data?.type === 'GITHUB_OAUTH_ERROR') {
        setOauthBusy(false);
        setError(String(event.data?.error || 'GitHub authorization failed.'));
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [githubRepo, loadEnvAndInfra]);

  const handleConnectGitHub = async () => {
    setOauthBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { url } = await api.request<{ url: string }>(
        '/api/android/github/oauth-url',
      );
      const authWindow = window.open(
        url,
        'github_oauth_popup',
        'width=600,height=700',
      );
      if (!authWindow) {
        setOauthBusy(false);
        setError(
          'Please allow popups for this site to connect your GitHub account.',
        );
      }
    } catch (err) {
      setOauthBusy(false);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to start GitHub OAuth flow.',
      );
    }
  };

  const handleCreateGitHubRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    setRepoBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.request<{ fullName: string; url: string }>(
        '/api/android/github/create-repo',
        {
          method: 'POST',
          body: JSON.stringify({
            repoName: newRepoName,
            projectId: activeProject?.id,
          }),
        },
      );
      setGithubRepo(res.fullName);
      await loadEnvAndInfra(res.fullName);
      if (activeProject) {
        await onRefreshProjects();
      }
      setNotice(
        `Created private repository ${res.fullName} and linked it for Android CI.`,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to create GitHub repository.',
      );
    } finally {
      setRepoBusy(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setError(null);
    setNotice(null);
    try {
      await api.request(`/api/projects/${activeProject.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          androidConfig: { packageName, minSdk, targetSdk, githubRepo },
        }),
      });
      await loadEnvAndInfra(githubRepo);
      await onRefreshProjects();
      setNotice('Android configuration saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save config.');
    }
  };

  const handleBuild = async (format: 'apk' | 'aab') => {
    if (!activeProject) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.request(`/api/projects/${activeProject.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          androidConfig: { packageName, minSdk, targetSdk, githubRepo },
        }),
      });
      const res = await api.request<{
        gradleGenerated: boolean;
        cloudBuildTriggered: boolean;
        runUrl?: string;
        infra: AndroidInfraStatus;
      }>(`/api/projects/${activeProject.id}/android-build`, {
        method: 'POST',
        body: JSON.stringify({ format }),
      });
      setInfra(res.infra);
      const detail = await api.request<{ artifacts: BuildArtifactRecord[] }>(
        `/api/projects/${activeProject.id}`,
      );
      setArtifacts(detail.artifacts);
      await loadWorkflowRuns(activeProject.id);
      if (res.cloudBuildTriggered) {
        setNotice(
          `Android Gradle project generated and cloud ${format.toUpperCase()} build dispatched to GitHub Actions.`,
        );
      } else {
        setNotice(
          `Android Gradle & Kotlin project prepared and ready to download as ZIP. Cloud ${format.toUpperCase()} runner requires configuration below.`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Android build failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCloudArtifact = async (
    artifactId: number,
    artifactName: string,
  ) => {
    if (!activeProject) return;
    try {
      await api.downloadBlob(
        `/api/projects/${activeProject.id}/android-artifacts/${artifactId}/download`,
        `${artifactName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}.zip`,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to download cloud APK/AAB artifact.',
      );
    }
  };

  const handleDownloadSourceZip = async () => {
    if (!activeProject) return;
    try {
      await api.downloadBlob(
        `/api/projects/${activeProject.id}/export-zip`,
        `${activeProject.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-source.zip`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Source ZIP download failed.',
      );
    }
  };

  const handleDownloadAndroidZip = async () => {
    if (!activeProject) return;
    try {
      await api.downloadBlob(
        `/api/projects/${activeProject.id}/android-zip`,
        `${activeProject.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-android-gradle.zip`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Android ZIP download failed.',
      );
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Android Build Center"
        subtitle="Configure Gradle & Kotlin Jetpack Compose targets, provision private GitHub Actions CI runners, and export verified APK/AAB source packages."
        actions={
          projects.length > 0 ? (
            <ProjectPicker
              id="android-proj-select"
              projects={projects}
              selectedId={activeProject?.id ?? null}
              onChange={onSelectProject}
              className="w-full sm:w-64"
            />
          ) : undefined
        }
      />

      {/* Verified Environment & GitHub CI Readiness Panel */}
      <SurfaceCard className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="font-display text-sm font-bold text-[#F4F6F5]">
              Environment & GitHub CI Verification
            </h3>
          </div>
          <button
            type="button"
            onClick={() => loadEnvAndInfra(githubRepo)}
            className={uiTokens.btnCompact}
          >
            <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
            <span>Re-verify</span>
          </button>
        </div>

        {envStatus ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[#CBD5D0]">SESSION_SECRET</span>
                <span
                  className={
                    envStatus.sessionSigningOk
                      ? 'text-emerald-400 font-semibold'
                      : 'text-red-400 font-semibold'
                  }
                >
                  {envStatus.sessionSecretFromEnv
                    ? 'Persistent Env'
                    : envStatus.sessionSigningOk
                      ? 'Runtime CSPRNG'
                      : 'Error'}
                </span>
              </div>
              <p className="text-[11px] text-[#717B76]">
                {envStatus.sessionSecretFromEnv
                  ? 'HMAC-SHA256 signing verified from persistent secret.'
                  : '256-bit runtime key active; set SESSION_SECRET in Secrets to persist sessions.'}
              </p>
            </div>

            <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[#CBD5D0]">CREDENTIAL_KEY</span>
                <span
                  className={
                    envStatus.credentialEncryptionOk
                      ? 'text-emerald-400 font-semibold'
                      : 'text-red-400 font-semibold'
                  }
                >
                  {envStatus.credentialKeyFromEnv
                    ? 'Persistent Env'
                    : envStatus.credentialEncryptionOk
                      ? 'Runtime AES-256'
                      : 'Error'}
                </span>
              </div>
              <p className="text-[11px] text-[#717B76]">
                {envStatus.credentialKeyFromEnv
                  ? 'AES-256-GCM encryption verified from persistent key.'
                  : 'AES-256-GCM active in memory; set CREDENTIAL_ENCRYPTION_KEY in Secrets.'}
              </p>
            </div>

            <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[#CBD5D0]">
                  GITHUB_ANDROID_TOKEN
                </span>
                <span
                  className={
                    infra?.authSource !== 'none'
                      ? 'text-emerald-400 font-semibold'
                      : 'text-amber-400 font-semibold'
                  }
                >
                  {infra?.authSource === 'env_token'
                    ? 'Secret Active'
                    : infra?.authSource === 'oauth'
                      ? `OAuth (@${infra.connectedAccount || 'connected'})`
                      : 'Missing Auth'}
                </span>
              </div>
              <p className="text-[11px] text-[#717B76]">
                {infra?.authSource !== 'none'
                  ? 'Authorized to create repos and trigger GitHub Actions.'
                  : 'Requires GITHUB_ANDROID_TOKEN or GitHub OAuth.'}
              </p>
            </div>

            <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[#CBD5D0]">
                  GITHUB_ANDROID_REPO
                </span>
                <span
                  className={
                    infra?.repoConfigured
                      ? 'text-emerald-400 font-semibold font-mono truncate max-w-[130px]'
                      : 'text-amber-400 font-semibold'
                  }
                >
                  {infra?.repoConfigured || 'Not Configured'}
                </span>
              </div>
              <p className="text-[11px] text-[#717B76]">
                {infra?.repoConfigured
                  ? 'Target repository configured for Android Gradle CI.'
                  : 'Link an owner/repo or create a private repo.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="text-xs text-[#717B76]">
            Verifying server environment...
          </div>
        )}

        {infra && (
          <div className="pt-3 border-t border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-4">
            {infra.authSource === 'none' ? (
              infra.oauthClientConfigured ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full">
                  <p className="text-xs text-[#CBD5D0]">
                    GitHub OAuth client is configured. Connect your GitHub account to enable private repo creation and Android APK/AAB builds.
                  </p>
                  <button
                    type="button"
                    disabled={oauthBusy}
                    onClick={handleConnectGitHub}
                    className={uiTokens.btnPrimary}
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>
                      {oauthBusy
                        ? 'Waiting for GitHub...'
                        : 'Connect GitHub Account'}
                    </span>
                  </button>
                </div>
              ) : (
                <p className="text-xs text-amber-200/90 leading-relaxed">
                  No authorized GitHub credentials exist in the server environment yet. Set{' '}
                  <span className="font-mono text-white">
                    GITHUB_ANDROID_TOKEN
                  </span>{' '}
                  &amp;{' '}
                  <span className="font-mono text-white">
                    GITHUB_ANDROID_REPO
                  </span>{' '}
                  (or{' '}
                  <span className="font-mono text-white">
                    GITHUB_OAUTH_CLIENT_ID
                  </span>{' '}
                  &amp;{' '}
                  <span className="font-mono text-white">
                    GITHUB_OAUTH_CLIENT_SECRET
                  </span>
                  ) in AI Studio Secrets.
                </p>
              )
            ) : (
              <form
                onSubmit={handleCreateGitHubRepo}
                className="flex flex-col sm:flex-row sm:items-center gap-3 w-full"
              >
                <div className="flex items-center gap-2 font-display text-xs font-semibold text-[#F4F6F5] shrink-0">
                  <GitBranch className="w-4 h-4 text-emerald-400" />
                  <span>Create Private Android CI Repo</span>
                </div>
                <input
                  type="text"
                  aria-label="New GitHub repository name"
                  value={newRepoName}
                  onChange={(e) => setNewRepoName(e.target.value)}
                  placeholder="himilo-android-builds"
                  className={`${uiTokens.inputCompact} font-mono flex-1`}
                />
                <button
                  type="submit"
                  disabled={repoBusy}
                  className={uiTokens.btnPrimary}
                >
                  {repoBusy ? 'Creating...' : 'Create GitHub Repo'}
                </button>
              </form>
            )}
          </div>
        )}
      </SurfaceCard>

      {notice && (
        <StatusNotice
          type="ok"
          text={notice}
          onDismiss={() => setNotice(null)}
        />
      )}
      {error && (
        <StatusNotice
          type="err"
          text={error}
          onDismiss={() => setError(null)}
        />
      )}

      {!activeProject ? (
        <EmptyState
          title="No Project Selected"
          description="Create a project in the Project Workspace first to prepare Android builds or export verified source packages."
        />
      ) : (
        <>
          {infra && !infra.githubConfigured && (
            <div className="bg-amber-950/25 border border-amber-500/30 rounded-2xl p-5 space-y-2">
              <div className="flex items-center gap-2 font-display text-amber-300 font-bold text-sm">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Cloud APK/AAB Runner Not Configured</span>
              </div>
              <p className="text-xs text-[#CBD5D0] leading-relaxed">
                You can generate and download the complete Android Gradle/Kotlin project ZIP right now. To compile binary APK/AAB packages via GitHub Actions, configure these missing items:
              </p>
              <ul className="list-disc list-inside text-xs text-amber-200/90 space-y-1">
                {infra.missingRequirements.map((req) => (
                  <li key={req}>{req}</li>
                ))}
              </ul>
            </div>
          )}

          {infra && infra.githubConfigured && (
            <div className="bg-emerald-950/30 border border-emerald-500/30 rounded-2xl p-4 flex items-center gap-3 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Cloud Android CI connected to{' '}
                <strong className="font-mono">{infra.repoConfigured}</strong>.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleSaveConfig}
              className="lg:col-span-6 himilo-surface rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                Gradle & Target Settings
              </h3>
              <div>
                <label htmlFor="android-pkg" className={uiTokens.label}>
                  Application Package Name
                </label>
                <input
                  id="android-pkg"
                  type="text"
                  value={packageName}
                  onChange={(e) => setPackageName(e.target.value)}
                  className={`${uiTokens.input} font-mono`}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="android-minsdk" className={uiTokens.label}>
                    Min SDK
                  </label>
                  <input
                    id="android-minsdk"
                    type="number"
                    value={minSdk}
                    onChange={(e) => setMinSdk(Number(e.target.value))}
                    className={`${uiTokens.input} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label
                    htmlFor="android-targetsdk"
                    className={uiTokens.label}
                  >
                    Target SDK
                  </label>
                  <input
                    id="android-targetsdk"
                    type="number"
                    value={targetSdk}
                    onChange={(e) => setTargetSdk(Number(e.target.value))}
                    className={`${uiTokens.input} font-mono tabular-nums`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="android-repo" className={uiTokens.label}>
                  GitHub Actions Repository (owner/repo)
                </label>
                <input
                  id="android-repo"
                  type="text"
                  placeholder="devcabaas/himilo-android-runner"
                  value={githubRepo}
                  onChange={(e) => setGithubRepo(e.target.value)}
                  className={`${uiTokens.input} font-mono`}
                />
              </div>

              <button
                type="submit"
                className={`${uiTokens.btnSecondary} w-full`}
              >
                Save Android Configuration
              </button>
            </form>

            <SurfaceCard className="lg:col-span-6 space-y-4">
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                Build & Export Actions
              </h3>
              <p className="text-xs text-[#A1ABA6] leading-relaxed">
                Generate Kotlin Jetpack Compose + Gradle configuration files, trigger cloud CI compilation when connected, or download verified source archives.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleBuild('apk')}
                  className={uiTokens.btnPrimary}
                >
                  <Smartphone className="w-4 h-4" />
                  <span>Prepare & Build APK</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleBuild('aab')}
                  className={uiTokens.btnSecondary}
                >
                  <Package className="w-4 h-4 text-emerald-400" />
                  <span>Prepare & Build AAB</span>
                </button>
              </div>

              <div className="pt-3 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handleDownloadAndroidZip}
                  className={uiTokens.btnSecondary}
                >
                  <Download className="w-4 h-4 text-emerald-400" />
                  <span>Download Android ZIP</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSourceZip}
                  className={uiTokens.btnSecondary}
                >
                  <Download className="w-4 h-4 text-emerald-400" />
                  <span>Download Full Source ZIP</span>
                </button>
              </div>
            </SurfaceCard>
          </div>

          <SurfaceCard noPadding>
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                GitHub Actions CI Runs &amp; APK/AAB Artifacts
              </h3>
              <button
                type="button"
                disabled={loadingRuns}
                onClick={() => activeProject && loadWorkflowRuns(activeProject.id)}
                className={uiTokens.btnCompact}
              >
                <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${loadingRuns ? 'animate-spin' : ''}`} />
                <span>Refresh Runs</span>
              </button>
            </div>
            {runsError ? (
              <div className="p-5 text-xs text-red-300 font-mono">{runsError}</div>
            ) : workflowRuns.length === 0 ? (
              <div className="p-6 text-xs text-[#A1ABA6]">
                {infra?.githubConfigured
                  ? 'No GitHub Actions workflow runs found yet on the configured repository.'
                  : 'Connect GitHub credentials and repository above to poll live APK/AAB workflow runs.'}
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {workflowRuns.map((run) => (
                  <div key={run.id} className="px-5 py-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-display font-bold text-[#F4F6F5]">
                        #{run.runNumber} · {run.name}
                      </div>
                      <div className="flex items-center gap-2 font-mono">
                        <span
                          className={
                            run.conclusion === 'success'
                              ? 'text-emerald-400 font-semibold'
                              : run.conclusion === 'failure'
                                ? 'text-red-400 font-semibold'
                                : 'text-amber-300'
                          }
                        >
                          {run.status}
                          {run.conclusion ? ` (${run.conclusion})` : ''}
                        </span>
                        {run.htmlUrl && (
                          <a
                            href={run.htmlUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-emerald-400 hover:underline inline-flex items-center gap-1"
                          >
                            <span>Logs</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>

                    {run.artifacts.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {run.artifacts.map((art) => (
                          <button
                            key={art.id}
                            type="button"
                            disabled={art.expired}
                            onClick={() =>
                              handleDownloadCloudArtifact(art.id, art.name)
                            }
                            className={uiTokens.btnCompact}
                          >
                            <Download className="w-3.5 h-3.5 text-emerald-400" />
                            <span>
                              {art.name} ({(art.sizeInBytes / (1024 * 1024)).toFixed(2)} MB)
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>

          <SurfaceCard noPadding>
            <div className="px-5 py-4 border-b border-white/[0.08]">
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                Build Artifacts &amp; History
              </h3>
            </div>
            {artifacts.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#A1ABA6]">
                No build artifacts generated for this project yet.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {artifacts.map((art) => (
                  <div
                    key={art.id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="font-display font-bold text-[#F4F6F5]">
                        {art.label}
                      </div>
                      <div className="text-[#A1ABA6] flex flex-wrap items-center gap-x-2">
                        <span className="font-mono">{art.artifactType}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            art.status === 'ready'
                              ? 'text-emerald-400 font-semibold'
                              : art.status === 'not_configured'
                                ? 'text-amber-400 font-semibold'
                                : art.status === 'failed'
                                  ? 'text-red-400 font-semibold'
                                  : 'text-[#CBD5D0]'
                          }
                        >
                          {art.status}
                        </span>
                        {art.fileSizeBytes && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {(art.fileSizeBytes / 1024).toFixed(1)} KB
                            </span>
                          </>
                        )}
                      </div>
                      {art.notes && (
                        <p className="text-[#A1ABA6] leading-relaxed">
                          {art.notes}
                        </p>
                      )}
                    </div>
                    {art.externalRunUrl && (
                      <a
                        href={art.externalRunUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={uiTokens.btnCompact}
                      >
                        <span>View CI Run</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>
        </>
      )}
    </div>
  );
};
