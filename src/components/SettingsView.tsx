import React, { useCallback, useEffect, useState } from 'react';
import {
  Cpu,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import {
  OwnerUser,
  ProjectRecord,
  ServerHardwareProfile,
  SystemEnvStatus,
} from '../types';
import {
  ModalDialog,
  PageHeader,
  ProjectPicker,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface SettingsViewProps {
  owner: OwnerUser;
  projects: ProjectRecord[];
  selectedProjectId: number | null;
  onSelectProject: (id: number | null) => void;
  onRefreshProjects: () => Promise<void>;
  onSignOut: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  owner,
  projects,
  selectedProjectId,
  onSelectProject,
  onRefreshProjects,
  onSignOut,
}) => {
  const activeProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;

  const [envStatus, setEnvStatus] = useState<SystemEnvStatus | null>(null);
  const [hardware, setHardware] = useState<ServerHardwareProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    try {
      const [envRes, modelRes] = await Promise.all([
        api.request<{ env: SystemEnvStatus }>('/api/system/env-status'),
        api.request<{ hardware: ServerHardwareProfile }>(
          '/api/models?pageSize=10',
        ),
      ]);
      setEnvStatus(envRes.env);
      setHardware(modelRes.hardware);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to load platform diagnostics.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDiagnostics();
  }, [loadDiagnostics]);

  const handleDeleteProject = async () => {
    if (!activeProject) return;
    try {
      await api.request(`/api/projects/${activeProject.id}`, {
        method: 'DELETE',
      });
      setConfirmDeleteOpen(false);
      onSelectProject(null);
      await onRefreshProjects();
      setFeedback({
        type: 'ok',
        text: `Deleted project "${activeProject.name}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to delete project.',
      });
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Settings"
        subtitle="Single-owner platform administration, cryptographic runtime verification, server hardware telemetry, and project lifecycle governance."
        actions={
          <button
            type="button"
            onClick={loadDiagnostics}
            className={uiTokens.btnSecondary}
          >
            <RefreshCw
              className={`w-4 h-4 text-emerald-400 ${loading ? 'animate-spin' : ''}`}
            />
            <span>Refresh Diagnostics</span>
          </button>
        }
      />

      {feedback && (
        <StatusNotice
          type={feedback.type}
          text={feedback.text}
          onDismiss={() => setFeedback(null)}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Owner Access & Session Card */}
        <SurfaceCard className="lg:col-span-5 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                Owner Identity &amp; Lock
              </h3>
              <p className="text-xs text-[#A1ABA6]">
                Single-owner administrative session
              </p>
            </div>
          </div>

          <div className="space-y-2.5 text-xs pt-2 border-t border-white/[0.08]">
            <div className="flex justify-between gap-3">
              <span className="text-[#717B76]">Display Name</span>
              <span className="font-display font-bold text-[#F4F6F5]">
                {owner.displayName}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-[#717B76]">Owner Email</span>
              <span className="font-mono text-[#CBD5D0] truncate">
                {owner.email}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-[#717B76]">Access Role</span>
              <span className="font-mono text-emerald-400">{owner.role}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-[#717B76]">Public Registration</span>
              <span className="font-mono text-[#CBD5D0]">Permanently Locked</span>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className={`${uiTokens.btnSecondary} w-full`}
          >
            <LogOut className="w-4 h-4 text-emerald-400" />
            <span>Lock Platform &amp; Sign Out</span>
          </button>
        </SurfaceCard>

        {/* Server Hardware & Compute Profile */}
        <SurfaceCard className="lg:col-span-7 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                Server Runtime &amp; Hardware Profile
              </h3>
              <p className="text-xs text-[#A1ABA6]">
                Used for honest open-weight model compatibility checks
              </p>
            </div>
          </div>

          {hardware ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2 border-t border-white/[0.08] text-xs">
              <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5">
                <div className="text-[#717B76]">Compute Cores</div>
                <div className="font-mono font-bold text-[#F4F6F5] mt-1 tabular-nums">
                  {hardware.cpuCores} vCPU ({hardware.arch})
                </div>
              </div>
              <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5">
                <div className="text-[#717B76]">Memory</div>
                <div className="font-mono font-bold text-[#F4F6F5] mt-1 tabular-nums">
                  {hardware.freeRamGb} / {hardware.totalRamGb} GB
                </div>
              </div>
              <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5">
                <div className="text-[#717B76]">Disk Available</div>
                <div className="font-mono font-bold text-[#F4F6F5] mt-1 tabular-nums">
                  {hardware.diskFreeGb} GB
                </div>
              </div>
              <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5">
                <div className="text-[#717B76]">GPU Acceleration</div>
                <div
                  className={`font-mono font-bold mt-1 ${
                    hardware.hasGpu ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {hardware.hasGpu ? 'Detected' : 'CPU-Only Host'}
                </div>
              </div>
              <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5">
                <div className="text-[#717B76]">Local Ollama</div>
                <div
                  className={`font-mono font-bold mt-1 ${
                    hardware.ollamaInstalled
                      ? 'text-emerald-400'
                      : 'text-[#A1ABA6]'
                  }`}
                >
                  {hardware.ollamaInstalled ? 'Installed' : 'Not Installed'}
                </div>
              </div>
              <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5">
                <div className="text-[#717B76]">OS Platform</div>
                <div className="font-mono font-bold text-[#F4F6F5] mt-1">
                  {hardware.platform}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-[#717B76]">
              Inspecting server hardware...
            </div>
          )}
        </SurfaceCard>
      </div>

      {/* Environment Secrets & Security Readiness */}
      <SurfaceCard className="space-y-4">
        <div className="flex items-center gap-2.5">
          <KeyRound className="w-4 h-4 text-emerald-400 shrink-0" />
          <h3 className="font-display text-base font-bold text-[#F4F6F5]">
            Cryptographic &amp; Integration Verification
          </h3>
        </div>

        {envStatus ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[#CBD5D0]">SESSION_SECRET</span>
              <span
                className={
                  envStatus.sessionSigningOk
                    ? 'text-emerald-400 font-semibold'
                    : 'text-red-400 font-semibold'
                }
              >
                {envStatus.sessionSecretFromEnv
                  ? 'Persistent Secret'
                  : 'Runtime CSPRNG'}
              </span>
            </div>

            <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[#CBD5D0]">
                CREDENTIAL_ENCRYPTION_KEY
              </span>
              <span
                className={
                  envStatus.credentialEncryptionOk
                    ? 'text-emerald-400 font-semibold'
                    : 'text-red-400 font-semibold'
                }
              >
                {envStatus.credentialKeyFromEnv
                  ? 'Persistent AES-256'
                  : 'Runtime AES-256'}
              </span>
            </div>

            <div className="bg-[#050807] border border-white/[0.07] rounded-xl p-3.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[#CBD5D0]">GEMINI_API_KEY</span>
              <span
                className={
                  envStatus.geminiKeyConfigured
                    ? 'text-emerald-400 font-semibold'
                    : 'text-amber-400 font-semibold'
                }
              >
                {envStatus.geminiKeyConfigured ? 'Configured' : 'Missing'}
              </span>
            </div>
          </div>
        ) : (
          <div className="text-xs text-[#717B76]">
            Loading cryptographic status...
          </div>
        )}
      </SurfaceCard>

      {/* Project Lifecycle Management */}
      {projects.length > 0 && activeProject && (
        <SurfaceCard className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                Project Lifecycle Governance
              </h3>
              <p className="text-xs text-[#A1ABA6] mt-0.5">
                Manage permanent removal for a selected software project.
              </p>
            </div>
            <ProjectPicker
              id="settings-project-picker"
              projects={projects}
              selectedId={activeProject.id}
              onChange={(id) => onSelectProject(id)}
              className="w-full sm:w-64"
            />
          </div>

          <div className="pt-3 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-[#A1ABA6]">
              Selected:{' '}
              <strong className="font-display text-[#F4F6F5]">
                {activeProject.name}
              </strong>{' '}
              ({activeProject.category})
            </div>
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className={uiTokens.btnDanger}
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete Project</span>
            </button>
          </div>
        </SurfaceCard>
      )}

      <ModalDialog
        open={confirmDeleteOpen && Boolean(activeProject)}
        onClose={() => setConfirmDeleteOpen(false)}
        title="Confirm Project Deletion"
        subtitle="This permanently removes all generated files, agent tasks, logs, and build records for this project."
      >
        <div className="space-y-4">
          <p className="text-sm text-[#CBD5D0]">
            Delete{' '}
            <strong className="font-display text-[#F4F6F5]">
              {activeProject?.name}
            </strong>
            ? This action cannot be undone.
          </p>
          <div className="flex justify-end gap-3 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(false)}
              className={uiTokens.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDeleteProject}
              className={uiTokens.btnDanger}
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete Permanently</span>
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
};
