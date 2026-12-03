import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Code2,
  Download,
  Eye,
  FileCode2,
  GitBranch,
  History,
  Plus,
  RotateCcw,
  Save,
  Search,
  Terminal,
} from 'lucide-react';
import { api } from '../api/client';
import {
  DevelopmentLogRecord,
  ExecutionRunRecord,
  ProjectFileRecord,
  ProjectFileVersionRecord,
  ProjectRecord,
} from '../types';
import { CodeHighlighter } from './MarkdownRenderer';
import {
  EmptyState,
  PageHeader,
  ProjectPicker,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface SourceCodeViewProps {
  projects: ProjectRecord[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  onCreateProject: () => void;
}

export const SourceCodeView: React.FC<SourceCodeViewProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onCreateProject,
}) => {
  const activeId = selectedProjectId ?? projects[0]?.id ?? null;
  const activeProject = projects.find((p) => p.id === activeId) ?? null;

  const [files, setFiles] = useState<ProjectFileRecord[]>([]);
  const [versions, setVersions] = useState<ProjectFileVersionRecord[]>([]);
  const [executions, setExecutions] = useState<ExecutionRunRecord[]>([]);
  const [logs, setLogs] = useState<DevelopmentLogRecord[]>([]);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState('');
  const [editorMode, setEditorMode] = useState<'highlight' | 'edit'>('highlight');
  const [activeBottomPanel, setActiveBottomPanel] = useState<'none' | 'history' | 'logs'>('none');
  const [fileSearch, setFileSearch] = useState('');
  const [newFilePath, setNewFilePath] = useState('');
  const [saving, setSaving] = useState(false);
  const [syncingGitHub, setSyncingGitHub] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const loadWorkspace = useCallback(async (id: number) => {
    try {
      const [detail, verRes] = await Promise.all([
        api.request<{
          files: ProjectFileRecord[];
          executions: ExecutionRunRecord[];
          logs: DevelopmentLogRecord[];
        }>(`/api/projects/${id}`),
        api
          .request<{ versions: ProjectFileVersionRecord[] }>(
            `/api/projects/${id}/file-versions`,
          )
          .catch(() => ({ versions: [] })),
      ]);

      setFiles(detail.files);
      setExecutions(detail.executions);
      setLogs(detail.logs);
      setVersions(verRes.versions);

      if (detail.files.length > 0) {
        setSelectedFilePath((prev) => {
          const match = detail.files.find((f) => f.filePath === prev);
          const target = match ?? detail.files[0];
          setEditorContent(target.content);
          return target.filePath;
        });
      } else {
        setSelectedFilePath(null);
        setEditorContent('');
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load source repository.',
      });
    }
  }, []);

  useEffect(() => {
    if (activeId) {
      loadWorkspace(activeId);
    } else {
      setFiles([]);
      setVersions([]);
      setExecutions([]);
      setLogs([]);
      setSelectedFilePath(null);
      setEditorContent('');
    }
  }, [activeId, loadWorkspace]);

  const filteredFiles = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    if (!q) return files;
    return files.filter(
      (f) =>
        f.filePath.toLowerCase().includes(q) ||
        f.content.toLowerCase().includes(q),
    );
  }, [files, fileSearch]);

  const selectedFileVersions = useMemo(
    () => versions.filter((v) => v.filePath === selectedFilePath),
    [versions, selectedFilePath],
  );

  const handleSaveFile = async () => {
    if (!activeId || !selectedFilePath) return;
    setSaving(true);
    setFeedback(null);
    try {
      await api.request(`/api/projects/${activeId}/files`, {
        method: 'PUT',
        body: JSON.stringify({
          filePath: selectedFilePath,
          content: editorContent,
          commitNote: 'Saved manual edit in Source Code',
        }),
      });
      await loadWorkspace(activeId);
      setFeedback({
        type: 'ok',
        text: `Saved ${selectedFilePath} and recorded new version snapshot.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save file.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAddFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !newFilePath.trim()) return;
    try {
      await api.request(`/api/projects/${activeId}/files`, {
        method: 'PUT',
        body: JSON.stringify({
          filePath: newFilePath.trim(),
          content: '// Created in HIMILO AI DEVELOPMENT CENTER\n',
        }),
      });
      setSelectedFilePath(newFilePath.trim());
      setEditorMode('edit');
      setNewFilePath('');
      await loadWorkspace(activeId);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create file.',
      });
    }
  };

  const handleRestoreVersion = async (versionId: number) => {
    if (!activeId) return;
    setFeedback(null);
    try {
      const res = await api.request<{ filePath: string }>(
        `/api/projects/${activeId}/files/restore`,
        {
          method: 'POST',
          body: JSON.stringify({ versionId }),
        },
      );
      await loadWorkspace(activeId);
      setFeedback({
        type: 'ok',
        text: `Restored ${res.filePath} from historical snapshot.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Restore failed.',
      });
    }
  };

  const handleSyncGitHub = async () => {
    if (!activeId) return;
    setSyncingGitHub(true);
    setFeedback(null);
    try {
      const res = await api.request<{
        syncedCount: number;
        repo: string;
        failedFiles: string[];
      }>(`/api/projects/${activeId}/github-sync`, { method: 'POST' });
      setFeedback({
        type: res.failedFiles.length === 0 ? 'ok' : 'err',
        text:
          res.failedFiles.length === 0
            ? `Synced ${res.syncedCount} source files to GitHub repository ${res.repo}.`
            : `Synced ${res.syncedCount} files to ${res.repo}; failed: ${res.failedFiles.join(', ')}`,
      });
      await loadWorkspace(activeId);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'GitHub sync failed.',
      });
    } finally {
      setSyncingGitHub(false);
    }
  };

  const handleExportZip = async () => {
    if (!activeProject) return;
    try {
      await api.downloadBlob(
        `/api/projects/${activeProject.id}/export-zip`,
        `${activeProject.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-source.zip`,
      );
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'ZIP export failed.',
      });
    }
  };

  const activeFile = files.find((f) => f.filePath === selectedFilePath) ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Source Code"
        subtitle="Inspect syntax-highlighted files, search codebases, edit and restore version snapshots, sync to GitHub, and export ZIP archives."
        actions={
          <>
            {projects.length > 0 && (
              <ProjectPicker
                id="source-code-project"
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
                  disabled={files.length === 0 || syncingGitHub}
                  onClick={handleSyncGitHub}
                  className={uiTokens.btnSecondary}
                >
                  <GitBranch className="w-4 h-4 text-emerald-400" />
                  <span>{syncingGitHub ? 'Syncing...' : 'GitHub Sync'}</span>
                </button>
                <button
                  type="button"
                  disabled={files.length === 0}
                  onClick={handleExportZip}
                  className={uiTokens.btnSecondary}
                >
                  <Download className="w-4 h-4 text-emerald-400" />
                  <span>Export ZIP</span>
                </button>
              </>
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
          description="Create a software project first to generate and browse source code files."
          actionLabel="Create Project"
          onAction={onCreateProject}
        />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* File Tree + Search */}
            <SurfaceCard className="lg:col-span-4 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-[#F4F6F5]">
                  Repository Files
                </h3>
                <span className="font-mono text-xs tabular-nums text-[#717B76]">
                  {filteredFiles.length}/{files.length}
                </span>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#717B76] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <label htmlFor="source-file-search" className="sr-only">
                  Search files or code
                </label>
                <input
                  id="source-file-search"
                  type="text"
                  placeholder="Search filenames or code..."
                  value={fileSearch}
                  onChange={(e) => setFileSearch(e.target.value)}
                  className={`${uiTokens.inputCompact} pl-8`}
                />
              </div>

              <form onSubmit={handleAddFile} className="flex gap-2">
                <label htmlFor="source-new-file" className="sr-only">
                  New File Path
                </label>
                <input
                  id="source-new-file"
                  type="text"
                  placeholder="src/helper.ts"
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
                  className={`${uiTokens.inputCompact} font-mono flex-1`}
                />
                <button type="submit" className={uiTokens.btnCompact}>
                  <Plus className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Add</span>
                </button>
              </form>

              {filteredFiles.length === 0 ? (
                <p className="text-xs text-[#A1ABA6] py-4">
                  {files.length === 0
                    ? 'Run the pipeline in Development Monitor or add a file manually above.'
                    : 'No files matched your search filter.'}
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06] max-h-[500px] overflow-y-auto">
                  {filteredFiles.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setSelectedFilePath(f.filePath);
                        setEditorContent(f.content);
                      }}
                      className={`w-full text-left py-2.5 px-3 text-xs font-mono flex items-center justify-between gap-2 rounded-xl transition-colors cursor-pointer min-h-[40px] ${
                        selectedFilePath === f.filePath
                          ? 'bg-emerald-500/12 text-emerald-300'
                          : 'text-[#CBD5D0] hover:bg-white/[0.03]'
                      }`}
                    >
                      <span className="truncate flex items-center gap-2 min-w-0">
                        <FileCode2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                        <span className="truncate">{f.filePath}</span>
                      </span>
                      <span className="text-[11px] text-[#717B76] shrink-0">
                        v{f.version}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </SurfaceCard>

            {/* Code Viewer / Editor */}
            <SurfaceCard noPadding className="lg:col-span-8 flex flex-col">
              <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold text-[#F4F6F5] truncate">
                    {selectedFilePath || 'No file selected'}
                  </div>
                  {activeFile && (
                    <div className="text-[11px] text-[#717B76] mt-0.5">
                      {activeFile.language} · generated by{' '}
                      {activeFile.generatedByAgent} · v{activeFile.version}
                    </div>
                  )}
                </div>

                {selectedFilePath && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setEditorMode((m) =>
                          m === 'highlight' ? 'edit' : 'highlight',
                        )
                      }
                      className={uiTokens.btnCompact}
                    >
                      {editorMode === 'highlight' ? (
                        <>
                          <Code2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Edit Source</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Highlight View</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setActiveBottomPanel((p) =>
                          p === 'history' ? 'none' : 'history',
                        )
                      }
                      className={uiTokens.btnCompact}
                    >
                      <History className="w-3.5 h-3.5 text-emerald-400" />
                      <span>History ({selectedFileVersions.length})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setActiveBottomPanel((p) =>
                          p === 'logs' ? 'none' : 'logs',
                        )
                      }
                      className={uiTokens.btnCompact}
                    >
                      <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Build Logs</span>
                    </button>

                    {editorMode === 'edit' && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleSaveFile}
                        className={uiTokens.btnPrimary}
                      >
                        <Save className="w-4 h-4" />
                        <span>{saving ? 'Saving...' : 'Save'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {selectedFilePath ? (
                editorMode === 'edit' ? (
                  <textarea
                    aria-label={`Code editor for ${selectedFilePath}`}
                    value={editorContent}
                    onChange={(e) => setEditorContent(e.target.value)}
                    rows={22}
                    className="w-full p-5 bg-[#040605] text-xs font-mono text-[#F4F6F5] leading-relaxed focus:outline-none resize-y"
                  />
                ) : (
                  <div className="max-h-[540px] overflow-auto">
                    <CodeHighlighter
                      code={editorContent}
                      language={activeFile?.language}
                    />
                  </div>
                )
              ) : (
                <div className="p-12 text-center text-sm text-[#A1ABA6]">
                  Select any file on the left to inspect syntax-highlighted code or edit modules.
                </div>
              )}
            </SurfaceCard>
          </div>

          {activeBottomPanel === 'history' && (
            <SurfaceCard noPadding>
              <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-[#F4F6F5]">
                  Version History {selectedFilePath ? `· ${selectedFilePath}` : ''}
                </h3>
                <span className="font-mono text-xs text-[#717B76]">
                  {selectedFileVersions.length} snapshots
                </span>
              </div>
              {selectedFileVersions.length === 0 ? (
                <div className="p-6 text-xs text-[#A1ABA6]">
                  No historical snapshots recorded for this file yet. Saving edits or running the pipeline creates automatic snapshots.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06] max-h-[300px] overflow-y-auto">
                  {selectedFileVersions.map((ver) => (
                    <div
                      key={ver.id}
                      className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="font-display font-bold text-[#F4F6F5]">
                          Snapshot v{ver.version} · {ver.generatedByAgent}
                        </div>
                        <div className="text-[#A1ABA6]">
                          {ver.commitNote || 'Snapshot saved'} ·{' '}
                          {new Date(ver.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRestoreVersion(ver.id)}
                        className={uiTokens.btnCompact}
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Restore Snapshot</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>
          )}

          {activeBottomPanel === 'logs' && (
            <SurfaceCard noPadding>
              <div className="px-5 py-4 border-b border-white/[0.08]">
                <h3 className="font-display text-sm font-bold text-[#F4F6F5]">
                  Repository Build &amp; Sandbox Logs
                </h3>
              </div>
              <div className="divide-y divide-white/[0.06] max-h-[300px] overflow-y-auto text-xs font-mono">
                {executions.length === 0 && logs.length === 0 ? (
                  <div className="p-6 text-[#A1ABA6]">
                    No execution or build logs recorded yet.
                  </div>
                ) : (
                  executions.map((run) => (
                    <div key={run.id} className="px-5 py-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <span
                          className={
                            run.status === 'passed'
                              ? 'text-emerald-400 font-semibold'
                              : 'text-red-400 font-semibold'
                          }
                        >
                          [{run.runType}] {run.status} ({run.durationMs}ms)
                        </span>
                        <span className="text-[#717B76]">
                          {new Date(run.createdAt).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="text-[#CBD5D0]">
                        {run.stderr || run.stdout || run.command}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </SurfaceCard>
          )}
        </div>
      )}
    </div>
  );
};
