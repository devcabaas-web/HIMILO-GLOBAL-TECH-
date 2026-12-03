import React from 'react';
import {
  Plus,
  ArrowUpRight,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Bot,
  Key,
  Layers,
  ShieldCheck,
  MessageSquare,
  Rocket,
} from 'lucide-react';
import {
  AiAgentRecord,
  AiProviderRecord,
  DashboardStats,
  DevelopmentLogRecord,
  ProjectRecord,
} from '../types';
import { computeProjectProgress } from '../shared/pipeline';
import {
  EmptyState,
  MetricTile,
  PageHeader,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

export type PlatformNavId =
  | 'dashboard'
  | 'chat'
  | 'workspace'
  | 'agents'
  | 'models'
  | 'providers'
  | 'development'
  | 'preview'
  | 'source'
  | 'testing'
  | 'android'
  | 'publishing'
  | 'settings';

interface DashboardViewProps {
  ownerName: string;
  stats: DashboardStats | null;
  recentProjects: ProjectRecord[];
  recentLogs: DevelopmentLogRecord[];
  agents: AiAgentRecord[];
  providers: AiProviderRecord[];
  modelCatalogSummary: {
    total: number;
    active: number;
    connected: number;
  } | null;
  loading: boolean;
  onOpenProject: (projectId: number) => void;
  onCreateProject: () => void;
  onNavigate: (tab: PlatformNavId) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  ownerName,
  stats,
  recentProjects,
  recentLogs,
  agents,
  providers,
  modelCatalogSummary,
  loading,
  onOpenProject,
  onCreateProject,
  onNavigate,
}) => {
  const readyAgents = agents.filter((a) => a.enabled);
  const runningAgentsList = agents.filter((a) => a.status === 'running');
  const connectedProviders = providers.filter(
    (p) => p.enabled && p.status === 'connected',
  );
  const totalModelsCount = modelCatalogSummary?.total ?? 0;
  const routableModelsCount =
    (modelCatalogSummary?.active ?? 0) + (modelCatalogSummary?.connected ?? 0);

  return (
    <div className="space-y-8">
      {/* 1. Welcome Header */}
      <PageHeader
        title={`Welcome back, ${ownerName}`}
        subtitle="Autonomous full-stack engineering command center coordinating specialized AI agents, live chat, isolated preview, sandbox verification, and production publishing."
        actions={
          <>
            <button
              type="button"
              onClick={() => onNavigate('chat')}
              className={uiTokens.btnSecondary}
            >
              <MessageSquare className="w-4 h-4 text-emerald-400" />
              <span>AI Chat</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('publishing')}
              className={uiTokens.btnSecondary}
            >
              <Rocket className="w-4 h-4 text-emerald-400" />
              <span>Publishing</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('development')}
              className={uiTokens.btnSecondary}
            >
              <Layers className="w-4 h-4 text-emerald-400" />
              <span>Monitor</span>
            </button>
            <button
              type="button"
              onClick={onCreateProject}
              className={uiTokens.btnPrimary}
            >
              <Plus className="w-4 h-4" />
              <span>New Project</span>
            </button>
          </>
        }
      />

      {/* 2. AI Development Overview & Project Statistics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <MetricTile
          label="Total Projects"
          value={loading && !stats ? '—' : (stats?.totalProjects ?? 0)}
          detail={`${stats?.activeProjects ?? 0} active · ${stats?.completedProjects ?? 0} verified`}
        />
        <MetricTile
          label="AI Agents"
          value={loading && !agents.length ? '—' : readyAgents.length}
          detail={`${runningAgentsList.length} running · ${stats?.totalTasks ?? 0} total tasks`}
          tone={runningAgentsList.length > 0 ? 'emerald' : 'default'}
        />
        <MetricTile
          label="Connected Models"
          value={
            modelCatalogSummary ? routableModelsCount.toLocaleString() : '—'
          }
          detail={`${totalModelsCount.toLocaleString()} indexed in catalog`}
          tone="emerald"
        />
        <MetricTile
          label="API Providers"
          value={loading && !stats ? '—' : connectedProviders.length}
          detail={`${(stats?.totalTokensUsed ?? 0).toLocaleString()} tokens · ${stats?.failedTasks ?? 0} failures`}
          tone={(stats?.failedTasks ?? 0) > 0 ? 'danger' : 'default'}
        />
      </div>

      {/* 3. Active AI Agents, Connected Models & API Status Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Active AI Agents */}
        <SurfaceCard noPadding className="lg:col-span-6">
          <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Bot className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="font-display text-base font-bold text-[#F4F6F5] truncate">
                Active AI Agents
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('agents')}
              className="text-xs font-display font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>Manage Agents</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {agents.length === 0 ? (
            <div className="p-6 text-sm text-[#A1ABA6]">
              Loading specialized engineering agents...
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {agents.slice(0, 5).map((agent) => (
                <div
                  key={agent.code}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-display font-bold text-[#F4F6F5] truncate">
                      {agent.name}
                    </div>
                    <div className="text-[#A1ABA6] mt-0.5 flex flex-wrap items-center gap-x-2">
                      <span>{agent.role}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[#CBD5D0]">
                        {agent.autoSelectModel ? 'Auto-Route' : agent.model}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`font-mono shrink-0 ${
                      agent.status === 'running'
                        ? 'text-emerald-400 font-semibold'
                        : agent.status === 'error'
                          ? 'text-red-400 font-semibold'
                          : 'text-[#A1ABA6]'
                    }`}
                  >
                    {agent.enabled ? agent.status : 'disabled'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </SurfaceCard>

        {/* Connected Models & API Status */}
        <SurfaceCard noPadding className="lg:col-span-6">
          <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Key className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="font-display text-base font-bold text-[#F4F6F5] truncate">
                Connected Models & API Status
              </h3>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate('models')}
                className="text-xs font-display font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>Model Library</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('providers')}
                className="text-xs font-display font-semibold text-[#A1ABA6] hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>APIs</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="divide-y divide-white/[0.06]">
            {providers.map((p) => (
              <div
                key={p.slug}
                className="px-5 py-3.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-display font-bold text-[#F4F6F5] truncate">
                    {p.name}
                  </div>
                  <div className="text-[#A1ABA6] font-mono mt-0.5 truncate">
                    {p.defaultModel} · {p.totalRequests} req
                    {p.lastLatencyMs ? ` · ${p.lastLatencyMs}ms` : ''}
                  </div>
                </div>
                <span
                  className={`font-mono shrink-0 ${
                    !p.enabled
                      ? 'text-[#717B76]'
                      : p.status === 'connected'
                        ? 'text-emerald-400 font-semibold'
                        : p.status === 'error'
                          ? 'text-red-400 font-semibold'
                          : 'text-amber-400'
                  }`}
                >
                  {!p.enabled ? 'disabled' : p.status}
                </span>
              </div>
            ))}

            <div className="px-5 py-3.5 flex items-center justify-between gap-3 text-xs bg-white/[0.015]">
              <div className="flex items-center gap-2 min-w-0">
                <Cpu className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="font-display font-semibold text-[#F4F6F5] truncate">
                  Global AI Model Ecosystem
                </span>
              </div>
              <span className="font-mono tabular-nums text-emerald-400 shrink-0">
                {totalModelsCount.toLocaleString()} indexed ·{' '}
                {routableModelsCount} ready
              </span>
            </div>
          </div>
        </SurfaceCard>
      </div>

      {/* 4. Recent Projects & Build Status + Development Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <SurfaceCard noPadding className="lg:col-span-7">
          <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="font-display text-base font-bold text-[#F4F6F5]">
                Recent Projects & Build Status
              </h3>
            </div>
            <span className="text-xs text-[#A1ABA6] font-mono tabular-nums">
              {recentProjects.length} active
            </span>
          </div>

          {recentProjects.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No software projects created yet"
                description="Submit your requirements to launch the autonomous 11-stage engineering pipeline."
                actionLabel="Create First Project"
                onAction={onCreateProject}
              />
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {recentProjects.map((proj) => {
                const progress = computeProjectProgress(proj.stagesState || {});
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => onOpenProject(proj.id)}
                    className="w-full text-left px-5 py-4 hover:bg-white/[0.03] transition-colors flex items-center justify-between gap-4 cursor-pointer min-h-[64px]"
                  >
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-display text-sm font-bold text-[#F4F6F5] truncate">
                          {proj.name}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-emerald-400 shrink-0">
                          {progress.percent}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                          style={{ width: `${progress.percent}%` }}
                        />
                      </div>
                      <div className="text-xs text-[#A1ABA6] flex flex-wrap items-center gap-x-2">
                        <span>{proj.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{proj.status}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {progress.completedCount}/{progress.totalCount} stages verified
                        </span>
                      </div>
                    </div>
                    <ArrowUpRight className="w-4 h-4 text-[#717B76] shrink-0" />
                  </button>
                );
              })}
            </div>
          )}
        </SurfaceCard>

        <SurfaceCard noPadding className="lg:col-span-5">
          <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-[#F4F6F5]">
              Development Activity
            </h3>
            <span className="text-xs text-[#A1ABA6]">Audit stream</span>
          </div>

          {recentLogs.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#A1ABA6]">
              No development activity recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] max-h-[430px] overflow-y-auto">
              {recentLogs.map((log) => (
                <div key={log.id} className="px-5 py-3.5 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[#A1ABA6]">
                    <span className="inline-flex items-center gap-1.5 font-display font-semibold text-[#F4F6F5]">
                      {log.level === 'error' ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                      ) : log.level === 'success' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-[#A1ABA6] shrink-0" />
                      )}
                      <span>{log.stage}</span>
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-[#717B76]">
                      {new Date(log.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-[#CBD5D0] leading-relaxed">{log.message}</p>
                </div>
              ))}
            </div>
          )}
        </SurfaceCard>
      </div>
    </div>
  );
};
