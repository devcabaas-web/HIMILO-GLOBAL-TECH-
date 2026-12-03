import React, { useState } from 'react';
import { Save, AlertCircle, SlidersHorizontal } from 'lucide-react';
import { api } from '../api/client';
import { AgentTaskRecord, AiAgentRecord, AiProviderRecord } from '../types';
import {
  ModalDialog,
  PageHeader,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface AgentsViewProps {
  agents: AiAgentRecord[];
  providers: AiProviderRecord[];
  recentTasks: AgentTaskRecord[];
  onRefresh: () => Promise<void>;
}

export const AgentsView: React.FC<AgentsViewProps> = ({
  agents,
  providers,
  recentTasks,
  onRefresh,
}) => {
  const [editingAgent, setEditingAgent] = useState<AiAgentRecord | null>(null);
  const [providerSlug, setProviderSlug] = useState('');
  const [model, setModel] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [autoSelectModel, setAutoSelectModel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const openEditor = (agent: AiAgentRecord) => {
    setEditingAgent(agent);
    setProviderSlug(agent.providerSlug);
    setModel(agent.model);
    setSystemPrompt(agent.systemPrompt);
    setEnabled(agent.enabled);
    setAutoSelectModel(Boolean(agent.autoSelectModel));
    setFeedback(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAgent) return;
    setSaving(true);
    setFeedback(null);
    try {
      await api.request(`/api/agents/${editingAgent.code}`, {
        method: 'PATCH',
        body: JSON.stringify({
          providerSlug,
          model,
          systemPrompt,
          enabled,
          autoSelectModel,
        }),
      });
      await onRefresh();
      setEditingAgent(null);
      setFeedback({ type: 'ok', text: `Updated configuration for ${editingAgent.name}.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update agent.',
      });
    } finally {
      setSaving(false);
    }
  };

  const selectedProvider = providers.find((p) => p.slug === providerSlug);
  const availableModels = selectedProvider?.availableModels ?? ['gemini-4-hydrogen'];

  return (
    <div className="space-y-8">
      <PageHeader
        title="AI Agents"
        subtitle="Configure the 11 specialized software engineering agents, orchestrator auto-routing rules, provider bindings, and execution instructions."
      />

      {feedback && (
        <StatusNotice
          type={feedback.type}
          text={feedback.text}
          onDismiss={() => setFeedback(null)}
        />
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {agents.map((agent) => (
          <div
            key={agent.code}
            className="himilo-surface rounded-2xl p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-base font-bold text-[#F4F6F5] truncate">
                    {agent.name}
                  </h3>
                  <p className="text-xs font-medium text-emerald-400 mt-0.5">
                    {agent.role}
                  </p>
                </div>
                <span
                  className={`text-xs font-mono shrink-0 ${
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

              <p className="text-xs text-[#A1ABA6] leading-relaxed">
                {agent.specialty}
              </p>

              <div className="pt-3 border-t border-white/[0.08] text-xs space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-[#717B76]">Provider</span>
                  <span className="font-mono text-[#F4F6F5]">{agent.providerSlug}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#717B76]">Routing</span>
                  <span className="font-mono text-emerald-400">
                    {agent.autoSelectModel ? 'Auto-Route' : 'Pinned Model'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#717B76]">Model</span>
                  <span className="font-mono text-[#CBD5D0] truncate max-w-[180px]">
                    {agent.model}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#717B76]">Tasks</span>
                  <span className="font-mono tabular-nums text-[#F4F6F5]">
                    {agent.tasksCompleted} ok · {agent.tasksFailed} failed
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => openEditor(agent)}
              className={`${uiTokens.btnSecondary} w-full`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-400" />
              <span>Configure Agent</span>
            </button>
          </div>
        ))}
      </div>

      {/* Modal Editor for Clean Uniform Card Heights */}
      <ModalDialog
        open={Boolean(editingAgent)}
        onClose={() => setEditingAgent(null)}
        title={editingAgent ? `Configure ${editingAgent.name}` : 'Configure Agent'}
        subtitle={editingAgent?.role}
      >
        {editingAgent && (
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor={`provider-${editingAgent.code}`}
                  className={uiTokens.label}
                >
                  Assigned Provider
                </label>
                <select
                  id={`provider-${editingAgent.code}`}
                  value={providerSlug}
                  onChange={(e) => {
                    const nextSlug = e.target.value;
                    setProviderSlug(nextSlug);
                    const found = providers.find((p) => p.slug === nextSlug);
                    if (found) setModel(found.defaultModel);
                  }}
                  className={uiTokens.select}
                >
                  {providers.map((p) => (
                    <option key={p.slug} value={p.slug}>
                      {p.name} ({p.status})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor={`model-${editingAgent.code}`}
                  className={uiTokens.label}
                >
                  Pinned Model
                </label>
                <select
                  id={`model-${editingAgent.code}`}
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className={`${uiTokens.select} font-mono`}
                >
                  {availableModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor={`prompt-${editingAgent.code}`}
                className={uiTokens.label}
              >
                System Instructions
              </label>
              <textarea
                id={`prompt-${editingAgent.code}`}
                rows={4}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                className={uiTokens.textarea}
              />
            </div>

            <div className="space-y-2.5 pt-1">
              <label className="flex items-center gap-2.5 text-xs sm:text-sm text-[#F4F6F5] cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={autoSelectModel}
                  onChange={(e) => setAutoSelectModel(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500"
                />
                <span>
                  Orchestrator Auto-Route (Best Benchmark, Capability &amp; Latency)
                </span>
              </label>
              <label className="flex items-center gap-2.5 text-xs sm:text-sm text-[#F4F6F5] cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500"
                />
                <span>Agent Enabled</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => setEditingAgent(null)}
                className={uiTokens.btnSecondary}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className={uiTokens.btnPrimary}
              >
                <Save className="w-4 h-4" />
                <span>{saving ? 'Saving...' : 'Save Configuration'}</span>
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Recent Task History */}
      <SurfaceCard noPadding>
        <div className="px-5 py-4 border-b border-white/[0.08]">
          <h3 className="font-display text-base font-bold text-[#F4F6F5]">
            Recent Agent Execution History
          </h3>
        </div>
        {recentTasks.length === 0 ? (
          <div className="p-8 text-sm text-[#A1ABA6] text-center">
            No agent tasks executed yet. Launch a pipeline in the Development Center to inspect execution records.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.08] text-[#A1ABA6]">
                <tr>
                  <th className="py-3.5 px-4 font-semibold">Agent</th>
                  <th className="py-3.5 px-4 font-semibold">Task</th>
                  <th className="py-3.5 px-4 font-semibold">Provider / Model</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Tokens</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Duration</th>
                  <th className="py-3.5 px-4 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {recentTasks.slice(0, 20).map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.025]">
                    <td className="py-3.5 px-4 font-mono text-[#F4F6F5] whitespace-nowrap">
                      {t.agentCode}
                    </td>
                    <td className="py-3.5 px-4 text-[#F4F6F5] max-w-xs truncate">
                      {t.title}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-[#A1ABA6] whitespace-nowrap">
                      {t.providerSlug}/{t.modelUsed}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-right text-[#CBD5D0]">
                      {t.tokensUsed.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-right text-[#A1ABA6]">
                      {t.durationMs ? `${t.durationMs}ms` : '—'}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 font-mono font-medium ${
                          t.status === 'completed'
                            ? 'text-emerald-400'
                            : t.status === 'failed'
                              ? 'text-red-400'
                              : 'text-[#CBD5D0]'
                        }`}
                      >
                        {t.status === 'failed' && (
                          <AlertCircle className="w-3.5 h-3.5" />
                        )}
                        {t.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
};
