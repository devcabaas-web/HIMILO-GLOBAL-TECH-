import React, { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Save,
  Download,
  Layers,
  Terminal,
  FileCode2,
  Smartphone,
} from 'lucide-react';
import { api } from '../api/client';
import { ProjectFileRecord, ProjectRecord } from '../types';
import { computeProjectProgress } from '../shared/pipeline';
import { PlatformNavId } from './DashboardView';
import {
  EmptyState,
  ModalDialog,
  PageHeader,
  ProjectPicker,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface WorkspaceViewProps {
  projects: ProjectRecord[];
  selectedProjectId: number | null;
  showCreateModal: boolean;
  onSetShowCreateModal: (open: boolean) => void;
  onSelectProject: (id: number | null) => void;
  onRefreshProjects: () => Promise<void>;
  onNavigate: (tab: PlatformNavId) => void;
}

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  projects,
  selectedProjectId,
  showCreateModal,
  onSetShowCreateModal,
  onSelectProject,
  onRefreshProjects,
  onNavigate,
}) => {
  const activeId = selectedProjectId ?? projects[0]?.id ?? null;
  const [detail, setDetail] = useState<{
    project: ProjectRecord;
    files: ProjectFileRecord[];
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Create Project Form State
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('Full-Stack Web');
  const [newTechInput, setNewTechInput] = useState(
    'TypeScript, React, Node.js, PostgreSQL',
  );
  const [newDescription, setNewDescription] = useState('');
  const [newRequirements, setNewRequirements] = useState('');
  const [creating, setCreating] = useState(false);

  // Requirements Editor State
  const [editReqs, setEditReqs] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const loadDetail = useCallback(async (id: number) => {
    setLoadingDetail(true);
    try {
      const data = await api.request<{
        project: ProjectRecord;
        files: ProjectFileRecord[];
      }>(`/api/projects/${id}`);
      setDetail(data);
      setEditReqs(data.project.requirements);
      setEditDesc(data.project.description);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load project.',
      });
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    if (activeId) {
      loadDetail(activeId);
    } else {
      setDetail(null);
    }
  }, [activeId, loadDetail]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setFeedback(null);
    try {
      const stack = newTechInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.request<{ project: ProjectRecord }>(
        '/api/projects',
        {
          method: 'POST',
          body: JSON.stringify({
            name: newName,
            category: newCategory,
            techStack: stack,
            description: newDescription,
            requirements: newRequirements,
          }),
        },
      );
      setNewName('');
      setNewDescription('');
      setNewRequirements('');
      onSetShowCreateModal(false);
      await onRefreshProjects();
      onSelectProject(res.project.id);
      setFeedback({
        type: 'ok',
        text: `Created project "${res.project.name}". Open Development Center to launch the pipeline.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create project.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSaving(true);
    setFeedback(null);
    try {
      await api.request(`/api/projects/${detail.project.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          description: editDesc,
          requirements: editReqs,
        }),
      });
      await loadDetail(detail.project.id);
      await onRefreshProjects();
      setFeedback({ type: 'ok', text: 'Project requirements updated.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error ? err.message : 'Failed to update requirements.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExportZip = async () => {
    if (!detail) return;
    try {
      await api.downloadBlob(
        `/api/projects/${detail.project.id}/export-zip`,
        `${detail.project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-source.zip`,
      );
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'ZIP export failed.',
      });
    }
  };

  const progress = detail
    ? computeProjectProgress(detail.project.stagesState || {})
    : { completedCount: 0, totalCount: 11, percent: 0 };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Project Workspace"
        subtitle="Manage project specifications, technical requirements, architectural blueprints, and cross-module navigation."
        actions={
          <>
            {projects.length > 0 && (
              <ProjectPicker
                id="workspace-project-select"
                projects={projects}
                selectedId={activeId}
                onChange={(id) => onSelectProject(id)}
                className="w-full sm:w-64"
              />
            )}
            <button
              type="button"
              onClick={() => onSetShowCreateModal(true)}
              className={uiTokens.btnPrimary}
            >
              <Plus className="w-4 h-4" />
              <span>New Project</span>
            </button>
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

      <ModalDialog
        open={showCreateModal}
        onClose={() => onSetShowCreateModal(false)}
        title="Create Software Project"
        subtitle="Provide your project brief and technical requirements for the multi-agent engineering team."
      >
        <form onSubmit={handleCreateProject} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="proj-name" className={uiTokens.label}>
                Project Name
              </label>
              <input
                id="proj-name"
                type="text"
                required
                placeholder="e.g. Inventory Ledger API"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className={uiTokens.input}
              />
            </div>

            <div>
              <label htmlFor="proj-category" className={uiTokens.label}>
                Category
              </label>
              <select
                id="proj-category"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className={uiTokens.select}
              >
                <option value="Full-Stack Web">Full-Stack Web</option>
                <option value="REST API & Backend">REST API &amp; Backend</option>
                <option value="Android Mobile App">Android Mobile App</option>
                <option value="SaaS Platform">SaaS Platform</option>
                <option value="Developer Tool">Developer Tool</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="proj-stack" className={uiTokens.label}>
              Technology Selection (comma-separated)
            </label>
            <input
              id="proj-stack"
              type="text"
              value={newTechInput}
              onChange={(e) => setNewTechInput(e.target.value)}
              className={`${uiTokens.input} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="proj-desc" className={uiTokens.label}>
              Short Description
            </label>
            <input
              id="proj-desc"
              type="text"
              placeholder="Concise summary of the software goal"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              className={uiTokens.input}
            />
          </div>

          <div>
            <label htmlFor="proj-reqs" className={uiTokens.label}>
              Project Requirements &amp; Idea Specification
            </label>
            <textarea
              id="proj-reqs"
              required
              rows={5}
              placeholder="Describe features, business rules, data models, API endpoints, and edge cases..."
              value={newRequirements}
              onChange={(e) => setNewRequirements(e.target.value)}
              className={uiTokens.textarea}
            />
          </div>

          <div className="flex justify-end gap-3 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => onSetShowCreateModal(false)}
              className={uiTokens.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className={uiTokens.btnPrimary}
            >
              {creating ? 'Creating...' : 'Create Project'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {!detail && !loadingDetail && (
        <EmptyState
          title="Start Your First Autonomous Build"
          description="Submit a software idea or detailed technical specification. The orchestrator coordinates all 11 specialized agents, generates real code, runs sandbox tests, and packages exports."
          actionLabel="Create Project"
          onAction={() => onSetShowCreateModal(true)}
        />
      )}

      {detail && (
        <>
          <SurfaceCard className="space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <h3 className="font-display text-xl font-bold text-[#F4F6F5] truncate">
                  {detail.project.name}
                </h3>
                <div className="text-xs text-[#A1ABA6] flex flex-wrap items-center gap-x-2">
                  <span>{detail.project.category}</span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize text-emerald-400 font-semibold">
                    {detail.project.status}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {progress.completedCount}/{progress.totalCount} stages verified (
                    {progress.percent}%)
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {detail.files.length} files
                  </span>
                </div>
                {detail.project.techStack?.length > 0 && (
                  <div className="text-xs font-mono text-[#717B76]">
                    Stack: {detail.project.techStack.join(' · ')}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigate('development')}
                  className={uiTokens.btnPrimary}
                >
                  <Layers className="w-4 h-4" />
                  <span>Open Development Center</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('source')}
                  className={uiTokens.btnSecondary}
                >
                  <FileCode2 className="w-4 h-4 text-emerald-400" />
                  <span>Source Code</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('testing')}
                  className={uiTokens.btnSecondary}
                >
                  <Terminal className="w-4 h-4 text-emerald-400" />
                  <span>Testing Center</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('android')}
                  className={uiTokens.btnSecondary}
                >
                  <Smartphone className="w-4 h-4 text-emerald-400" />
                  <span>Android Center</span>
                </button>
                <button
                  type="button"
                  disabled={detail.files.length === 0}
                  onClick={handleExportZip}
                  className={uiTokens.btnSecondary}
                >
                  <Download className="w-4 h-4 text-emerald-400" />
                  <span>Export ZIP</span>
                </button>
              </div>
            </div>
          </SurfaceCard>

          {(detail.project.architecturePlan || detail.project.designSystem) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {detail.project.architecturePlan && (
                <SurfaceCard className="space-y-2.5">
                  <h4 className="font-display text-sm font-bold text-[#F4F6F5]">
                    Architecture Blueprint
                  </h4>
                  <p className="text-xs text-[#CBD5D0] leading-relaxed whitespace-pre-wrap">
                    {detail.project.architecturePlan}
                  </p>
                </SurfaceCard>
              )}
              {detail.project.designSystem && (
                <SurfaceCard className="space-y-2.5">
                  <h4 className="font-display text-sm font-bold text-[#F4F6F5]">
                    UI/UX Design Plan
                  </h4>
                  <p className="text-xs text-[#CBD5D0] leading-relaxed whitespace-pre-wrap">
                    {detail.project.designSystem}
                  </p>
                </SurfaceCard>
              )}
            </div>
          )}

          <form
            onSubmit={handleSaveSettings}
            className="himilo-surface rounded-2xl p-5 sm:p-6 space-y-4"
          >
            <h3 className="font-display text-base font-bold text-[#F4F6F5]">
              Requirements &amp; Technical Specification
            </h3>

            <div>
              <label htmlFor="edit-proj-desc" className={uiTokens.label}>
                Description
              </label>
              <input
                id="edit-proj-desc"
                type="text"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className={uiTokens.input}
              />
            </div>

            <div>
              <label htmlFor="edit-proj-reqs" className={uiTokens.label}>
                Detailed Requirements
              </label>
              <textarea
                id="edit-proj-reqs"
                rows={7}
                value={editReqs}
                onChange={(e) => setEditReqs(e.target.value)}
                className={uiTokens.textarea}
              />
            </div>

            <div className="flex justify-end pt-2 border-t border-white/[0.08]">
              <button
                type="submit"
                disabled={saving}
                className={uiTokens.btnPrimary}
              >
                <Save className="w-4 h-4" />
                <span>{saving ? 'Saving...' : 'Save Specification'}</span>
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
};
