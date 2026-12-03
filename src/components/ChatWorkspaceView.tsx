import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Edit3,
  FolderPlus,
  Loader2,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import {
  AiAgentRecord,
  AiProviderRecord,
  ChatAttachmentMeta,
  ChatConversationRecord,
  ChatMessageRecord,
  ProjectRecord,
} from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';
import {
  PageHeader,
  StatusNotice,
  SurfaceCard,
  uiTokens,
} from './ui/DesignSystem';

interface ChatWorkspaceViewProps {
  agents: AiAgentRecord[];
  providers: AiProviderRecord[];
  onRefreshProjects: () => Promise<void>;
  onOpenProject: (projectId: number) => void;
}

const DRAFT_STORAGE_KEY_PREFIX = 'himilo_chat_draft_';

export const ChatWorkspaceView: React.FC<ChatWorkspaceViewProps> = ({
  agents,
  providers,
  onRefreshProjects,
  onOpenProject,
}) => {
  const [conversations, setConversations] = useState<ChatConversationRecord[]>(
    [],
  );
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);

  const [selectedAgent, setSelectedAgent] = useState('architect');
  const [selectedProvider, setSelectedProvider] = useState('gemini');
  const [selectedModel, setSelectedModel] = useState('gemini-4-hydrogen');

  const [promptInput, setPromptInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachmentMeta[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<number | null>(null);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [launchingProject, setLaunchingProject] = useState(false);
  const [mobileThreadsOpen, setMobileThreadsOpen] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadConversations = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await api.request<{
        conversations: ChatConversationRecord[];
      }>('/api/chat/conversations');
      setConversations(res.conversations);
      if (res.conversations.length > 0) {
        setActiveConvId((prev) =>
          prev && res.conversations.some((c) => c.id === prev)
            ? prev
            : res.conversations[0].id,
        );
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error ? err.message : 'Failed to load chat history.',
      });
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  const loadThread = useCallback(async (convId: number) => {
    setLoadingThread(true);
    try {
      const res = await api.request<{
        conversation: ChatConversationRecord;
        messages: ChatMessageRecord[];
      }>(`/api/chat/conversations/${convId}`);
      setMessages(res.messages);
      setSelectedAgent(res.conversation.agentCode);
      setSelectedProvider(res.conversation.providerSlug);
      setSelectedModel(res.conversation.model);
      const savedDraft = window.localStorage.getItem(
        `${DRAFT_STORAGE_KEY_PREFIX}${convId}`,
      );
      if (savedDraft !== null) setPromptInput(savedDraft);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to load conversation messages.',
      });
    } finally {
      setLoadingThread(false);
    }
  }, []);

  useEffect(() => {
    if (activeConvId) {
      loadThread(activeConvId);
    } else {
      setMessages([]);
    }
  }, [activeConvId, loadThread]);

  useEffect(() => {
    if (activeConvId) {
      window.localStorage.setItem(
        `${DRAFT_STORAGE_KEY_PREFIX}${activeConvId}`,
        promptInput,
      );
    }
  }, [promptInput, activeConvId]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, streamingText]);

  const handleCreateConversation = async () => {
    setFeedback(null);
    try {
      const res = await api.request<{
        conversation: ChatConversationRecord;
      }>('/api/chat/conversations', {
        method: 'POST',
        body: JSON.stringify({
          providerSlug: selectedProvider,
          model: selectedModel,
          agentCode: selectedAgent,
        }),
      });
      setConversations((prev) => [res.conversation, ...prev]);
      setActiveConvId(res.conversation.id);
      setMessages([]);
      setPromptInput('');
      setAttachments([]);
      setMobileThreadsOpen(false);
      return res.conversation.id;
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error ? err.message : 'Could not create conversation.',
      });
      return null;
    }
  };

  const handleDeleteConversation = async (id: number) => {
    try {
      await api.request(`/api/chat/conversations/${id}`, { method: 'DELETE' });
      window.localStorage.removeItem(`${DRAFT_STORAGE_KEY_PREFIX}${id}`);
      setConversations((prev) => {
        const remaining = prev.filter((c) => c.id !== id);
        if (activeConvId === id) {
          setActiveConvId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Delete failed.',
      });
    }
  };

  const handleRenameSubmit = async (id: number) => {
    if (!renameDraft.trim()) {
      setRenamingId(null);
      return;
    }
    try {
      const res = await api.request<{ conversation: ChatConversationRecord }>(
        `/api/chat/conversations/${id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ title: renameDraft.trim() }),
        },
      );
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? res.conversation : c)),
      );
    } finally {
      setRenamingId(null);
    }
  };

  const handleAttachFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const loaded: ChatAttachmentMeta[] = [];
    for (const file of Array.from(fileList).slice(0, 6)) {
      if (file.size > 128 * 1024) {
        setFeedback({
          type: 'err',
          text: `"${file.name}" exceeds 128 KB inline context cap.`,
        });
        continue;
      }
      const text = await file.text();
      loaded.push({
        name: file.name,
        size: file.size,
        mimeType: file.type || 'text/plain',
        content: text,
      });
    }
    setAttachments((prev) => [...prev, ...loaded].slice(0, 8));
    e.target.value = '';
  };

  const executeStreamTurn = async (options: {
    prompt?: string;
    editMessageId?: number;
    regenerate?: boolean;
  }) => {
    if (streaming) return;
    setFeedback(null);

    let convId = activeConvId;
    if (!convId) {
      convId = await handleCreateConversation();
      if (!convId) return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setStreaming(true);
    setStreamingText('');

    const optimisticPrompt = options.prompt?.trim() ?? '';
    if (optimisticPrompt && !options.editMessageId && !options.regenerate) {
      const tempUserMsg: ChatMessageRecord = {
        id: -Date.now(),
        conversationId: convId,
        role: 'user',
        content: optimisticPrompt,
        attachments,
        providerSlug: null,
        modelUsed: null,
        agentCode: null,
        tokensUsed: 0,
        latencyMs: null,
        status: 'completed',
        errorMessage: null,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, tempUserMsg]);
      setPromptInput('');
      setAttachments([]);
      window.localStorage.removeItem(`${DRAFT_STORAGE_KEY_PREFIX}${convId}`);
    }

    try {
      const token = api.getToken();
      const response = await fetch(`/api/chat/conversations/${convId}/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          prompt: optimisticPrompt || undefined,
          attachments:
            !options.editMessageId && !options.regenerate ? attachments : undefined,
          editMessageId: options.editMessageId,
          regenerate: options.regenerate,
          providerSlug: selectedProvider,
          model: selectedModel,
          agentCode: selectedAgent,
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const errBody = await response.text();
        let msg = `Stream request failed (${response.status})`;
        try {
          const parsed = JSON.parse(errBody) as { error?: string };
          if (parsed.error) msg = parsed.error;
        } catch {
          // keep default
        }
        throw new Error(msg);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const eventMatch = frame.match(/^event:\s*(.+)$/m);
          const dataMatch = frame.match(/^data:\s*(.+)$/m);
          if (!eventMatch || !dataMatch) continue;
          const evt = eventMatch[1].trim();
          const data = JSON.parse(dataMatch[1]) as {
            delta?: string;
            error?: string;
          };
          if (evt === 'chunk' && data.delta) {
            setStreamingText((prev) => prev + data.delta);
          } else if (evt === 'error' && data.error) {
            setFeedback({ type: 'err', text: data.error });
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Chat stream error.',
        });
      }
    } finally {
      abortControllerRef.current = null;
      setStreaming(false);
      setStreamingText('');
      setEditingMessageId(null);
      await loadThread(convId);
      await loadConversations();
    }
  };

  const handleSendSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptInput.trim() || streaming) return;
    if (editingMessageId) {
      executeStreamTurn({
        prompt: promptInput.trim(),
        editMessageId: editingMessageId,
      });
    } else {
      executeStreamTurn({ prompt: promptInput.trim() });
    }
  };

  const handleStopGeneration = () => {
    abortControllerRef.current?.abort();
  };

  const handleCopyMessage = async (msg: ChatMessageRecord) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedMsgId(msg.id);
      setTimeout(() => setCopiedMsgId(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleLaunchProjectFromChat = async () => {
    if (!activeConvId) return;
    setLaunchingProject(true);
    setFeedback(null);
    try {
      const res = await api.request<{ project: ProjectRecord }>(
        `/api/chat/conversations/${activeConvId}/launch-project`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      await onRefreshProjects();
      setFeedback({
        type: 'ok',
        text: `Created project "${res.project.name}" from this engineering chat.`,
      });
      onOpenProject(res.project.id);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Could not launch project from conversation.',
      });
    } finally {
      setLaunchingProject(false);
    }
  };

  const activeConv = conversations.find((c) => c.id === activeConvId) ?? null;
  const activeProviderObj = providers.find((p) => p.slug === selectedProvider);
  const providerModels = activeProviderObj?.availableModels ?? [selectedModel];

  const renderConversationsList = () => (
    <div className="space-y-2">
      <button
        type="button"
        onClick={handleCreateConversation}
        className={`${uiTokens.btnPrimary} w-full`}
      >
        <Plus className="w-4 h-4" />
        <span>New Engineering Chat</span>
      </button>

      {loadingList ? (
        <div className="p-4 text-xs text-[#717B76]">Loading sessions...</div>
      ) : conversations.length === 0 ? (
        <div className="p-4 text-xs text-[#A1ABA6] leading-relaxed">
          Start a persistent multi-agent development session above.
        </div>
      ) : (
        <div className="space-y-1 max-h-[540px] overflow-y-auto pt-1">
          {conversations.map((conv) => {
            const active = conv.id === activeConvId;
            return (
              <div
                key={conv.id}
                className={`group rounded-xl border transition-colors p-2.5 ${
                  active
                    ? 'bg-emerald-500/12 border-emerald-500/35'
                    : 'bg-[#050807]/60 border-white/[0.06] hover:border-white/15'
                }`}
              >
                {renamingId === conv.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleRenameSubmit(conv.id);
                    }}
                    className="flex gap-1.5"
                  >
                    <input
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      autoFocus
                      className={`${uiTokens.inputCompact} flex-1`}
                    />
                    <button type="submit" className={uiTokens.btnCompact}>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveConvId(conv.id);
                        setMobileThreadsOpen(false);
                      }}
                      className="flex-1 text-left min-w-0 cursor-pointer"
                    >
                      <div className="font-display text-xs font-bold text-[#F4F6F5] truncate">
                        {conv.title}
                      </div>
                      <div className="text-[11px] font-mono text-[#717B76] mt-0.5 truncate">
                        {conv.agentCode} · {conv.providerSlug}
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Rename ${conv.title}`}
                        onClick={() => {
                          setRenamingId(conv.id);
                          setRenameDraft(conv.title);
                        }}
                        className="p-1.5 rounded-lg text-[#717B76] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${conv.title}`}
                        onClick={() => handleDeleteConversation(conv.id)}
                        className="p-1.5 rounded-lg text-[#717B76] hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="AI Development Chat"
        subtitle="Full-stack multi-agent engineering workspace with live SSE token streaming, file context injection, prompt editing, and direct project creation."
        actions={
          <>
            <button
              type="button"
              onClick={() => setMobileThreadsOpen((v) => !v)}
              className={`${uiTokens.btnSecondary} lg:hidden`}
            >
              <MessageSquare className="w-4 h-4 text-emerald-400" />
              <span>Sessions ({conversations.length})</span>
            </button>
            {activeConv && messages.some((m) => m.role === 'user') && (
              <button
                type="button"
                disabled={launchingProject}
                onClick={handleLaunchProjectFromChat}
                className={uiTokens.btnPrimary}
              >
                <FolderPlus className="w-4 h-4" />
                <span>
                  {launchingProject ? 'Creating...' : 'Build Project from Chat'}
                </span>
              </button>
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

      {mobileThreadsOpen && (
        <SurfaceCard className="lg:hidden">{renderConversationsList()}</SurfaceCard>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Conversation Sidebar */}
        <SurfaceCard className="hidden lg:block lg:col-span-3 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-[#F4F6F5]">
              Chat History
            </h3>
            <span className="font-mono text-xs text-[#717B76]">
              {conversations.length}
            </span>
          </div>
          {renderConversationsList()}
        </SurfaceCard>

        {/* Main Streaming Workspace */}
        <SurfaceCard noPadding className="lg:col-span-9 flex flex-col">
          {/* Routing Controls Header */}
          <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.08] grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-[#090C0B]">
            <div>
              <label htmlFor="chat-agent-select" className={uiTokens.label}>
                Specialized Agent
              </label>
              <select
                id="chat-agent-select"
                value={selectedAgent}
                onChange={(e) => setSelectedAgent(e.target.value)}
                className={`${uiTokens.selectCompact} w-full font-display font-semibold`}
              >
                {agents.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="chat-provider-select" className={uiTokens.label}>
                AI Provider
              </label>
              <select
                id="chat-provider-select"
                value={selectedProvider}
                onChange={(e) => {
                  const slug = e.target.value;
                  setSelectedProvider(slug);
                  const prov = providers.find((p) => p.slug === slug);
                  if (prov?.defaultModel) setSelectedModel(prov.defaultModel);
                }}
                className={`${uiTokens.selectCompact} w-full font-display font-semibold`}
              >
                {providers.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name} ({p.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="chat-model-select" className={uiTokens.label}>
                Model
              </label>
              <select
                id="chat-model-select"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className={`${uiTokens.selectCompact} w-full font-mono`}
              >
                {Array.from(new Set([selectedModel, ...providerModels])).map(
                  (m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ),
                )}
              </select>
            </div>
          </div>

          {/* Messages Viewport */}
          <div className="p-4 sm:p-6 space-y-5 min-h-[380px] max-h-[60vh] overflow-y-auto bg-[#040605]/70">
            {loadingThread ? (
              <div className="flex items-center gap-2 text-xs text-[#A1ABA6] py-8 justify-center">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                <span>Loading conversation thread...</span>
              </div>
            ) : messages.length === 0 && !streaming ? (
              <div className="py-12 text-center space-y-3 max-w-lg mx-auto">
                <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mx-auto">
                  <Bot className="w-5 h-5" />
                </div>
                <h3 className="font-display text-lg font-bold text-[#F4F6F5]">
                  HIMILO AI Engineering Assistant
                </h3>
                <p className="text-xs sm:text-sm text-[#A1ABA6] leading-relaxed">
                  Describe any system architecture, full-stack feature, schema migration, or debugging challenge. Attach files for code review or click Build Project from Chat to launch the autonomous pipeline.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`w-full max-w-3xl rounded-2xl p-4 sm:p-5 border ${
                        isUser
                          ? 'bg-emerald-950/30 border-emerald-500/25'
                          : 'bg-[#0B0E0D] border-white/[0.08]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-white/[0.06] text-[11px]">
                        <div className="flex items-center gap-2 font-display font-bold text-[#F4F6F5]">
                          <span
                            className={
                              isUser ? 'text-emerald-400' : 'text-[#F4F6F5]'
                            }
                          >
                            {isUser
                              ? 'DEV CABAAS'
                              : `${msg.agentCode || 'Agent'} · ${msg.modelUsed || ''}`}
                          </span>
                          {msg.status === 'stopped' && (
                            <span className="font-mono text-amber-400">
                              [stopped]
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[#717B76]">
                          {msg.tokensUsed > 0 && (
                            <span className="font-mono tabular-nums mr-1">
                              {msg.tokensUsed} tok
                            </span>
                          )}
                          {isUser && msg.id > 0 && !streaming && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMessageId(msg.id);
                                setPromptInput(msg.content);
                              }}
                              className="px-2 py-1 rounded-lg hover:bg-white/[0.06] hover:text-white inline-flex items-center gap-1 font-display font-semibold cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(msg)}
                            className="px-2 py-1 rounded-lg hover:bg-white/[0.06] hover:text-white inline-flex items-center gap-1 font-display font-semibold cursor-pointer"
                          >
                            {copiedMsgId === msg.id ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>
                              {copiedMsgId === msg.id ? 'Copied' : 'Copy'}
                            </span>
                          </button>
                        </div>
                      </div>

                      {isUser ? (
                        <div className="space-y-2">
                          <p className="text-sm text-[#F4F6F5] whitespace-pre-wrap leading-relaxed">
                            {msg.content}
                          </p>
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {msg.attachments.map((att, aIdx) => (
                                <span
                                  key={aIdx}
                                  className="px-2.5 py-1 rounded-lg bg-[#040605] border border-white/10 font-mono text-[11px] text-emerald-300"
                                >
                                  {att.name} ({(att.size / 1024).toFixed(1)} KB)
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <MarkdownRenderer content={msg.content} />
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {streaming && (
              <div className="flex flex-col items-start">
                <div className="w-full max-w-3xl rounded-2xl p-4 sm:p-5 border bg-[#0B0E0D] border-emerald-500/35">
                  <div className="flex items-center gap-2 pb-2 mb-2 border-b border-white/[0.06] text-[11px] font-display font-bold text-emerald-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>
                      Streaming via {selectedProvider}/{selectedModel}...
                    </span>
                  </div>
                  <MarkdownRenderer
                    content={streamingText || 'Thinking...'}
                  />
                </div>
              </div>
            )}
            <div ref={scrollEndRef} />
          </div>

          {/* Prompt Composer */}
          <form
            onSubmit={handleSendSubmit}
            className="p-4 sm:p-5 border-t border-white/[0.08] bg-[#090C0B] space-y-3"
          >
            {editingMessageId && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-950/30 border border-amber-500/30 text-xs text-amber-200">
                <span>
                  Editing prompt #{editingMessageId} — submitting will re-run from this point.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingMessageId(null);
                    setPromptInput('');
                  }}
                  className="text-amber-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {attachments.map((att, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#050807] border border-emerald-500/30 text-xs font-mono text-emerald-300"
                  >
                    <span>{att.name}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${att.name}`}
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((_, i) => i !== idx),
                        )
                      }
                      className="text-[#A1ABA6] hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div>
              <label htmlFor="chat-prompt-input" className="sr-only">
                Development Prompt
              </label>
              <textarea
                id="chat-prompt-input"
                rows={4}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (promptInput.trim() && !streaming) {
                      handleSendSubmit(e);
                    }
                  }
                }}
                placeholder="Describe software architecture, code changes, or debugging instructions... (Shift+Enter for newline)"
                className={`${uiTokens.textarea} min-h-[112px]`}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={handleAttachFiles}
                />
                <button
                  type="button"
                  disabled={streaming}
                  onClick={() => fileInputRef.current?.click()}
                  className={uiTokens.btnSecondary}
                >
                  <Paperclip className="w-4 h-4 text-emerald-400" />
                  <span>Attach Files</span>
                </button>

                {messages.some((m) => m.role === 'user') && !streaming && (
                  <button
                    type="button"
                    onClick={() => executeStreamTurn({ regenerate: true })}
                    className={uiTokens.btnSecondary}
                  >
                    <RefreshCw className="w-4 h-4 text-emerald-400" />
                    <span>Regenerate</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {streaming ? (
                  <button
                    type="button"
                    onClick={handleStopGeneration}
                    className={uiTokens.btnDanger}
                  >
                    <Square className="w-4 h-4" />
                    <span>Stop Generation</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!promptInput.trim()}
                    className={uiTokens.btnPrimary}
                  >
                    <Send className="w-4 h-4" />
                    <span>
                      {editingMessageId ? 'Save & Re-run' : 'Send Prompt'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </form>
        </SurfaceCard>
      </div>
    </div>
  );
};
