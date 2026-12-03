import React, { useCallback, useEffect, useState } from 'react';
import { Play, Loader2, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';
import { api } from '../api/client';
import {
  AgentTaskRecord,
  DevelopmentLogRecord,
  ProjectRecord,
} from '../types';
import { PIPELINE_STAGES, computeProjectProgress } from '../shared/pipeline';
import {
  EmptyState,
  MetricTile,
  PageHeader,
  ProjectPicker,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface DevelopmentCenterViewProps {
  projects: ProjectRecord[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  onRefreshProjects: () => Promise<void>;
  onCreateProject: () => void;
}

export const DevelopmentCenterView: React.FC<DevelopmentCenterViewProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onRefreshProjects,
  onCreateProject,
}) => {
  const activeId = selectedProjectId ?? projects[0]?.id ?? null;
  const [detail, setDetail] = useState<{
    project: ProjectRecord;
    pipelineRunning: boolean;
    tasks: AgentTaskRecord[];
    logs: DevelopmentLogRecord[];
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const loadDetail = useCallback(async (id: number) => {
    setLoading(true);
    try {
      const res = await api.request<{
        project: ProjectRecord;
        pipelineRunning: boolean;
        tasks: AgentTaskRecord[];
        logs: DevelopmentLogRecord[];
      }>(`/api/projects/${id}`);
      setDetail(res);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to load pipeline telemetry.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeId) {
      loadDetail(activeId);
    } else {
      setDetail(null);
    }
  }, [activeId, loadDetail]);

  useEffect(() => {
    if (!detail?.pipelineRunning || !activeId) return;
    const timer = setInterval(() => {
      loadDetail(activeId);
      onRefreshProjects();
    }, 2500);
    return () => clearInterval(timer);
  }, [detail?.pipelineRunning, activeId, loadDetail, onRefreshProjects]);

  const handleRunPipeline = async () => {
    if (!detail) return;
    setFeedback(null);
    try {
      await api.request(`/api/projects/${detail.project.id}/run-pipeline`, {
        method: 'POST',
      });
      await loadDetail(detail.project.id);
      setFeedback({
        type: 'ok',
        text: 'Autonomous 11-stage engineering pipeline launched. Monitoring live agent execution.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to start pipeline.',
      });
    }
  };

  const progress = detail
    ? computeProjectProgress(detail.project.stagesState || {})
    : { completedCount: 0, totalCount: 11, percent: 0 };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Development Center"
        subtitle="Autonomous 11-stage orchestration engine coordinating architecture, frontend, backend, database, testing, and verification."
        actions={
          <>
            {projects.length > 0 && (
              <ProjectPicker
                id="dev-center-project"
                projects={projects}
                selectedId={activeId}
                onChange={onSelectProject}
                className="w-full sm:w-64"
              />
            )}
            {detail && (
              <button
                type="button"
                disabled={detail.pipelineRunning}
                onClick={handleRunPipeline}
                className={uiTokens.btnPrimary}
              >
                {detail.pipelineRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                <span>
                  {detail.pipelineRunning
                    ? 'Pipeline Running...'
                    : 'Run 11-Stage Pipeline'}
                </span>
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

      {!detail && !loading && (
        <EmptyState
          title="No Project Selected"
          description="Create a software project first so the orchestrator can plan and execute its 11-stage pipeline."
          actionLabel="Create Project"
          onAction={onCreateProject}
        />
      )}

      {detail && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <MetricTile
              label="Pipeline Progress"
              value={`${progress.percent}%`}
              detail={`${progress.completedCount} of ${progress.totalCount} stages verified`}
              tone="emerald"
            />
            <MetricTile
              label="Current Status"
              value={detail.pipelineRunning ? 'Running' : detail.project.status}
              detail={detail.project.category}
            />
            <MetricTile
              label="Agent Tasks"
              value={detail.tasks.length}
              detail={`${detail.tasks.filter((t) => t.status === 'completed').length} completed`}
            />
            <MetricTile
              label="Audit Events"
              value={detail.logs.length}
              detail={`${detail.logs.filter((l) => l.level === 'error').length} errors logged`}
              tone={
                detail.logs.some((l) => l.level === 'error')
                  ? 'danger'
                  : 'default'
              }
            />
          </div>

          {/* 11-Stage Orchestration Sequence */}
          <SurfaceCard noPadding>
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                11-Stage Autonomous Pipeline
              </h3>
              <span className="font-mono text-xs tabular-nums text-emerald-400">
                {progress.completedCount}/{progress.totalCount} verified
              </span>
            </div>
            <div className="divide-y divide-white/[0.06]">
              {PIPELINE_STAGES.map((stage) => {
                const st = detail.project.stagesState?.[stage.key] ?? {
                  status: 'pending',
                  verified: false,
                };
                const isVerified = st.status === 'completed' && st.verified;
                return (
                  <div
                    key={stage.key}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="font-display text-sm font-bold text-[#F4F6F5] flex items-center gap-2.5">
                        <span className="font-mono text-xs text-[#717B76] tabular-nums">
                          {String(stage.number).padStart(2, '0')}.
                        </span>
                        <span>{stage.title}</span>
                      </div>
                      <p className="text-xs text-[#A1ABA6] leading-relaxed">
                        {st.summary || stage.description}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 text-xs font-mono">
                      <span className="text-[#717B76]">{stage.primaryAgent}</span>
                      <span
                        className={`inline-flex items-center gap-1.5 font-semibold ${
                          isVerified
                            ? 'text-emerald-400'
                            : st.status === 'running'
                              ? 'text-amber-300'
                              : st.status === 'failed'
                                ? 'text-red-400'
                                : 'text-[#717B76]'
                        }`}
                      >
                        {isVerified ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : st.status === 'failed' ? (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        <span>{isVerified ? 'verified' : st.status}</span>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </SurfaceCard>

          {/* Task Queue & Live Logs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <SurfaceCard noPadding>
              <div className="px-5 py-4 border-b border-white/[0.08]">
                <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                  Agent Task Assignments
                </h3>
              </div>
              <div className="divide-y divide-white/[0.06] max-h-[440px] overflow-y-auto">
                {detail.tasks.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#A1ABA6]">
                    No tasks queued yet. Launch the pipeline above to dispatch agents.
                  </div>
                ) : (
                  detail.tasks.map((t) => (
                    <div key={t.id} className="px-5 py-3.5 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display font-bold text-[#F4F6F5]">
                          {t.title}
                        </span>
                        <span
                          className={`font-mono font-semibold ${
                            t.status === 'completed'
                              ? 'text-emerald-400'
                              : t.status === 'failed'
                                ? 'text-red-400'
                                : 'text-amber-300'
                          }`}
                        >
                          {t.status}
                        </span>
                      </div>
                      <div className="text-[#A1ABA6] font-mono flex flex-wrap items-center gap-x-2">
                        <span>
                          Stage {t.stageNumber} · {t.agentCode} · {t.providerSlug}/
                          {t.modelUsed} · {t.tokensUsed.toLocaleString()} tok
                        </span>
                        {t.durationMs ? (
                          <span>· {(t.durationMs / 1000).toFixed(1)}s</span>
                        ) : null}
                        {t.dependsOnTaskId ? (
                          <span className="text-emerald-400/90">
                            · after task #{t.dependsOnTaskId}
                          </span>
                        ) : null}
                      </div>
                      {t.errorMessage && (
                        <p className="text-red-300 font-mono mt-1">
                          {t.errorMessage}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </SurfaceCard>

            <SurfaceCard noPadding>
              <div className="px-5 py-4 border-b border-white/[0.08]">
                <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                  Development & Orchestrator Logs
                </h3>
              </div>
              <div className="divide-y divide-white/[0.06] max-h-[440px] overflow-y-auto">
                {detail.logs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#A1ABA6]">
                    No pipeline logs recorded yet.
                  </div>
                ) : (
                  detail.logs.map((log) => (
                    <div key={log.id} className="px-5 py-3.5 text-xs space-y-1">
                      <div className="flex items-center justify-between text-[#A1ABA6]">
                        <span
                          className={
                            log.level === 'error'
                              ? 'text-red-400 font-display font-bold'
                              : log.level === 'success'
                                ? 'text-emerald-400 font-display font-bold'
                                : 'text-[#F4F6F5] font-display font-semibold'
                          }
                        >
                          {log.stage}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-[#717B76]">
                          {new Date(log.createdAt).toLocaleTimeString()}
                        </span>
                      </div>
                      <p className="text-[#CBD5D0] leading-relaxed">
                        {log.message}
                      </p>
                      {log.details && (
                        <pre className="text-[11px] font-mono text-[#A1ABA6] whitespace-pre-wrap mt-1">
                          {log.details}
                        </pre>
                      )}
                    </div>
                  ))
                )}
              </div>
            </SurfaceCard>
          </div>
        </>
      )}
    </div>
  );
};
