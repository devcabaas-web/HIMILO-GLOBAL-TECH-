import React, { useCallback, useEffect, useState } from 'react';
import { Terminal, Shield, CheckCircle2, Play } from 'lucide-react';
import { api } from '../api/client';
import {
  ExecutionRunRecord,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';
import {
  EmptyState,
  MetricTile,
  PageHeader,
  ProjectPicker,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface TestingCenterViewProps {
  projects: ProjectRecord[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  onCreateProject: () => void;
}

export const TestingCenterView: React.FC<TestingCenterViewProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onCreateProject,
}) => {
  const activeId = selectedProjectId ?? projects[0]?.id ?? null;
  const [files, setFiles] = useState<ProjectFileRecord[]>([]);
  const [executions, setExecutions] = useState<ExecutionRunRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const loadData = useCallback(async (id: number) => {
    setLoading(true);
    try {
      const res = await api.request<{
        files: ProjectFileRecord[];
        executions: ExecutionRunRecord[];
      }>(`/api/projects/${id}`);
      setFiles(res.files);
      setExecutions(res.executions);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error ? err.message : 'Failed to load test runs.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeId) {
      loadData(activeId);
    } else {
      setFiles([]);
      setExecutions([]);
    }
  }, [activeId, loadData]);

  const handleRunSandbox = async (
    runType: 'sandbox_test' | 'build' | 'security_scan',
  ) => {
    if (!activeId) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.request<{
        execution: { status: string; testsPassed: number; testsFailed: number };
      }>(`/api/projects/${activeId}/sandbox`, {
        method: 'POST',
        body: JSON.stringify({ runType }),
      });
      await loadData(activeId);
      setFeedback({
        type: res.execution.status === 'passed' ? 'ok' : 'err',
        text: `Sandbox ${runType} ${res.execution.status}: ${res.execution.testsPassed} passed, ${res.execution.testsFailed} failed.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Sandbox execution failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const passedRuns = executions.filter((r) => r.status === 'passed').length;
  const failedRuns = executions.filter((r) => r.status === 'failed').length;
  const totalAssertionsPassed = executions.reduce(
    (sum, r) => sum + r.testsPassed,
    0,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Testing Center"
        subtitle="Execute automated sandbox test suites, TypeScript/bundle syntax verification, and security audits in an isolated runtime environment."
        actions={
          projects.length > 0 ? (
            <ProjectPicker
              id="testing-center-project"
              projects={projects}
              selectedId={activeId}
              onChange={onSelectProject}
              className="w-full sm:w-64"
            />
          ) : undefined
        }
      />

      {feedback && (
        <StatusNotice
          type={feedback.type}
          text={feedback.text}
          onDismiss={() => setFeedback(null)}
        />
      )}

      {!activeId && !loading ? (
        <EmptyState
          title="No Project Selected"
          description="Create a software project and generate code to run automated sandbox tests and security scans."
          actionLabel="Create Project"
          onAction={onCreateProject}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <MetricTile
              label="Total Sandbox Runs"
              value={executions.length}
              detail={`${files.length} source files indexed`}
            />
            <MetricTile
              label="Passed Runs"
              value={passedRuns}
              tone="emerald"
            />
            <MetricTile
              label="Failed Runs"
              value={failedRuns}
              tone={failedRuns > 0 ? 'danger' : 'default'}
            />
            <MetricTile
              label="Assertions Verified"
              value={totalAssertionsPassed}
              detail="Isolated 15s sandbox cap"
            />
          </div>

          <SurfaceCard className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                Isolated Execution Controls
              </h3>
              <p className="text-xs text-[#A1ABA6] leading-relaxed">
                Runs generated application files in a path-confined temporary directory with stripped environment variables.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 shrink-0">
              <button
                type="button"
                disabled={busy || files.length === 0}
                onClick={() => handleRunSandbox('sandbox_test')}
                className={uiTokens.btnPrimary}
              >
                <Play className="w-4 h-4" />
                <span>Run Automated Tests</span>
              </button>
              <button
                type="button"
                disabled={busy || files.length === 0}
                onClick={() => handleRunSandbox('build')}
                className={uiTokens.btnSecondary}
              >
                <Terminal className="w-4 h-4 text-emerald-400" />
                <span>Syntax &amp; Bundle Check</span>
              </button>
              <button
                type="button"
                disabled={busy || files.length === 0}
                onClick={() => handleRunSandbox('security_scan')}
                className={uiTokens.btnSecondary}
              >
                <Shield className="w-4 h-4 text-emerald-400" />
                <span>Security Scan</span>
              </button>
            </div>
          </SurfaceCard>

          {executions.length === 0 ? (
            <EmptyState
              title="No Sandbox Executions Recorded"
              description={
                files.length === 0
                  ? 'Generate or add source code files first before launching automated tests.'
                  : 'Trigger Automated Tests, Syntax Check, or Security Scan above to verify your build.'
              }
            />
          ) : (
            <div className="space-y-4">
              {executions.map((run) => (
                <SurfaceCard key={run.id} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="font-mono text-[#F4F6F5] font-medium">
                      {run.runType} · {run.command}
                    </div>
                    <div className="flex items-center gap-3 font-mono tabular-nums">
                      <span className="text-[#A1ABA6]">
                        {run.testsPassed} pass / {run.testsFailed} fail
                      </span>
                      <span className="text-[#717B76]">
                        {run.durationMs ?? 0}ms
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          run.status === 'passed'
                            ? 'text-emerald-400'
                            : 'text-red-400'
                        }`}
                      >
                        {run.status === 'passed' && (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        {run.status} (exit {run.exitCode ?? '?'})
                      </span>
                    </div>
                  </div>
                  {(run.stdout || run.stderr) && (
                    <pre className="p-3.5 rounded-xl bg-[#050807] border border-white/[0.08] text-xs font-mono text-[#CBD5D0] overflow-x-auto max-h-72 whitespace-pre-wrap">
                      {[run.stdout, run.stderr].filter(Boolean).join('\n')}
                    </pre>
                  )}
                </SurfaceCard>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};
