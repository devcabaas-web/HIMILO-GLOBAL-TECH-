import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api/client';
import { ProjectDeploymentRecord, ProjectRecord } from '../types';
import {
  EmptyState,
  MetricTile,
  PageHeader,
  ProjectPicker,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface PublishingCenterViewProps {
  projects: ProjectRecord[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  onCreateProject: () => void;
}

interface PrePublishCheckItem {
  key: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  required: boolean;
}

interface PrePublishValidationReport {
  projectId: number;
  projectName: string;
  canPublish: boolean;
  checks: PrePublishCheckItem[];
  fileCount: number;
  latestSandboxTest: string | null;
  latestSecurityScan: string | null;
}

export const PublishingCenterView: React.FC<PublishingCenterViewProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onCreateProject,
}) => {
  const activeId = selectedProjectId ?? projects[0]?.id ?? null;
  const activeProject = projects.find((p) => p.id === activeId) ?? null;

  const [preflight, setPreflight] = useState<PrePublishValidationReport | null>(
    null,
  );
  const [deployments, setDeployments] = useState<ProjectDeploymentRecord[]>([]);
  const [releaseNotes, setReleaseNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [actionId, setActionId] = useState<number | null>(null);
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const loadPublishingData = useCallback(async (projectId: number) => {
    setLoading(true);
    try {
      const [preRes, depRes] = await Promise.all([
        api.request<{ preflight: PrePublishValidationReport }>(
          `/api/projects/${projectId}/publish/preflight`,
        ),
        api.request<{ deployments: ProjectDeploymentRecord[] }>(
          `/api/projects/${projectId}/deployments`,
        ),
      ]);
      setPreflight(preRes.preflight);
      setDeployments(depRes.deployments);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to load publishing telemetry.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeId) {
      loadPublishingData(activeId);
    } else {
      setPreflight(null);
      setDeployments([]);
    }
  }, [activeId, loadPublishingData]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId) return;
    setPublishing(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/projects/${activeId}/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(api.getToken()
            ? { Authorization: `Bearer ${api.getToken()}` }
            : {}),
        },
        body: JSON.stringify({ notes: releaseNotes.trim() || undefined }),
      });
      const data = (await res.json()) as {
        deployment?: ProjectDeploymentRecord;
        error?: string;
      };
      if (data.deployment) {
        setExpandedLogId(data.deployment.id);
        if (data.deployment.status === 'live') {
          setFeedback({
            type: 'ok',
            text: `Published v${data.deployment.version} live and verified HTTP health check.`,
          });
          setReleaseNotes('');
        } else {
          setFeedback({
            type: 'err',
            text:
              data.deployment.errorMessage ||
              'Production publish failed verification. See build logs below.',
          });
        }
      } else {
        throw new Error(data.error || 'Publish failed.');
      }
      await loadPublishingData(activeId);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Publish execution failed.',
      });
    } finally {
      setPublishing(false);
    }
  };

  const handleHealthCheck = async (depId: number) => {
    if (!activeId) return;
    setActionId(depId);
    setFeedback(null);
    try {
      const res = await api.request<{
        deployment: ProjectDeploymentRecord;
        probe: { ok: boolean; httpStatus: number; latencyMs: number; detail: string };
      }>(`/api/projects/${activeId}/deployments/${depId}/health`, {
        method: 'POST',
      });
      setFeedback({
        type: res.probe.ok ? 'ok' : 'err',
        text: `Health Check: HTTP ${res.probe.httpStatus} (${res.probe.latencyMs}ms) — ${res.probe.detail}`,
      });
      await loadPublishingData(activeId);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Health probe failed.',
      });
    } finally {
      setActionId(null);
    }
  };

  const handleRollback = async (depId: number) => {
    if (!activeId) return;
    setActionId(depId);
    setFeedback(null);
    try {
      const res = await api.request<{ deployment: ProjectDeploymentRecord }>(
        `/api/projects/${activeId}/deployments/${depId}/rollback`,
        { method: 'POST' },
      );
      setFeedback({
        type: 'ok',
        text: `Rolled back live route to verified deployment v${res.deployment.version}.`,
      });
      await loadPublishingData(activeId);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Rollback failed.',
      });
    } finally {
      setActionId(null);
    }
  };

  const handleRetry = async (depId: number) => {
    if (!activeId) return;
    setActionId(depId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/projects/${activeId}/deployments/${depId}/retry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(api.getToken()
            ? { Authorization: `Bearer ${api.getToken()}` }
            : {}),
        },
      });
      const data = (await res.json()) as {
        deployment?: ProjectDeploymentRecord;
        error?: string;
      };
      if (data.deployment?.status === 'live') {
        setFeedback({
          type: 'ok',
          text: `Retry succeeded: v${data.deployment.version} is live.`,
        });
      } else {
        setFeedback({
          type: 'err',
          text:
            data.deployment?.errorMessage ||
            data.error ||
            'Retry publish did not pass verification.',
        });
      }
      await loadPublishingData(activeId);
    } finally {
      setActionId(null);
    }
  };

  const liveDeployment = deployments.find((d) => d.status === 'live') ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Publishing Center"
        subtitle="Validate database, environment, security scans, and production bundles; deploy live endpoints; verify HTTP health; or roll back releases."
        actions={
          <>
            {projects.length > 0 && (
              <ProjectPicker
                id="publish-project-select"
                projects={projects}
                selectedId={activeId}
                onChange={onSelectProject}
                className="w-full sm:w-64"
              />
            )}
            {activeProject && (
              <button
                type="button"
                disabled={loading}
                onClick={() => loadPublishingData(activeProject.id)}
                className={uiTokens.btnSecondary}
              >
                <RefreshCw className="w-4 h-4 text-emerald-400" />
                <span>Re-run Preflight</span>
              </button>
            )}
          </>
        }
      />

      {feedback && (
        <StatusNotice
          type={feedback.type}
          text={feedback.text}
          onDismiss={() => setFeedback(null)}
        />
      )}

      {!activeProject ? (
        <EmptyState
          title="No Project Selected"
          description="Select or create a software project to validate pre-publish readiness and publish a production release."
          actionLabel="Create Project"
          onAction={onCreateProject}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <MetricTile
              label="Active Release"
              value={liveDeployment ? `v${liveDeployment.version}` : 'None'}
              detail={liveDeployment?.deploySlug || 'Not published yet'}
              tone={liveDeployment ? 'emerald' : 'default'}
            />
            <MetricTile
              label="Health Status"
              value={liveDeployment?.healthStatus ?? 'pending'}
              detail={
                liveDeployment?.deployedAt
                  ? `Deployed ${new Date(liveDeployment.deployedAt).toLocaleTimeString()}`
                  : 'Pending publish'
              }
              tone={
                liveDeployment?.healthStatus === 'healthy'
                  ? 'emerald'
                  : liveDeployment?.healthStatus === 'unhealthy'
                    ? 'danger'
                    : 'default'
              }
            />
            <MetricTile
              label="Preflight Gate"
              value={preflight ? (preflight.canPublish ? 'Ready' : 'Blocked') : '—'}
              detail={`${preflight?.fileCount ?? 0} source artifacts`}
              tone={preflight?.canPublish ? 'emerald' : 'danger'}
            />
            <MetricTile
              label="Total Releases"
              value={deployments.length}
              detail={`${deployments.filter((d) => d.status === 'failed').length} failed attempts`}
            />
          </div>

          {liveDeployment && liveDeployment.productionUrl && (
            <SurfaceCard className="border-emerald-500/30 bg-emerald-950/15 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 font-display text-sm font-bold text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Live Production Endpoint (v{liveDeployment.version})
                  </span>
                </div>
                <div className="font-mono text-xs text-[#CBD5D0] truncate">
                  {liveDeployment.productionUrl}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={actionId === liveDeployment.id}
                  onClick={() => handleHealthCheck(liveDeployment.id)}
                  className={uiTokens.btnSecondary}
                >
                  <Activity className="w-4 h-4 text-emerald-400" />
                  <span>Verify Health</span>
                </button>
                <a
                  href={`/published/${liveDeployment.deploySlug}/`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={uiTokens.btnPrimary}
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Open Live App</span>
                </a>
              </div>
            </SurfaceCard>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Pre-Publish Validation Matrix */}
            <SurfaceCard noPadding className="lg:col-span-7">
              <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                    Pre-Publish Validation Checks
                  </h3>
                </div>
                {preflight && (
                  <span
                    className={`font-mono text-xs font-semibold ${
                      preflight.canPublish ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {preflight.canPublish ? 'READY TO PUBLISH' : 'BLOCKED'}
                  </span>
                )}
              </div>

              {!preflight ? (
                <div className="p-6 text-xs text-[#717B76]">
                  Running pre-publish checks...
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {preflight.checks.map((chk) => (
                    <div
                      key={chk.key}
                      className="px-5 py-3.5 flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-display font-bold text-[#F4F6F5]">
                          {chk.label}
                        </div>
                        <p className="text-[#A1ABA6] leading-relaxed">
                          {chk.detail}
                        </p>
                      </div>
                      <span
                        className={`font-mono font-semibold uppercase shrink-0 ${
                          chk.status === 'pass'
                            ? 'text-emerald-400'
                            : chk.status === 'warn'
                              ? 'text-amber-400'
                              : 'text-red-400'
                        }`}
                      >
                        {chk.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>

            {/* Production Build & Publish Trigger */}
            <form
              onSubmit={handlePublish}
              className="lg:col-span-5 himilo-surface rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Rocket className="w-4 h-4 text-emerald-400" />
                <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                  Production Build &amp; Deploy
                </h3>
              </div>
              <p className="text-xs text-[#A1ABA6] leading-relaxed">
                Runs static security verification, executes TypeScript build checks, compiles production assets via esbuild, activates the live deployment route, and verifies HTTP health automatically.
              </p>

              <div>
                <label htmlFor="publish-notes" className={uiTokens.label}>
                  Release Notes (optional)
                </label>
                <input
                  id="publish-notes"
                  type="text"
                  value={releaseNotes}
                  onChange={(e) => setReleaseNotes(e.target.value)}
                  placeholder="Initial production build & health check"
                  className={uiTokens.input}
                />
              </div>

              <button
                type="submit"
                disabled={publishing || (preflight ? !preflight.canPublish : false)}
                className={`${uiTokens.btnPrimary} w-full`}
              >
                {publishing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Rocket className="w-4 h-4" />
                )}
                <span>
                  {publishing
                    ? 'Building & Verifying Deployment...'
                    : 'Run Production Build & Publish'}
                </span>
              </button>
            </form>
          </div>

          {/* Deployment History, Logs, Retry & Rollback */}
          <SurfaceCard noPadding>
            <div className="px-5 py-4 border-b border-white/[0.08]">
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                Deployment History &amp; Rollback Control
              </h3>
            </div>

            {deployments.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#A1ABA6]">
                No production deployments executed for this project yet.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {deployments.map((dep) => {
                  const isExpanded = expandedLogId === dep.id;
                  return (
                    <div key={dep.id} className="p-5 space-y-3 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-display text-sm font-bold text-[#F4F6F5]">
                              Release v{dep.version}
                            </span>
                            <span
                              className={`font-mono font-semibold ${
                                dep.status === 'live'
                                  ? 'text-emerald-400'
                                  : dep.status === 'failed'
                                    ? 'text-red-400'
                                    : 'text-[#A1ABA6]'
                              }`}
                            >
                              {dep.status}
                            </span>
                            <span className="font-mono text-[#717B76]">
                              health: {dep.healthStatus}
                            </span>
                          </div>
                          <div className="text-[#A1ABA6] truncate">
                            {dep.deploySlug} ·{' '}
                            {new Date(dep.createdAt).toLocaleString()}
                          </div>
                          {dep.errorMessage && (
                            <div className="flex items-start gap-1.5 text-red-300 font-mono">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              <span>{dep.errorMessage}</span>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedLogId(isExpanded ? null : dep.id)
                            }
                            className={uiTokens.btnCompact}
                          >
                            <span>{isExpanded ? 'Hide Logs' : 'Build Logs'}</span>
                          </button>

                          {dep.status === 'failed' && (
                            <button
                              type="button"
                              disabled={actionId === dep.id}
                              onClick={() => handleRetry(dep.id)}
                              className={uiTokens.btnCompact}
                            >
                              <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Retry</span>
                            </button>
                          )}

                          {dep.bundleDir && dep.status !== 'live' && dep.status !== 'failed' && (
                            <button
                              type="button"
                              disabled={actionId === dep.id}
                              onClick={() => handleRollback(dep.id)}
                              className={uiTokens.btnCompact}
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Rollback</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && (
                        <pre className="p-4 rounded-xl bg-[#040605] border border-white/[0.08] font-mono text-[11px] text-[#CBD5D0] whitespace-pre-wrap max-h-60 overflow-y-auto">
                          {dep.buildLogs || 'No build logs recorded.'}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </SurfaceCard>
        </>
      )}
    </div>
  );
};
