import { and, asc, desc, eq, gte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  aiAgents,
  ChatAttachmentMeta,
  chatConversations,
  chatMessages,
  developmentLogs,
  projects,
} from '../db/schema.ts';
import { createInitialStagesState } from '../shared/pipeline.ts';
import {
  ChatTurnMessage,
  streamWithProviderFallback,
} from './ai-providers.ts';

export async function listOwnerConversations(ownerId: number) {
  return db
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.ownerId, ownerId))
    .orderBy(desc(chatConversations.updatedAt));
}

export async function createOwnerConversation(params: {
  ownerId: number;
  title?: string;
  projectId?: number | null;
  providerSlug?: string;
  model?: string;
  agentCode?: string;
}) {
  const [created] = await db
    .insert(chatConversations)
    .values({
      ownerId: params.ownerId,
      projectId: params.projectId ?? null,
      title: (params.title?.trim() || 'New Engineering Session').slice(0, 120),
      providerSlug: params.providerSlug?.trim() || 'gemini',
      model: params.model?.trim() || 'gemini-4-hydrogen',
      agentCode: params.agentCode?.trim() || 'architect',
    })
    .returning();
  return created;
}

export async function getConversationWithMessages(
  ownerId: number,
  conversationId: number,
) {
  const [conversation] = await db
    .select()
    .from(chatConversations)
    .where(
      and(
        eq(chatConversations.id, conversationId),
        eq(chatConversations.ownerId, ownerId),
      ),
    );
  if (!conversation) return null;

  const messages = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.conversationId, conversationId))
    .orderBy(asc(chatMessages.id));

  return { conversation, messages };
}

export async function updateOwnerConversation(
  ownerId: number,
  conversationId: number,
  patch: {
    title?: string;
    projectId?: number | null;
    providerSlug?: string;
    model?: string;
    agentCode?: string;
  },
) {
  const [existing] = await db
    .select()
    .from(chatConversations)
    .where(
      and(
        eq(chatConversations.id, conversationId),
        eq(chatConversations.ownerId, ownerId),
      ),
    );
  if (!existing) return null;

  const [updated] = await db
    .update(chatConversations)
    .set({
      ...(patch.title !== undefined
        ? { title: patch.title.trim().slice(0, 120) || existing.title }
        : {}),
      ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
      ...(patch.providerSlug ? { providerSlug: patch.providerSlug } : {}),
      ...(patch.model ? { model: patch.model } : {}),
      ...(patch.agentCode ? { agentCode: patch.agentCode } : {}),
      updatedAt: new Date(),
    })
    .where(eq(chatConversations.id, conversationId))
    .returning();

  return updated;
}

export async function deleteOwnerConversation(
  ownerId: number,
  conversationId: number,
) {
  const deleted = await db
    .delete(chatConversations)
    .where(
      and(
        eq(chatConversations.id, conversationId),
        eq(chatConversations.ownerId, ownerId),
      ),
    )
    .returning();
  return deleted.length > 0;
}

export function formatAttachmentsForPrompt(
  attachments: ChatAttachmentMeta[],
): string {
  if (!attachments || attachments.length === 0) return '';
  return (
    '\n\n--- ATTACHED FILES ---\n' +
    attachments
      .map(
        (a) =>
          `File: ${a.name} (${a.mimeType}, ${a.size} bytes)\n\`\`\`\n${a.content.slice(0, 24000)}\n\`\`\``,
      )
      .join('\n\n')
  );
}

export async function prepareConversationStreamTurn(params: {
  ownerId: number;
  conversationId: number;
  prompt?: string;
  attachments?: ChatAttachmentMeta[];
  editMessageId?: number;
  regenerate?: boolean;
  providerSlug?: string;
  model?: string;
  agentCode?: string;
}) {
  const data = await getConversationWithMessages(
    params.ownerId,
    params.conversationId,
  );
  if (!data) {
    throw new Error('Conversation not found.');
  }

  let { conversation, messages } = data;

  const activeProvider = params.providerSlug || conversation.providerSlug;
  const activeModel = params.model || conversation.model;
  const activeAgentCode = params.agentCode || conversation.agentCode;

  if (
    activeProvider !== conversation.providerSlug ||
    activeModel !== conversation.model ||
    activeAgentCode !== conversation.agentCode
  ) {
    const updated = await updateOwnerConversation(
      params.ownerId,
      conversation.id,
      {
        providerSlug: activeProvider,
        model: activeModel,
        agentCode: activeAgentCode,
      },
    );
    if (updated) conversation = updated;
  }

  const sanitizedAttachments: ChatAttachmentMeta[] = Array.isArray(
    params.attachments,
  )
    ? params.attachments.slice(0, 8).map((a) => ({
        name: String(a.name || 'attachment.txt').slice(0, 120),
        size: Number(a.size || 0),
        mimeType: String(a.mimeType || 'text/plain').slice(0, 80),
        content: String(a.content || '').slice(0, 32000),
      }))
    : [];

  if (params.editMessageId) {
    const target = messages.find(
      (m) => m.id === params.editMessageId && m.role === 'user',
    );
    if (!target) {
      throw new Error('Target prompt message to edit was not found.');
    }
    const cleanPrompt = String(params.prompt ?? '').trim();
    if (!cleanPrompt) {
      throw new Error('Edited prompt cannot be empty.');
    }

    await db
      .update(chatMessages)
      .set({
        content: cleanPrompt,
        ...(sanitizedAttachments.length > 0
          ? { attachments: sanitizedAttachments }
          : {}),
      })
      .where(eq(chatMessages.id, target.id));

    await db
      .delete(chatMessages)
      .where(
        and(
          eq(chatMessages.conversationId, conversation.id),
          gte(chatMessages.id, target.id + 1),
        ),
      );
  } else if (params.regenerate) {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) {
      throw new Error('No user prompt exists to regenerate from.');
    }
    await db
      .delete(chatMessages)
      .where(
        and(
          eq(chatMessages.conversationId, conversation.id),
          gte(chatMessages.id, lastUser.id + 1),
        ),
      );
  } else {
    const cleanPrompt = String(params.prompt ?? '').trim();
    if (!cleanPrompt) {
      throw new Error('Prompt message cannot be empty.');
    }

    // Auto-title conversation from first prompt if still default
    const isDefaultTitle =
      conversation.title === 'New Engineering Session' ||
      messages.length === 0;
    if (isDefaultTitle) {
      const autoTitle =
        cleanPrompt.replace(/\s+/g, ' ').slice(0, 64) +
        (cleanPrompt.length > 64 ? '…' : '');
      const updated = await updateOwnerConversation(
        params.ownerId,
        conversation.id,
        { title: autoTitle },
      );
      if (updated) conversation = updated;
    }

    await db.insert(chatMessages).values({
      conversationId: conversation.id,
      role: 'user',
      content: cleanPrompt,
      attachments: sanitizedAttachments,
      status: 'completed',
    });
  }

  // Reload updated history for LLM turn
  const fresh = await getConversationWithMessages(
    params.ownerId,
    conversation.id,
  );
  const freshMessages = fresh?.messages ?? [];

  const [agent] = await db
    .select()
    .from(aiAgents)
    .where(eq(aiAgents.code, activeAgentCode));

  const systemInstruction =
    (agent?.systemPrompt ||
      'You are a senior software engineering agent in HIMILO AI DEVELOPMENT CENTER.') +
    '\n\nRespond clearly in clean Markdown with complete, accurate code blocks (with language tags) when writing code. Never claim work is deployed or verified unless an actual tool/build ran it.';

  const historyTurns: ChatTurnMessage[] = freshMessages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-16)
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content:
        m.role === 'user'
          ? m.content + formatAttachmentsForPrompt(m.attachments ?? [])
          : m.content,
    }));

  return {
    conversation,
    userMessagesCount: freshMessages.length,
    activeProvider,
    activeModel,
    activeAgentCode,
    systemInstruction,
    historyTurns,
  };
}

export async function runStreamingChatCompletion(params: {
  conversationId: number;
  providerSlug: string;
  model: string;
  agentCode: string;
  systemInstruction: string;
  historyTurns: ChatTurnMessage[];
  signal: AbortSignal;
  onChunk: (delta: string) => void;
}) {
  let accumulated = '';
  const startedAt = Date.now();
  try {
    const result = await streamWithProviderFallback({
      providerSlug: params.providerSlug,
      model: params.model,
      systemInstruction: params.systemInstruction,
      messages: params.historyTurns,
      signal: params.signal,
      agentCode: params.agentCode,
      onChunk: (delta) => {
        accumulated += delta;
        params.onChunk(delta);
      },
    });

    const finalContent = accumulated || result.text;
    const status = params.signal.aborted ? 'stopped' : 'completed';

    const [saved] = await db
      .insert(chatMessages)
      .values({
        conversationId: params.conversationId,
        role: 'assistant',
        content:
          finalContent ||
          (status === 'stopped' ? '[Generation stopped by owner]' : ''),
        providerSlug: result.providerSlug,
        modelUsed: result.modelUsed,
        agentCode: params.agentCode,
        tokensUsed: result.promptTokens + result.completionTokens,
        latencyMs: result.latencyMs,
        status,
      })
      .returning();

    await db
      .update(chatConversations)
      .set({ updatedAt: new Date() })
      .where(eq(chatConversations.id, params.conversationId));

    return saved;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Streaming failed.';
    if (params.signal.aborted && accumulated.trim()) {
      const [savedPartial] = await db
        .insert(chatMessages)
        .values({
          conversationId: params.conversationId,
          role: 'assistant',
          content: accumulated,
          providerSlug: params.providerSlug,
          modelUsed: params.model,
          agentCode: params.agentCode,
          latencyMs: Date.now() - startedAt,
          status: 'stopped',
        })
        .returning();
      return savedPartial;
    }

    const [savedErr] = await db
      .insert(chatMessages)
      .values({
        conversationId: params.conversationId,
        role: 'assistant',
        content: accumulated || `Error: ${errMsg}`,
        providerSlug: params.providerSlug,
        modelUsed: params.model,
        agentCode: params.agentCode,
        latencyMs: Date.now() - startedAt,
        status: 'error',
        errorMessage: errMsg,
      })
      .returning();
    return savedErr;
  }
}

export async function createProjectFromConversation(params: {
  ownerId: number;
  conversationId: number;
  name?: string;
  category?: string;
  techStack?: string[];
}) {
  const data = await getConversationWithMessages(
    params.ownerId,
    params.conversationId,
  );
  if (!data) throw new Error('Conversation not found.');

  const userPrompts = data.messages
    .filter((m) => m.role === 'user')
    .map((m) => m.content)
    .join('\n\n---\n\n');

  if (!userPrompts.trim()) {
    throw new Error('Conversation has no prompt requirements to build.');
  }

  const projectName =
    params.name?.trim() ||
    data.conversation.title.replace(/…$/, '').slice(0, 60) ||
    'AI Chat Project';

  const [created] = await db
    .insert(projects)
    .values({
      ownerId: params.ownerId,
      name: projectName,
      description: userPrompts.slice(0, 160),
      category: params.category?.trim() || 'Full-Stack Web',
      techStack:
        params.techStack && params.techStack.length > 0
          ? params.techStack
          : ['TypeScript', 'React', 'Node.js', 'PostgreSQL'],
      requirements: userPrompts,
      status: 'draft',
      currentStage: 0,
      stagesState: createInitialStagesState(),
    })
    .returning();

  await db
    .update(chatConversations)
    .set({ projectId: created.id, updatedAt: new Date() })
    .where(eq(chatConversations.id, data.conversation.id));

  await db.insert(developmentLogs).values({
    projectId: created.id,
    level: 'info',
    stage: 'AI Development Chat',
    message: `Converted conversation "${data.conversation.title}" into project "${created.name}".`,
  });

  return created;
}
