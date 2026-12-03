import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  RefreshCw,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Download,
  Power,
  Play,
  ExternalLink,
  ShieldCheck,
  Cpu,
  Link2,
  Bot,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { api } from '../api/client';
import {
  AiAgentRecord,
  AiModelRecord,
  AiProviderRecord,
  ModelBenchmarkRecord,
  ModelCategoryMeta,
  ModelCompatibilityReport,
  ModelSyncRunRecord,
  ServerHardwareProfile,
} from '../types';
import {
  ModalDialog,
  PageHeader,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface ModelLibraryViewProps {
  agents: AiAgentRecord[];
  providers: AiProviderRecord[];
  onRefreshPlatform: () => Promise<void>;
}

const STATUS_TABS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'connected', label: 'Connected API' },
  { id: 'downloaded', label: 'Downloaded' },
  { id: 'installed', label: 'Installed' },
  { id: 'available', label: 'Available' },
  { id: 'discovered', label: 'Discovered' },
  { id: 'unsupported', label: 'Unsupported' },
];

const SOURCE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All Registries' },
  { id: 'huggingface', label: 'Hugging Face' },
  { id: 'openrouter', label: 'OpenRouter' },
  { id: 'ollama', label: 'Ollama' },
  { id: 'github', label: 'GitHub' },
  { id: 'google_gemini', label: 'Google Gemini' },
  { id: 'custom', label: 'Custom Endpoint' },
];

export const ModelLibraryView: React.FC<ModelLibraryViewProps> = ({
  agents,
  providers,
  onRefreshPlatform,
}) => {
  const [models, setModels] = useState<AiModelRecord[]>([]);
  const [categories, setCategories] = useState<ModelCategoryMeta[]>([]);
  const [counts, setCounts] = useState<{
    total: number;
    byCategory: Record<string, number>;
    byStatus: Record<string, number>;
    bySource: Record<string, number>;
  } | null>(null);
  const [hardware, setHardware] = useState<ServerHardwareProfile | null>(null);
  const [lastSync, setLastSync] = useState<ModelSyncRunRecord | null>(null);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 24,
    totalFiltered: 0,
    totalCatalog: 0,
  });

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [source, setSource] = useState('all');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('rank');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [showImport, setShowImport] = useState(false);
  const [importRegistry, setImportRegistry] = useState<
    'huggingface' | 'ollama' | 'openrouter' | 'custom'
  >('huggingface');
  const [importExternalId, setImportExternalId] = useState('');
  const [importName, setImportName] = useState('');
  const [importCategory, setImportCategory] = useState('');
  const [importBaseUrl, setImportBaseUrl] = useState('');
  const [importProviderSlug, setImportProviderSlug] = useState('');
  const [importing, setImporting] = useState(false);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detailModel, setDetailModel] = useState<AiModelRecord | null>(null);
  const [detailCompatibility, setDetailCompatibility] =
    useState<ModelCompatibilityReport | null>(null);
  const [detailBenchmarks, setDetailBenchmarks] = useState<
    ModelBenchmarkRecord[]
  >([]);
  const [connectProviderSlug, setConnectProviderSlug] = useState(
    providers[0]?.slug || 'gemini',
  );
  const [connectApiModelId, setConnectApiModelId] = useState('');
  const [benchmarkSuite, setBenchmarkSuite] = useState<
    | 'coding_generation'
    | 'architecture_reasoning'
    | 'bug_diagnosis'
    | 'ui_component'
  >('coding_generation');
  const [assignAgentCode, setAssignAgentCode] = useState(
    agents[0]?.code || 'backend',
  );
  const [versionInput, setVersionInput] = useState('');
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const fetchModels = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        search,
        category,
        source,
        status,
        sort,
        page: String(page),
        pageSize: '24',
      });
      const res = await api.request<{
        categories: ModelCategoryMeta[];
        models: AiModelRecord[];
        pagination: {
          page: number;
          pageSize: number;
          totalFiltered: number;
          totalCatalog: number;
        };
        counts: {
          total: number;
          byCategory: Record<string, number>;
          byStatus: Record<string, number>;
          bySource: Record<string, number>;
        };
        hardware: ServerHardwareProfile;
        lastSync: ModelSyncRunRecord | null;
      }>(`/api/models?${qs.toString()}`);

      setCategories(res.categories);
      setModels(res.models);
      setPagination(res.pagination);
      setCounts(res.counts);
      setHardware(res.hardware);
      setLastSync(res.lastSync);

      if (!selectedId && res.models.length > 0) {
        setSelectedId(res.models[0].id);
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to load AI Model Library.',
      });
    } finally {
      setLoading(false);
    }
  }, [search, category, source, status, sort, page, selectedId]);

  useEffect(() => {
    fetchModels();
  }, [fetchModels]);

  const loadModelDetail = useCallback(async (id: number) => {
    try {
      const res = await api.request<{
        model: AiModelRecord;
        benchmarks: ModelBenchmarkRecord[];
        compatibility: ModelCompatibilityReport;
      }>(`/api/models/${id}`);
      setDetailModel(res.model);
      setDetailBenchmarks(res.benchmarks);
      setDetailCompatibility(res.compatibility);
      setConnectApiModelId(res.model.apiModelId || res.model.externalId);
      if (res.model.providerSlug) {
        setConnectProviderSlug(res.model.providerSlug);
      }
      setVersionInput(res.model.activeVersion);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    if (selectedId) {
      loadModelDetail(selectedId);
    }
  }, [selectedId, loadModelDetail]);

  const handleSyncRegistries = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await api.request<{
        discoveredCount: number;
        insertedCount: number;
        updatedCount: number;
      }>('/api/models/sync', { method: 'POST', body: JSON.stringify({}) });
      await fetchModels();
      setFeedback({
        type: 'ok',
        text: `Synced ${res.discoveredCount.toLocaleString()} real models (${res.insertedCount} new, ${res.updatedCount} updated).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Registry sync failed.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleImportModel = async (e: React.FormEvent) => {
    e.preventDefault();
    setImporting(true);
    setFeedback(null);
    try {
      const res = await api.request<{ model: AiModelRecord }>(
        '/api/models/import',
        {
          method: 'POST',
          body: JSON.stringify({
            sourceRegistry: importRegistry,
            externalId: importExternalId,
            name: importName || undefined,
            category: importCategory || undefined,
            baseUrl: importBaseUrl || undefined,
            providerSlug: importProviderSlug || undefined,
          }),
        },
      );
      setImportExternalId('');
      setImportName('');
      setShowImport(false);
      setSelectedId(res.model.id);
      await fetchModels();
      await loadModelDetail(res.model.id);
      setFeedback({
        type: 'ok',
        text: `Imported "${res.model.name}" (${res.model.lifecycleStatus}).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Import failed.',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleVerify = async (id: number) => {
    setActionBusy('verify');
    setFeedback(null);
    try {
      const res = await api.request<{
        model: AiModelRecord;
        report: ModelCompatibilityReport;
      }>(`/api/models/${id}/verify`, { method: 'POST' });
      setDetailModel(res.model);
      setDetailCompatibility(res.report);
      await fetchModels();
      setFeedback({
        type: res.report.compatible ? 'ok' : 'err',
        text: `Compatibility verified: ${res.report.summary}`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Verification failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const handleDownload = async (id: number) => {
    setActionBusy('download');
    setFeedback(null);
    try {
      const res = await api.request<{
        model: AiModelRecord;
        downloadedFiles: string[];
        totalBytes: number;
      }>(`/api/models/${id}/download`, { method: 'POST' });
      setDetailModel(res.model);
      await fetchModels();
      setFeedback({
        type: 'ok',
        text: `Downloaded ${res.downloadedFiles.join(', ')} (${res.totalBytes.toLocaleString()} bytes) with SHA-256 verification.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Download failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const handleConnect = async (id: number, activate: boolean) => {
    setActionBusy('connect');
    setFeedback(null);
    try {
      await api.request(`/api/models/${id}/connect`, {
        method: 'POST',
        body: JSON.stringify({
          providerSlug: connectProviderSlug,
          apiModelId: connectApiModelId,
          activate,
        }),
      });
      await Promise.all([
        loadModelDetail(id),
        fetchModels(),
        onRefreshPlatform(),
      ]);
      setFeedback({
        type: 'ok',
        text: `Connected model to "${connectProviderSlug}" (${connectApiModelId}).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Connection failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const handleToggleActive = async (m: AiModelRecord) => {
    setActionBusy('toggle');
    setFeedback(null);
    const nextStatus =
      m.lifecycleStatus === 'active'
        ? m.providerSlug
          ? 'connected'
          : 'available'
        : 'active';
    try {
      await api.request(`/api/models/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ lifecycleStatus: nextStatus }),
      });
      await Promise.all([loadModelDetail(m.id), fetchModels()]);
      setFeedback({
        type: 'ok',
        text:
          nextStatus === 'active'
            ? `"${m.name}" activated for automatic orchestrator routing.`
            : `"${m.name}" deactivated from automatic routing.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'State update failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveVersion = async (id: number) => {
    if (!versionInput.trim()) return;
    setActionBusy('version');
    try {
      await api.request(`/api/models/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ activeVersion: versionInput.trim() }),
      });
      await loadModelDetail(id);
      setFeedback({
        type: 'ok',
        text: `Active version updated to "${versionInput.trim()}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Version update failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const handleBenchmark = async (id: number) => {
    setActionBusy('benchmark');
    setFeedback(null);
    try {
      const res = await api.request<{ benchmark: ModelBenchmarkRecord }>(
        `/api/models/${id}/benchmark`,
        {
          method: 'POST',
          body: JSON.stringify({ suiteName: benchmarkSuite }),
        },
      );
      await Promise.all([loadModelDetail(id), fetchModels()]);
      setFeedback({
        type: 'ok',
        text: `Live benchmark completed: Score ${res.benchmark.score}/100 · ${res.benchmark.latencyMs}ms · ${res.benchmark.tokensPerSec} tok/s.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Benchmark failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const handleAssignAgent = async (id: number) => {
    setActionBusy('assign');
    setFeedback(null);
    try {
      await api.request(`/api/models/${id}/assign-agent`, {
        method: 'POST',
        body: JSON.stringify({ agentCode: assignAgentCode }),
      });
      await Promise.all([
        loadModelDetail(id),
        fetchModels(),
        onRefreshPlatform(),
      ]);
      setFeedback({
        type: 'ok',
        text: `Assigned model to agent "${assignAgentCode}" and synchronized provider settings.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Agent assignment failed.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const totalPages = Math.max(
    1,
    Math.ceil(pagination.totalFiltered / pagination.pageSize),
  );

  const statusTextClass = (st: string) => {
    if (st === 'active') return 'text-emerald-400';
    if (st === 'connected' || st === 'installed') return 'text-emerald-300';
    if (st === 'downloaded') return 'text-sky-300';
    if (st === 'available') return 'text-[#F4F6F5]';
    if (st === 'unsupported') return 'text-red-400';
    return 'text-[#A1ABA6]';
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Model Library"
        subtitle={`Scalable catalog of ${(counts?.total ?? 0).toLocaleString()} real AI models across Hugging Face, OpenRouter, Ollama, GitHub, and Gemini.`}
        actions={
          <>
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className={uiTokens.btnSecondary}
            >
              <Plus className="w-4 h-4 text-emerald-400" />
              <span>Import Model</span>
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={handleSyncRegistries}
              className={uiTokens.btnPrimary}
            >
              <RefreshCw
                className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`}
              />
              <span>
                {syncing ? 'Syncing Registries...' : 'Sync Live Registries'}
              </span>
            </button>
          </>
        }
      />

      {hardware && (
        <SurfaceCard className="!p-4">
          <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[#CBD5D0]">
              <span className="inline-flex items-center gap-2 font-display font-bold text-[#F4F6F5]">
                <Cpu className="w-4 h-4 text-emerald-400" />
                Server Hardware Profile
              </span>
              <span className="font-mono tabular-nums">
                {hardware.cpuCores} vCPU ({hardware.arch})
              </span>
              <span className="font-mono tabular-nums">
                {hardware.freeRamGb} / {hardware.totalRamGb} GB RAM free
              </span>
              <span className="font-mono tabular-nums">
                {hardware.diskFreeGb} GB Disk free
              </span>
              <span
                className={
                  hardware.hasGpu ? 'text-emerald-400' : 'text-amber-300'
                }
              >
                GPU: {hardware.hasGpu ? 'Detected' : 'CPU-Only Host'}
              </span>
              <span
                className={
                  hardware.ollamaInstalled
                    ? 'text-emerald-400'
                    : 'text-[#A1ABA6]'
                }
              >
                Daemon:{' '}
                {hardware.ollamaInstalled ? 'Ollama Active' : 'Not Installed'}
              </span>
            </div>
            {lastSync && (
              <div className="text-[#717B76] font-mono tabular-nums">
                Last Sync: {lastSync.discoveredCount.toLocaleString()} indexed
              </div>
            )}
          </div>
        </SurfaceCard>
      )}

      {feedback && (
        <StatusNotice
          type={feedback.type}
          text={feedback.text}
          onDismiss={() => setFeedback(null)}
        />
      )}

      <ModalDialog
        open={showImport}
        onClose={() => setShowImport(false)}
        title="Import Model from Registry or Endpoint"
        subtitle="Verify upstream repository metadata, license, and hardware fit before indexing."
      >
        <form onSubmit={handleImportModel} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="import-registry" className={uiTokens.label}>
                Source Registry
              </label>
              <select
                id="import-registry"
                value={importRegistry}
                onChange={(e) =>
                  setImportRegistry(
                    e.target.value as
                      | 'huggingface'
                      | 'ollama'
                      | 'openrouter'
                      | 'custom',
                  )
                }
                className={uiTokens.select}
              >
                <option value="huggingface">Hugging Face (owner/repo)</option>
                <option value="ollama">Ollama Library (slug:tag)</option>
                <option value="openrouter">OpenRouter (provider/model)</option>
                <option value="custom">Custom HTTPS Endpoint</option>
              </select>
            </div>

            <div>
              <label htmlFor="import-external-id" className={uiTokens.label}>
                Model ID / Repository Path
              </label>
              <input
                id="import-external-id"
                type="text"
                required
                placeholder="Qwen/Qwen2.5-Coder-7B-Instruct"
                value={importExternalId}
                onChange={(e) => setImportExternalId(e.target.value)}
                className={`${uiTokens.input} font-mono`}
              />
            </div>

            <div>
              <label htmlFor="import-display-name" className={uiTokens.label}>
                Display Name (Optional)
              </label>
              <input
                id="import-display-name"
                type="text"
                placeholder="Auto-detected from registry"
                value={importName}
                onChange={(e) => setImportName(e.target.value)}
                className={uiTokens.input}
              />
            </div>

            <div>
              <label htmlFor="import-category" className={uiTokens.label}>
                Category Override (Optional)
              </label>
              <select
                id="import-category"
                value={importCategory}
                onChange={(e) => setImportCategory(e.target.value)}
                className={uiTokens.select}
              >
                <option value="">Auto-classify by specialization</option>
                {categories.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            {importRegistry === 'custom' && (
              <div className="sm:col-span-2">
                <label htmlFor="import-base-url" className={uiTokens.label}>
                  HTTPS Base URL
                </label>
                <input
                  id="import-base-url"
                  type="url"
                  placeholder="https://api.example.com/v1"
                  value={importBaseUrl}
                  onChange={(e) => setImportBaseUrl(e.target.value)}
                  className={`${uiTokens.input} font-mono`}
                />
              </div>
            )}

            <div className="sm:col-span-2">
              <label htmlFor="import-provider-link" className={uiTokens.label}>
                Bind API Provider (Optional)
              </label>
              <select
                id="import-provider-link"
                value={importProviderSlug}
                onChange={(e) => setImportProviderSlug(e.target.value)}
                className={uiTokens.select}
              >
                <option value="">None (Inspect / Download First)</option>
                {providers.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className={uiTokens.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={importing}
              className={uiTokens.btnPrimary}
            >
              {importing ? 'Verifying & Importing...' : 'Verify & Import Model'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* 8 Software-Dev Categories Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {categories.map((cat) => {
          const count = counts?.byCategory[cat.code] ?? 0;
          const active = category === cat.code;
          return (
            <button
              key={cat.code}
              type="button"
              onClick={() => {
                setCategory(active ? 'all' : cat.code);
                setPage(1);
              }}
              className={`text-left p-4 rounded-2xl border transition-all duration-150 cursor-pointer min-h-[76px] ${
                active
                  ? 'bg-emerald-500/12 border-emerald-500/45 text-white'
                  : 'himilo-surface hover:border-white/20 text-[#CBD5D0]'
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xl font-bold font-mono tabular-nums text-[#F4F6F5]">
                  {count}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#717B76]">
                  Target {cat.targetMin}+
                </span>
              </div>
              <div className="font-display text-xs font-bold mt-1.5 truncate text-[#F4F6F5]">
                {cat.label}
              </div>
            </button>
          );
        })}
      </div>

      {/* Lifecycle Status Filter Strip */}
      <div className="flex flex-wrap items-center gap-1.5 himilo-surface rounded-2xl p-1.5">
        {STATUS_TABS.map((t) => {
          const active = status === t.id;
          const count =
            t.id === 'all'
              ? (counts?.total ?? 0)
              : (counts?.byStatus[t.id] ?? 0);
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setStatus(t.id);
                setPage(1);
              }}
              className={`min-h-[38px] px-3 rounded-xl font-display text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                active
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'text-[#A1ABA6] hover:text-white'
              }`}
            >
              <span>{t.label}</span>
              <span className="font-mono tabular-nums text-[#717B76]">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search, Registry & Ranking Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-6 relative">
          <Search className="w-4 h-4 text-[#717B76] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label="Search AI models"
            placeholder="Search by model name, Hugging Face repo, creator, or capability..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className={`${uiTokens.input} pl-10`}
          />
        </div>

        <div className="sm:col-span-3">
          <select
            aria-label="Filter by registry source"
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setPage(1);
            }}
            className={uiTokens.select}
          >
            {SOURCE_OPTIONS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-3">
          <select
            aria-label="Sort models"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            className={uiTokens.select}
          >
            <option value="rank">Rank: Benchmark &amp; Active</option>
            <option value="downloads">Sort: Most Downloads</option>
            <option value="context">Sort: Largest Context</option>
            <option value="latency">Sort: Lowest Latency</option>
          </select>
        </div>
      </div>

      {/* Master-Detail Catalog & Control Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <SurfaceCard noPadding className="lg:col-span-7">
          <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between text-xs text-[#A1ABA6]">
            <span className="font-mono tabular-nums">
              Showing {models.length} of{' '}
              {pagination.totalFiltered.toLocaleString()} matches
            </span>
            {category !== 'all' && (
              <button
                type="button"
                onClick={() => setCategory('all')}
                className="font-display font-semibold text-emerald-400 hover:underline cursor-pointer"
              >
                Clear category filter
              </button>
            )}
          </div>

          {loading ? (
            <div className="p-10 text-center text-sm text-[#A1ABA6]">
              Querying PostgreSQL Model Library...
            </div>
          ) : models.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-[#A1ABA6]">
                No models match the active filters.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCategory('all');
                  setSource('all');
                  setStatus('all');
                }}
                className={uiTokens.btnSecondary}
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {models.map((m) => {
                const isSelected = selectedId === m.id;
                const catLabel =
                  categories
                    .find((c) => c.code === m.category)
                    ?.label.replace(' Models', '') || m.category;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedId(m.id)}
                    className={`w-full text-left px-5 py-4 transition-colors cursor-pointer ${
                      isSelected ? 'bg-emerald-500/10' : 'hover:bg-white/[0.025]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-display text-sm font-bold text-[#F4F6F5] truncate">
                          {m.name}
                        </div>
                        <div className="text-xs text-[#A1ABA6] mt-1 flex flex-wrap items-center gap-x-2">
                          <span className="font-mono text-[#CBD5D0]">
                            {m.sourceRegistry}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{catLabel}</span>
                          {m.parameterSize && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{m.parameterSize}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {(m.contextLength / 1000).toFixed(0)}k ctx
                          </span>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`text-xs font-mono font-semibold ${statusTextClass(m.lifecycleStatus)}`}
                        >
                          {m.lifecycleStatus}
                        </div>
                        {typeof m.benchmarkScore === 'number' && (
                          <div className="text-[11px] font-mono tabular-nums text-[#717B76] mt-0.5">
                            Score {m.benchmarkScore}/100
                          </div>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="px-5 py-3.5 border-t border-white/[0.08] flex items-center justify-between text-xs">
            <span className="text-[#A1ABA6] font-mono tabular-nums">
              Page {page} / {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className={uiTokens.btnCompact}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className={uiTokens.btnCompact}
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </SurfaceCard>

        <aside className="lg:col-span-5 himilo-surface rounded-2xl p-5 sm:p-6 space-y-5">
          {!detailModel ? (
            <div className="py-12 text-center text-sm text-[#A1ABA6]">
              Select any model from the catalog to inspect hardware compatibility, versions, benchmarks, or agent bindings.
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-display text-lg font-bold text-[#F4F6F5] break-words">
                    {detailModel.name}
                  </h3>
                  <a
                    href={detailModel.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open upstream registry page"
                    className="font-display text-xs font-semibold text-emerald-400 hover:underline inline-flex items-center gap-1 shrink-0 min-h-[32px]"
                  >
                    <span>Registry</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
                <div className="text-xs font-mono text-[#A1ABA6] break-all">
                  {detailModel.externalId}
                </div>
                <p className="text-xs text-[#CBD5D0] leading-relaxed pt-1">
                  {detailModel.description}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-white/[0.08] text-xs">
                <div>
                  <div className="text-[#717B76]">Status</div>
                  <div
                    className={`font-mono font-semibold mt-0.5 ${statusTextClass(detailModel.lifecycleStatus)}`}
                  >
                    {detailModel.lifecycleStatus}
                  </div>
                </div>
                <div>
                  <div className="text-[#717B76]">License</div>
                  <div className="font-mono text-[#F4F6F5] mt-0.5 truncate">
                    {detailModel.license}
                  </div>
                </div>
                <div>
                  <div className="text-[#717B76]">Context / Size</div>
                  <div className="font-mono tabular-nums text-[#F4F6F5] mt-0.5">
                    {detailModel.contextLength.toLocaleString()} tok ·{' '}
                    {detailModel.parameterSize || 'Standard'}
                  </div>
                </div>
                <div>
                  <div className="text-[#717B76]">Est. RAM / Disk</div>
                  <div className="font-mono tabular-nums text-[#F4F6F5] mt-0.5">
                    {detailModel.estimatedRamGb ?? 0} GB RAM ·{' '}
                    {detailModel.estimatedDiskGb ?? 0} GB Disk
                  </div>
                </div>
              </div>

              {/* Compatibility Verification Checks */}
              <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-xs font-bold text-[#F4F6F5] inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    Compatibility Verification
                  </span>
                  <button
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={() => handleVerify(detailModel.id)}
                    className={uiTokens.btnCompact}
                  >
                    {actionBusy === 'verify' ? 'Checking...' : 'Re-Check'}
                  </button>
                </div>

                {detailCompatibility && (
                  <div className="space-y-1.5 text-xs">
                    {detailCompatibility.checks.map((chk) => (
                      <div key={chk.name} className="flex items-start gap-2">
                        {chk.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <span className="text-[#F4F6F5] font-medium">
                            {chk.name}:{' '}
                          </span>
                          <span className="text-[#A1ABA6]">{chk.detail}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Activation & Artifact Download */}
              <div className="pt-3 border-t border-white/[0.08] flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={actionBusy !== null}
                  onClick={() => handleToggleActive(detailModel)}
                  className={
                    detailModel.lifecycleStatus === 'active'
                      ? `${uiTokens.btnSecondary} flex-1`
                      : `${uiTokens.btnPrimary} flex-1`
                  }
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>
                    {detailModel.lifecycleStatus === 'active'
                      ? 'Deactivate'
                      : 'Activate for Routing'}
                  </span>
                </button>

                {detailModel.deploymentType === 'open_weight' && (
                  <button
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={() => handleDownload(detailModel.id)}
                    className={uiTokens.btnSecondary}
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-400" />
                    <span>
                      {actionBusy === 'download'
                        ? 'Downloading...'
                        : detailModel.downloadedBytes
                          ? 'Re-Download Artifacts'
                          : 'Download Artifacts'}
                    </span>
                  </button>
                )}
              </div>

              {detailModel.checksumSha256 && (
                <div className="text-[11px] font-mono text-[#A1ABA6] break-all">
                  Stored: {detailModel.localStoragePath} ·{' '}
                  {(detailModel.downloadedBytes ?? 0).toLocaleString()} bytes ·
                  SHA-256: {detailModel.checksumSha256.slice(0, 16)}...
                </div>
              )}

              {/* Hosted API Connection */}
              <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                <div className="font-display text-xs font-bold text-[#F4F6F5] inline-flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Configure Hosted Provider Route</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    aria-label="Target API Provider"
                    value={connectProviderSlug}
                    onChange={(e) => setConnectProviderSlug(e.target.value)}
                    className={uiTokens.selectCompact}
                  >
                    {providers.map((p) => (
                      <option key={p.slug} value={p.slug}>
                        {p.name} ({p.status})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    aria-label="Provider API Model ID"
                    value={connectApiModelId}
                    onChange={(e) => setConnectApiModelId(e.target.value)}
                    className={`${uiTokens.inputCompact} font-mono`}
                  />
                </div>
                <button
                  type="button"
                  disabled={actionBusy !== null}
                  onClick={() => handleConnect(detailModel.id, true)}
                  className={`${uiTokens.btnCompact} w-full`}
                >
                  {actionBusy === 'connect'
                    ? 'Connecting...'
                    : 'Connect & Activate API Route'}
                </button>
              </div>

              {/* Version Management */}
              <div className="pt-3 border-t border-white/[0.08] space-y-2">
                <label
                  htmlFor="model-version-tag"
                  className="block font-display text-xs font-bold text-[#F4F6F5]"
                >
                  Active Version / Quantization Tag
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="model-version-tag"
                    type="text"
                    value={versionInput}
                    onChange={(e) => setVersionInput(e.target.value)}
                    className={`${uiTokens.inputCompact} font-mono flex-1`}
                  />
                  <button
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={() => handleSaveVersion(detailModel.id)}
                    className={uiTokens.btnCompact}
                  >
                    Set Version
                  </button>
                </div>
              </div>

              {/* Live Benchmarking */}
              <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                <div className="font-display text-xs font-bold text-[#F4F6F5] inline-flex items-center gap-1.5">
                  <Play className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Live Performance Benchmark</span>
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <select
                    aria-label="Benchmark Suite"
                    value={benchmarkSuite}
                    onChange={(e) =>
                      setBenchmarkSuite(
                        e.target.value as
                          | 'coding_generation'
                          | 'architecture_reasoning'
                          | 'bug_diagnosis'
                          | 'ui_component',
                      )
                    }
                    className={`${uiTokens.selectCompact} flex-1`}
                  >
                    <option value="coding_generation">TypeScript Coding</option>
                    <option value="architecture_reasoning">
                      System Architecture
                    </option>
                    <option value="bug_diagnosis">Bug Diagnosis</option>
                    <option value="ui_component">
                      Accessible UI Component
                    </option>
                  </select>
                  <button
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={() => handleBenchmark(detailModel.id)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#040605] font-display font-bold text-xs cursor-pointer shrink-0"
                  >
                    {actionBusy === 'benchmark'
                      ? 'Testing...'
                      : 'Run Benchmark'}
                  </button>
                </div>

                {detailBenchmarks.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {detailBenchmarks.slice(0, 3).map((b) => (
                      <div
                        key={b.id}
                        className="text-[11px] flex items-center justify-between gap-2 text-[#CBD5D0] font-mono tabular-nums"
                      >
                        <span className="truncate">{b.suiteName}</span>
                        <span>
                          {b.score}/100 · {b.latencyMs}ms · {b.tokensPerSec}{' '}
                          tok/s
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Agent Assignment */}
              <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                <div className="font-display text-xs font-bold text-[#F4F6F5] inline-flex items-center gap-1.5">
                  <Bot className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Assign to Specialized Agent</span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Select Specialized Agent"
                    value={assignAgentCode}
                    onChange={(e) => setAssignAgentCode(e.target.value)}
                    className={`${uiTokens.selectCompact} flex-1`}
                  >
                    {agents.map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={() => handleAssignAgent(detailModel.id)}
                    className={uiTokens.btnCompact}
                  >
                    Assign
                  </button>
                </div>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
};
