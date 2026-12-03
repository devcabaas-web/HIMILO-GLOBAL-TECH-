import React, { useState } from 'react';
import { Plus, RefreshCw, Trash2, Power } from 'lucide-react';
import { api } from '../api/client';
import { AiProviderRecord } from '../types';
import {
  ModalDialog,
  PageHeader,
  StatusNotice,
  uiTokens,
} from './ui/DesignSystem';

interface ProvidersViewProps {
  providers: AiProviderRecord[];
  onRefresh: () => Promise<void>;
}

const PROVIDER_DEFAULTS: Record<
  string,
  { label: string; models: string[]; baseUrl: string }
> = {
  openrouter: {
    label: 'OpenRouter Gateway',
    models: [
      'qwen/qwen-2.5-coder-32b-instruct',
      'anthropic/claude-3.7-sonnet',
      'deepseek/deepseek-r1',
    ],
    baseUrl: 'https://openrouter.ai/api/v1',
  },
  openai: {
    label: 'OpenAI',
    models: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
    baseUrl: 'https://api.openai.com/v1',
  },
  anthropic: {
    label: 'Anthropic Claude',
    models: ['claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    baseUrl: 'https://api.anthropic.com',
  },
  deepseek: {
    label: 'DeepSeek',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    baseUrl: 'https://api.deepseek.com/v1',
  },
  mistral: {
    label: 'Mistral AI',
    models: ['mistral-large-latest', 'codestral-latest'],
    baseUrl: 'https://api.mistral.ai/v1',
  },
  openai_compatible: {
    label: 'Custom OpenAI-Compatible',
    models: ['llama-3.3-70b-versatile'],
    baseUrl: 'https://api.groq.com/openai/v1',
  },
};

export const ProvidersView: React.FC<ProvidersViewProps> = ({
  providers,
  onRefresh,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [providerType, setProviderType] = useState('openrouter');
  const [name, setName] = useState(PROVIDER_DEFAULTS.openrouter.label);
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(PROVIDER_DEFAULTS.openrouter.baseUrl);
  const [defaultModel, setDefaultModel] = useState(
    PROVIDER_DEFAULTS.openrouter.models[0],
  );
  const [fallbackSlug, setFallbackSlug] = useState('gemini');
  const [testingSlug, setTestingSlug] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const handleTypeChange = (nextType: string) => {
    setProviderType(nextType);
    const preset = PROVIDER_DEFAULTS[nextType];
    if (preset) {
      setName(preset.label);
      setBaseUrl(preset.baseUrl);
      setDefaultModel(preset.models[0]);
    }
  };

  const handleAddProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const preset = PROVIDER_DEFAULTS[providerType];
      const models = preset
        ? Array.from(new Set([defaultModel, ...preset.models]))
        : [defaultModel];
      await api.request('/api/providers', {
        method: 'POST',
        body: JSON.stringify({
          name,
          providerType,
          apiKey,
          baseUrl,
          defaultModel,
          availableModels: models,
          fallbackProviderSlug: fallbackSlug,
        }),
      });
      setApiKey('');
      setShowAdd(false);
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: `Added "${name}". Credentials encrypted on server. Run Test Connection to verify.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to add provider.',
      });
    }
  };

  const handleTest = async (slug: string) => {
    setTestingSlug(slug);
    setFeedback(null);
    try {
      const res = await api.request<{
        ok: boolean;
        latencyMs?: number;
        modelUsed?: string;
        error?: string;
      }>(`/api/providers/${slug}/test`, { method: 'POST' });
      await onRefresh();
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: `Live test succeeded for ${slug} (${res.modelUsed}) in ${res.latencyMs}ms.`,
        });
      } else {
        setFeedback({
          type: 'err',
          text: `Live test failed for ${slug}: ${res.error}`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Connection test error.',
      });
    } finally {
      setTestingSlug(null);
    }
  };

  const handleToggle = async (p: AiProviderRecord) => {
    await api.request(`/api/providers/${p.slug}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled: !p.enabled }),
    });
    await onRefresh();
  };

  const handleModelChange = async (slug: string, model: string) => {
    await api.request(`/api/providers/${slug}`, {
      method: 'PATCH',
      body: JSON.stringify({ defaultModel: model }),
    });
    await onRefresh();
  };

  const handleDelete = async (slug: string) => {
    await api.request(`/api/providers/${slug}`, { method: 'DELETE' });
    await onRefresh();
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="API Manager"
        subtitle="Manage multi-provider AI endpoints, AES-256-GCM encrypted server credentials, live connection probes, fallback chains, and token usage."
        actions={
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className={uiTokens.btnPrimary}
          >
            <Plus className="w-4 h-4" />
            <span>Add AI Provider</span>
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

      <ModalDialog
        open={showAdd}
        onClose={() => setShowAdd(false)}
        title="Connect External AI Provider"
        subtitle="API credentials are encrypted server-side with AES-256-GCM and never exposed to client code."
      >
        <form onSubmit={handleAddProvider} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="add-provider-type" className={uiTokens.label}>
                Provider Type
              </label>
              <select
                id="add-provider-type"
                value={providerType}
                onChange={(e) => handleTypeChange(e.target.value)}
                className={uiTokens.select}
              >
                <option value="openrouter">OpenRouter (460+ Models)</option>
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic Claude</option>
                <option value="deepseek">DeepSeek</option>
                <option value="mistral">Mistral AI</option>
                <option value="openai_compatible">Custom OpenAI-Compatible</option>
              </select>
            </div>

            <div>
              <label htmlFor="add-provider-name" className={uiTokens.label}>
                Display Name
              </label>
              <input
                id="add-provider-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={uiTokens.input}
              />
            </div>

            <div>
              <label htmlFor="add-provider-key" className={uiTokens.label}>
                API Credential
              </label>
              <input
                id="add-provider-key"
                type="password"
                required
                placeholder="sk-..."
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className={`${uiTokens.input} font-mono`}
              />
            </div>

            <div>
              <label htmlFor="add-provider-model" className={uiTokens.label}>
                Default Model
              </label>
              <input
                id="add-provider-model"
                type="text"
                required
                value={defaultModel}
                onChange={(e) => setDefaultModel(e.target.value)}
                className={`${uiTokens.input} font-mono`}
              />
            </div>

            <div>
              <label htmlFor="add-provider-url" className={uiTokens.label}>
                HTTPS Endpoint Base URL
              </label>
              <input
                id="add-provider-url"
                type="url"
                required
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className={`${uiTokens.input} font-mono`}
              />
            </div>

            <div>
              <label htmlFor="add-provider-fallback" className={uiTokens.label}>
                Fallback Provider
              </label>
              <select
                id="add-provider-fallback"
                value={fallbackSlug}
                onChange={(e) => setFallbackSlug(e.target.value)}
                className={uiTokens.select}
              >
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
              onClick={() => setShowAdd(false)}
              className={uiTokens.btnSecondary}
            >
              Cancel
            </button>
            <button type="submit" className={uiTokens.btnPrimary}>
              Save Provider
            </button>
          </div>
        </form>
      </ModalDialog>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {providers.map((p) => (
          <div
            key={p.slug}
            className="himilo-surface rounded-2xl p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-display text-lg font-bold text-[#F4F6F5] truncate">
                  {p.name}
                </h3>
                <div className="text-xs text-[#A1ABA6] mt-1 flex flex-wrap items-center gap-x-2">
                  <span className="font-mono">{p.providerType}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{p.keyPreview}</span>
                </div>
              </div>
              <span
                className={`text-xs font-mono font-semibold shrink-0 ${
                  !p.enabled
                    ? 'text-[#717B76]'
                    : p.status === 'connected'
                      ? 'text-emerald-400'
                      : p.status === 'error'
                        ? 'text-red-400'
                        : 'text-amber-400'
                }`}
              >
                {!p.enabled ? 'disabled' : p.status}
              </span>
            </div>

            {p.lastError && p.enabled && (
              <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/25 text-xs text-red-200 font-mono break-words">
                {p.lastError}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-white/[0.08] text-xs">
              <div>
                <div className="text-[#717B76]">Requests</div>
                <div className="font-mono tabular-nums text-[#F4F6F5] font-semibold mt-0.5">
                  {p.totalRequests}
                </div>
              </div>
              <div>
                <div className="text-[#717B76]">Tokens</div>
                <div className="font-mono tabular-nums text-[#F4F6F5] font-semibold mt-0.5">
                  {(p.totalPromptTokens + p.totalCompletionTokens).toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[#717B76]">Latency</div>
                <div className="font-mono tabular-nums text-[#F4F6F5] font-semibold mt-0.5">
                  {p.lastLatencyMs ? `${p.lastLatencyMs}ms` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[#717B76]">Est. Cost</div>
                <div className="font-mono tabular-nums text-[#F4F6F5] font-semibold mt-0.5">
                  ${p.estimatedCostUsd}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <label
                  htmlFor={`default-model-${p.slug}`}
                  className="font-display text-xs font-semibold text-[#A1ABA6] shrink-0"
                >
                  Model
                </label>
                <select
                  id={`default-model-${p.slug}`}
                  value={p.defaultModel}
                  onChange={(e) => handleModelChange(p.slug, e.target.value)}
                  className={`${uiTokens.selectCompact} font-mono max-w-[240px] flex-1`}
                >
                  {p.availableModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={testingSlug === p.slug || !p.enabled}
                  onClick={() => handleTest(p.slug)}
                  className={uiTokens.btnCompact}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-emerald-400 ${
                      testingSlug === p.slug ? 'animate-spin' : ''
                    }`}
                  />
                  <span>Test Connection</span>
                </button>

                <button
                  type="button"
                  aria-label={`${p.enabled ? 'Disable' : 'Enable'} ${p.name}`}
                  onClick={() => handleToggle(p)}
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-[#111614] hover:bg-[#171E1B] border border-white/10 flex items-center justify-center text-[#CBD5D0] cursor-pointer"
                >
                  <Power className="w-3.5 h-3.5" />
                </button>

                {p.slug !== 'gemini' && (
                  <button
                    type="button"
                    aria-label={`Delete ${p.name}`}
                    onClick={() => handleDelete(p.slug)}
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-[#111614] hover:bg-red-950/60 border border-white/10 flex items-center justify-center text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
