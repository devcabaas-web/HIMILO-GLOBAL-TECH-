import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  Monitor,
  RefreshCw,
  Smartphone,
  Tablet,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import { ProjectRecord } from '../types';
import {
  EmptyState,
  PageHeader,
  ProjectPicker,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface LivePreviewViewProps {
  projects: ProjectRecord[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  onCreateProject: () => void;
}

interface PreviewConsoleEvent {
  id: number;
  level: 'info' | 'log' | 'warn' | 'error';
  message: string;
  stack?: string;
  ts: string;
}

type ViewportPreset = 'desktop' | 'tablet' | 'mobile';

export const LivePreviewView: React.FC<LivePreviewViewProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onCreateProject,
}) => {
  const activeId = selectedProjectId ?? projects[0]?.id ?? null;
  const activeProject = projects.find((p) => p.id === activeId) ?? null;

  const [viewport, setViewport] = useState<ViewportPreset>('desktop');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{
    mode: string;
    entryFile: string | null;
    compileError: string | null;
    fileCount: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [consoleLogs, setConsoleLogs] = useState<PreviewConsoleEvent[]>([]);
  const [consoleFilter, setConsoleFilter] = useState<'all' | 'error'>('all');
  const [error, setError] = useState<string | null>(null);

  const buildAndLoadPreview = useCallback(async (projectId: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.request<{
        previewUrl: string;
        mode: string;
        entryFile: string | null;
        compileError: string | null;
        fileCount: number;
      }>(`/api/projects/${projectId}/preview-token`, { method: 'POST' });

      setPreviewUrl(res.previewUrl);
      setPreviewMeta({
        mode: res.mode,
        entryFile: res.entryFile,
        compileError: res.compileError,
        fileCount: res.fileCount,
      });
      setIframeKey((k) => k + 1);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to compile live preview.',
      );
      setPreviewUrl(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setConsoleLogs([]);
    if (activeId) {
      buildAndLoadPreview(activeId);
    } else {
      setPreviewUrl(null);
      setPreviewMeta(null);
    }
  }, [activeId, buildAndLoadPreview]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (
        !data ||
        typeof data !== 'object' ||
        data.source !== 'himilo-preview' ||
        data.projectId !== activeId
      ) {
        return;
      }
      setConsoleLogs((prev) =>
        [
          ...prev,
          {
            id: Date.now() + Math.random(),
            level: data.level || 'log',
            message: String(data.message || ''),
            stack: data.stack ? String(data.stack) : undefined,
            ts: data.ts || new Date().toISOString(),
          },
        ].slice(-100),
      );
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeId]);

  const filteredLogs =
    consoleFilter === 'error'
      ? consoleLogs.filter((l) => l.level === 'error')
      : consoleLogs;

  const errorCount = consoleLogs.filter((l) => l.level === 'error').length;

  const frameWidthClass =
    viewport === 'mobile'
      ? 'w-[390px] max-w-full'
      : viewport === 'tablet'
        ? 'w-[768px] max-w-full'
        : 'w-full';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Live Preview"
        subtitle="Sandboxed browser runtime executing compiled project bundles with responsive device frames and live console/error capture."
        actions={
          <>
            {projects.length > 0 && (
              <ProjectPicker
                id="preview-project-select"
                projects={projects}
                selectedId={activeId}
                onChange={onSelectProject}
                className="w-full sm:w-64"
              />
            )}
            {activeProject && (
              <>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => buildAndLoadPreview(activeProject.id)}
                  className={uiTokens.btnSecondary}
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                  ) : (
                    <RefreshCw className="w-4 h-4 text-emerald-400" />
                  )}
                  <span>Refresh Preview</span>
                </button>
                {previewUrl && (
                  <a
                    href={previewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={uiTokens.btnPrimary}
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Open in New Tab</span>
                  </a>
                )}
              </>
            )}
          </>
        }
      />

      {error && (
        <StatusNotice
          type="err"
          text={error}
          onDismiss={() => setError(null)}
        />
      )}

      {previewMeta?.compileError && (
        <StatusNotice
          type="err"
          text={`Bundle compilation reported an error in ${previewMeta.entryFile || 'project'}: ${previewMeta.compileError}`}
        />
      )}

      {!activeProject ? (
        <EmptyState
          title="No Project Selected"
          description="Create and run a software project first to inspect its live rendered application preview."
          actionLabel="Create Project"
          onAction={onCreateProject}
        />
      ) : (
        <div className="space-y-5">
          {/* Toolbar + URL & Viewport Switcher */}
          <SurfaceCard className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <div className="px-3 py-2 rounded-xl bg-[#040605] border border-white/10 font-mono text-xs text-[#CBD5D0] truncate flex-1">
                {previewUrl
                  ? `sandbox://preview/${activeProject.id}${previewMeta?.entryFile ? ` (${previewMeta.entryFile})` : ''}`
                  : 'Preparing sandboxed bundle...'}
              </div>
              {previewMeta && (
                <span className="hidden sm:inline-block px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 font-mono text-[11px] text-emerald-300 whitespace-nowrap">
                  {previewMeta.mode}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {(
                [
                  { id: 'desktop', label: 'Desktop', icon: Monitor },
                  { id: 'tablet', label: 'Tablet', icon: Tablet },
                  { id: 'mobile', label: 'Mobile', icon: Smartphone },
                ] as const
              ).map((preset) => {
                const Icon = preset.icon;
                const active = viewport === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setViewport(preset.id)}
                    className={`min-h-[40px] px-3 rounded-xl font-display text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      active
                        ? 'bg-emerald-500 text-[#040605]'
                        : 'bg-[#050807] border border-white/10 text-[#A1ABA6] hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{preset.label}</span>
                  </button>
                );
              })}
            </div>
          </SurfaceCard>

          {/* Sandboxed Viewport Container */}
          <SurfaceCard noPadding className="p-3 sm:p-5 bg-[#040605]">
            <div className="flex justify-center">
              <div
                className={`${frameWidthClass} transition-all duration-200 rounded-2xl border border-white/10 overflow-hidden bg-[#040605] shadow-2xl`}
              >
                {loading && !previewUrl ? (
                  <div className="h-[540px] flex flex-col items-center justify-center gap-3 text-xs text-[#A1ABA6]">
                    <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                    <span>Bundling project preview in isolated runtime...</span>
                  </div>
                ) : previewUrl ? (
                  <iframe
                    key={iframeKey}
                    title={`Live preview of ${activeProject.name}`}
                    src={previewUrl}
                    sandbox="allow-scripts allow-forms"
                    className="w-full h-[560px] bg-[#040605] border-0 block"
                  />
                ) : (
                  <div className="h-[420px] flex items-center justify-center text-xs text-[#A1ABA6]">
                    Preview unavailable. Click Refresh Preview above.
                  </div>
                )}
              </div>
            </div>
          </SurfaceCard>

          {/* Runtime Console & Error Stream */}
          <SurfaceCard noPadding>
            <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Terminal className="w-4 h-4 text-emerald-400" />
                <h3 className="font-display text-sm font-bold text-[#F4F6F5]">
                  Preview Console &amp; Runtime Errors
                </h3>
                {errorCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-red-950/60 border border-red-500/30 font-mono text-[11px] text-red-300">
                    <AlertTriangle className="w-3 h-3" />
                    {errorCount} errors
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConsoleFilter('all')}
                  className={`px-2.5 py-1 rounded-lg font-display text-xs font-semibold cursor-pointer ${
                    consoleFilter === 'all'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'text-[#A1ABA6]'
                  }`}
                >
                  All ({consoleLogs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setConsoleFilter('error')}
                  className={`px-2.5 py-1 rounded-lg font-display text-xs font-semibold cursor-pointer ${
                    consoleFilter === 'error'
                      ? 'bg-red-500/15 text-red-300'
                      : 'text-[#A1ABA6]'
                  }`}
                >
                  Errors ({errorCount})
                </button>
                <button
                  type="button"
                  onClick={() => setConsoleLogs([])}
                  className={uiTokens.btnCompact}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <div className="p-6 text-xs text-[#717B76] font-mono">
                Waiting for preview stdout / runtime console events...
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] max-h-[240px] overflow-y-auto font-mono text-xs">
                {filteredLogs.map((log) => (
                  <div
                    key={log.id}
                    className={`px-5 py-2.5 flex items-start justify-between gap-3 ${
                      log.level === 'error'
                        ? 'bg-red-950/20 text-red-200'
                        : log.level === 'warn'
                          ? 'text-amber-200'
                          : 'text-[#CBD5D0]'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="break-words">
                        <span className="uppercase text-[10px] font-bold mr-2 opacity-75">
                          [{log.level}]
                        </span>
                        {log.message}
                      </div>
                      {log.stack && (
                        <pre className="text-[11px] opacity-75 whitespace-pre-wrap">
                          {log.stack}
                        </pre>
                      )}
                    </div>
                    <span className="text-[10px] text-[#717B76] shrink-0">
                      {new Date(log.ts).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>
        </div>
      )}
    </div>
  );
};
