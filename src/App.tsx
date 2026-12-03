import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  FolderCode,
  Bot,
  Cpu,
  Key,
  Smartphone,
  LogOut,
  ShieldCheck,
  Layers,
  FlaskConical,
  FileCode2,
  Settings,
  Menu,
  X,
  Plus,
  MessageSquare,
  Eye,
  Rocket,
} from 'lucide-react';
import { api } from './api/client';
import {
  AgentTaskRecord,
  AiAgentRecord,
  AiProviderRecord,
  AuthStatus,
  DashboardStats,
  DevelopmentLogRecord,
  OwnerUser,
  ProjectRecord,
} from './types';
import { AuthGate } from './components/AuthGate';
import { DashboardView, PlatformNavId } from './components/DashboardView';
import { ChatWorkspaceView } from './components/ChatWorkspaceView';
import { WorkspaceView } from './components/WorkspaceView';
import { AgentsView } from './components/AgentsView';
import { ModelLibraryView } from './components/ModelLibraryView';
import { ProvidersView } from './components/ProvidersView';
import { AndroidExportView } from './components/AndroidExportView';
import { DevelopmentCenterView } from './components/DevelopmentCenterView';
import { LivePreviewView } from './components/LivePreviewView';
import { TestingCenterView } from './components/TestingCenterView';
import { SourceCodeView } from './components/SourceCodeView';
import { PublishingCenterView } from './components/PublishingCenterView';
import { SettingsView } from './components/SettingsView';
import { uiTokens } from './components/ui/DesignSystem';

interface NavEntry {
  id: PlatformNavId;
  label: string;
  shortLabel: string;
  group: 'platform' | 'engineering';
  icon: React.FC<{ className?: string }>;
}

const NAV_ITEMS: NavEntry[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    shortLabel: 'Home',
    group: 'platform',
    icon: LayoutDashboard,
  },
  {
    id: 'chat',
    label: 'AI Development Chat',
    shortLabel: 'AI Chat',
    group: 'platform',
    icon: MessageSquare,
  },
  {
    id: 'workspace',
    label: 'Projects',
    shortLabel: 'Projects',
    group: 'platform',
    icon: FolderCode,
  },
  {
    id: 'agents',
    label: 'AI Agents',
    shortLabel: 'Agents',
    group: 'platform',
    icon: Bot,
  },
  {
    id: 'models',
    label: 'AI Model Library',
    shortLabel: 'Models',
    group: 'platform',
    icon: Cpu,
  },
  {
    id: 'providers',
    label: 'API Manager',
    shortLabel: 'APIs',
    group: 'platform',
    icon: Key,
  },
  {
    id: 'development',
    label: 'Development Monitor',
    shortLabel: 'Monitor',
    group: 'engineering',
    icon: Layers,
  },
  {
    id: 'preview',
    label: 'Live Preview',
    shortLabel: 'Preview',
    group: 'engineering',
    icon: Eye,
  },
  {
    id: 'source',
    label: 'Source Code',
    shortLabel: 'Code',
    group: 'engineering',
    icon: FileCode2,
  },
  {
    id: 'testing',
    label: 'Testing Center',
    shortLabel: 'Testing',
    group: 'engineering',
    icon: FlaskConical,
  },
  {
    id: 'android',
    label: 'Android Build Center',
    shortLabel: 'Android',
    group: 'engineering',
    icon: Smartphone,
  },
  {
    id: 'publishing',
    label: 'Publishing Center',
    shortLabel: 'Publish',
    group: 'engineering',
    icon: Rocket,
  },
  {
    id: 'settings',
    label: 'Settings',
    shortLabel: 'Settings',
    group: 'engineering',
    icon: Settings,
  },
];

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [owner, setOwner] = useState<OwnerUser | null>(null);
  const [activeTab, setActiveTab] = useState<PlatformNavId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(
    null,
  );
  const [showCreateProject, setShowCreateProject] = useState(false);

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [recentLogs, setRecentLogs] = useState<DevelopmentLogRecord[]>([]);
  const [agents, setAgents] = useState<AiAgentRecord[]>([]);
  const [recentTasks, setRecentTasks] = useState<AgentTaskRecord[]>([]);
  const [providers, setProviders] = useState<AiProviderRecord[]>([]);
  const [modelSummary, setModelSummary] = useState<{
    total: number;
    active: number;
    connected: number;
  } | null>(null);
  const [loadingData, setLoadingData] = useState(false);

  const fetchAuthStatus = useCallback(async () => {
    const status = await api.request<AuthStatus>('/api/auth/status');
    setAuthStatus(status);
  }, []);

  useEffect(() => {
    fetchAuthStatus().catch(() => {
      setAuthStatus({
        initialized: false,
        ownerDisplayName: 'DEV CABAAS',
        ownerEmailMasked: null,
        registrationLocked: false,
      });
    });
  }, [fetchAuthStatus]);

  const loadAllPlatformData = useCallback(async () => {
    if (!api.getToken()) return;
    setLoadingData(true);
    try {
      const [dash, projRes, agentRes, provRes, modelRes] = await Promise.all([
        api.request<{
          stats: DashboardStats;
          recentProjects: ProjectRecord[];
          recentLogs: DevelopmentLogRecord[];
        }>('/api/dashboard'),
        api.request<{ projects: ProjectRecord[] }>('/api/projects'),
        api.request<{
          agents: AiAgentRecord[];
          recentTasks: AgentTaskRecord[];
        }>('/api/agents'),
        api.request<{ providers: AiProviderRecord[] }>('/api/providers'),
        api
          .request<{
            counts: {
              total: number;
              byStatus: Record<string, number>;
            };
          }>('/api/models?pageSize=10')
          .catch(() => null),
      ]);
      setStats(dash.stats);
      setRecentLogs(dash.recentLogs);
      setProjects(projRes.projects);
      setAgents(agentRes.agents);
      setRecentTasks(agentRes.recentTasks);
      setProviders(provRes.providers);
      if (modelRes?.counts) {
        setModelSummary({
          total: modelRes.counts.total,
          active: modelRes.counts.byStatus?.active ?? 0,
          connected: modelRes.counts.byStatus?.connected ?? 0,
        });
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (owner) {
      loadAllPlatformData().catch(() => {});
    }
  }, [owner, loadAllPlatformData]);

  const handleAuthenticated = (token: string, authedOwner: OwnerUser) => {
    api.setToken(token);
    setOwner(authedOwner);
  };

  const handleSignOut = () => {
    api.setToken(null);
    setOwner(null);
    setStats(null);
    setProjects([]);
    setMobileMenuOpen(false);
  };

  const handleOpenProject = (projectId: number) => {
    setSelectedProjectId(projectId);
    setActiveTab('workspace');
  };

  const handleCreateProjectIntent = () => {
    setActiveTab('workspace');
    setShowCreateProject(true);
    setMobileMenuOpen(false);
  };

  const navigateTo = (tab: PlatformNavId) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#040605] text-[#A1ABA6] flex items-center justify-center text-sm font-display">
        Initializing HIMILO AI DEVELOPMENT CENTER...
      </div>
    );
  }

  if (!owner) {
    return (
      <AuthGate
        status={authStatus}
        onAuthenticated={handleAuthenticated}
        onRefreshStatus={fetchAuthStatus}
      />
    );
  }

  const platformLinks = NAV_ITEMS.filter((n) => n.group === 'platform');
  const engineeringLinks = NAV_ITEMS.filter((n) => n.group === 'engineering');
  const activeItem = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];
  const mobileQuickTabs: NavEntry[] = [
    NAV_ITEMS[0], // Dashboard
    NAV_ITEMS[1], // AI Development Chat
    NAV_ITEMS[2], // Projects
    NAV_ITEMS[7], // Live Preview
  ];

  const renderNavButton = (item: NavEntry) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => navigateTo(item.id)}
        className={`w-full min-h-[42px] px-3.5 rounded-xl font-display text-xs font-bold tracking-[0.02em] flex items-center gap-3 transition-all duration-150 whitespace-nowrap cursor-pointer ${
          active
            ? 'bg-emerald-500/14 text-emerald-300 border border-emerald-500/35'
            : 'text-[#A1ABA6] hover:text-[#F4F6F5] hover:bg-white/[0.04] border border-transparent'
        }`}
      >
        <Icon
          className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-400' : ''}`}
        />
        <span className="truncate">{item.label}</span>
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-[#040605] himilo-canvas-glow text-[#F4F6F5] flex flex-col md:flex-row">
      {/* Desktop Glass Sidebar (256px) */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 himilo-glass border-r border-white/[0.08]">
        <div className="h-16 px-5 border-b border-white/[0.08] flex items-center gap-3 shrink-0">
          <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <span className="font-display text-sm font-extrabold tracking-[0.04em] text-[#F4F6F5] truncate">
            HIMILO AI CENTER
          </span>
        </div>

        <nav
          aria-label="Primary navigation"
          className="flex-1 px-3 py-4 space-y-5 overflow-y-auto"
        >
          <div className="space-y-1">
            <div className="px-3.5 pb-1 font-display text-[11px] font-bold tracking-[0.04em] text-[#717B76]">
              Platform Core
            </div>
            {platformLinks.map(renderNavButton)}
          </div>

          <div className="space-y-1 pt-2 border-t border-white/[0.06]">
            <div className="px-3.5 pb-1 font-display text-[11px] font-bold tracking-[0.04em] text-[#717B76]">
              Engineering Suite
            </div>
            {engineeringLinks.map(renderNavButton)}
          </div>
        </nav>

        <div className="p-4 border-t border-white/[0.08] space-y-3 shrink-0">
          <div className="text-xs">
            <div className="font-display font-bold text-[#F4F6F5] truncate">
              {owner.displayName}
            </div>
            <div className="text-[#717B76] truncate">{owner.email}</div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className={`${uiTokens.btnCompact} w-full`}
          >
            <LogOut className="w-3.5 h-3.5 text-emerald-400" />
            <span>Lock &amp; Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 md:pl-64 flex flex-col min-h-screen min-w-0">
        {/* Top Bar Contract: Mobile 48px / Desktop 64px */}
        <header className="sticky top-0 z-30 h-12 md:h-16 px-4 md:px-8 himilo-glass border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="md:hidden font-display text-sm font-extrabold tracking-[0.04em] text-[#F4F6F5] whitespace-nowrap truncate">
              {activeItem.label}
            </span>
            <span className="hidden md:inline font-display text-sm font-bold tracking-[0.02em] text-[#F4F6F5] whitespace-nowrap">
              {activeItem.label}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden lg:inline text-xs font-medium text-[#A1ABA6] whitespace-nowrap">
              Owner: {owner.displayName}
            </span>
            <button
              type="button"
              onClick={handleCreateProjectIntent}
              className="hidden sm:inline-flex min-h-[38px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#040605] font-display font-bold text-xs items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Project</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Lock and Sign Out"
              className="md:hidden min-h-[44px] min-w-[44px] px-2 rounded-xl text-xs font-display font-semibold text-[#CBD5D0] hover:text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 md:px-8 py-6 pb-24 md:pb-10 max-w-7xl w-full mx-auto min-w-0">
          {activeTab === 'dashboard' && (
            <DashboardView
              ownerName={owner.displayName}
              stats={stats}
              recentProjects={projects.slice(0, 6)}
              recentLogs={recentLogs}
              agents={agents}
              providers={providers}
              modelCatalogSummary={modelSummary}
              loading={loadingData}
              onOpenProject={handleOpenProject}
              onCreateProject={handleCreateProjectIntent}
              onNavigate={navigateTo}
            />
          )}

          {activeTab === 'chat' && (
            <ChatWorkspaceView
              agents={agents}
              providers={providers}
              onRefreshProjects={loadAllPlatformData}
              onOpenProject={(projId) => {
                setSelectedProjectId(projId);
                setActiveTab('development');
              }}
            />
          )}

          {activeTab === 'agents' && (
            <AgentsView
              agents={agents}
              providers={providers}
              recentTasks={recentTasks}
              onRefresh={loadAllPlatformData}
            />
          )}

          {activeTab === 'models' && (
            <ModelLibraryView
              agents={agents}
              providers={providers}
              onRefreshPlatform={loadAllPlatformData}
            />
          )}

          {activeTab === 'providers' && (
            <ProvidersView
              providers={providers}
              onRefresh={loadAllPlatformData}
            />
          )}

          {activeTab === 'workspace' && (
            <WorkspaceView
              projects={projects}
              selectedProjectId={selectedProjectId}
              showCreateModal={showCreateProject}
              onSetShowCreateModal={setShowCreateProject}
              onSelectProject={setSelectedProjectId}
              onRefreshProjects={loadAllPlatformData}
              onNavigate={navigateTo}
            />
          )}

          {activeTab === 'development' && (
            <DevelopmentCenterView
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onRefreshProjects={loadAllPlatformData}
              onCreateProject={handleCreateProjectIntent}
            />
          )}

          {activeTab === 'preview' && (
            <LivePreviewView
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onCreateProject={handleCreateProjectIntent}
            />
          )}

          {activeTab === 'testing' && (
            <TestingCenterView
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onCreateProject={handleCreateProjectIntent}
            />
          )}

          {activeTab === 'android' && (
            <AndroidExportView
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onRefreshProjects={loadAllPlatformData}
            />
          )}

          {activeTab === 'source' && (
            <SourceCodeView
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onCreateProject={handleCreateProjectIntent}
            />
          )}

          {activeTab === 'publishing' && (
            <PublishingCenterView
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onCreateProject={handleCreateProjectIntent}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              owner={owner}
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onRefreshProjects={loadAllPlatformData}
              onSignOut={handleSignOut}
            />
          )}
        </main>
      </div>

      {/* Android Mobile Slide-Up All-Modules Sheet */}
      {mobileMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="All Platform Modules"
          className="md:hidden fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <div className="w-full himilo-surface rounded-t-3xl max-h-[85vh] overflow-y-auto p-5 space-y-4">
            <div className="w-10 h-1.5 bg-white/15 rounded-full mx-auto" />
            <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
              <div>
                <h2 className="font-display text-base font-extrabold tracking-[0.03em] text-[#F4F6F5]">
                  HIMILO AI MODULES
                </h2>
                <p className="text-xs text-[#A1ABA6]">Owner: {owner.displayName}</p>
              </div>
              <button
                type="button"
                aria-label="Close modules drawer"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#111614] border border-white/10 inline-flex items-center justify-center text-[#A1ABA6] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`min-h-[48px] px-3.5 py-2.5 rounded-xl font-display text-xs font-bold flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                        : 'bg-[#050807] border border-white/[0.08] text-[#CBD5D0]'
                    }`}
                  >
                    <Icon className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleCreateProjectIntent}
                className={uiTokens.btnPrimary}
              >
                <Plus className="w-4 h-4" />
                <span>New Project</span>
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className={uiTokens.btnSecondary}
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Thumb-Zone Bar (56px, total fixed height < 15% of mobile screen) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 himilo-glass border-t border-white/[0.08] grid grid-cols-5 items-center"
      >
        {mobileQuickTabs.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigateTo(item.id)}
              className={`h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 font-display text-[10px] font-bold tracking-tight cursor-pointer ${
                active ? 'text-emerald-400' : 'text-[#A1ABA6]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-[64px]">{item.shortLabel}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className={`h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 font-display text-[10px] font-bold tracking-tight cursor-pointer ${
            mobileMenuOpen ||
            !mobileQuickTabs.some((t) => t.id === activeTab)
              ? 'text-emerald-400'
              : 'text-[#A1ABA6]'
          }`}
        >
          <Menu className="w-4 h-4" />
          <span>Modules</span>
        </button>
      </nav>
    </div>
  );
}
