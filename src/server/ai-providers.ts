import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { aiProviders, developmentLogs } from '../db/schema.ts';
import { decryptSecret } from './crypto.ts';

export interface AiCompletionRequest {
  providerSlug: string;
  model?: string;
  systemInstruction: string;
  prompt: string;
  jsonMode?: boolean;
  projectId?: number;
  agentCode?: string;
}

export interface AiCompletionResult {
  text: string;
  providerSlug: string;
  modelUsed: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

let sharedGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }
  if (!sharedGeminiClient) {
    sharedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedGeminiClient;
}

export function validateExternalBaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid provider Base URL format.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Provider Base URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error('Private or loopback network hosts are blocked.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

async function callSingleProvider(
  provider: typeof aiProviders.$inferSelect,
  req: AiCompletionRequest,
): Promise<AiCompletionResult> {
  const startedAt = Date.now();
  const model = req.model || provider.defaultModel;

  if (provider.providerType === 'gemini') {
    const ai = getGeminiClient();
    const candidateModels =
      model === 'gemini-4-hydrogen'
        ? ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']
        : [model];

    let lastErr: unknown = null;
    for (const activeModel of candidateModels) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const isGemini4 =
            activeModel.startsWith('gemini-4-') ||
            activeModel.startsWith('gemini-3');
          const response = await ai.models.generateContent({
            model: activeModel,
            contents: req.prompt,
            config: {
              systemInstruction: req.systemInstruction,
              ...(req.jsonMode ? { responseMimeType: 'application/json' } : {}),
              ...(isGemini4 && activeModel === 'gemini-4-hydrogen'
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
            },
          });

          const text = (response.text ?? '').trim();
          if (!text) {
            throw new Error(
              `Gemini returned an empty response for model ${activeModel}.`,
            );
          }

          const usage = response.usageMetadata;
          const promptTokens =
            usage?.promptTokenCount ?? Math.ceil(req.prompt.length / 4);
          const completionTokens =
            usage?.candidatesTokenCount ?? Math.ceil(text.length / 4);

          return {
            text,
            providerSlug: provider.slug,
            modelUsed: activeModel,
            promptTokens,
            completionTokens,
            latencyMs: Date.now() - startedAt,
          };
        } catch (err) {
          lastErr = err;
          const msg = err instanceof Error ? err.message : String(err);
          const isTransient =
            msg.includes('503') ||
            msg.includes('429') ||
            msg.includes('UNAVAILABLE') ||
            msg.includes('RESOURCE_EXHAUSTED');
          if (!isTransient) throw err;
          await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        }
      }
    }
    throw lastErr instanceof Error
      ? lastErr
      : new Error('Gemini API request failed.');
  }

  if (!provider.encryptedApiKey) {
    throw new Error(`No API credential configured for provider "${provider.name}".`);
  }
  const apiKey = decryptSecret(provider.encryptedApiKey);

  if (provider.providerType === 'anthropic') {
    const base = provider.baseUrl
      ? validateExternalBaseUrl(provider.baseUrl)
      : 'https://api.anthropic.com';
    const resp = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        system: req.systemInstruction,
        messages: [{ role: 'user', content: req.prompt }],
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!resp.ok) {
      const errBody = await resp.text();
      throw new Error(`Anthropic HTTP ${resp.status}: ${errBody.slice(0, 300)}`);
    }
    const data = (await resp.json()) as {
      content?: Array<{ type: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text =
      data.content?.find((b) => b.type === 'text')?.text?.trim() ?? '';
    if (!text) throw new Error('Anthropic returned empty content.');

    return {
      text,
      providerSlug: provider.slug,
      modelUsed: model,
      promptTokens: data.usage?.input_tokens ?? 0,
      completionTokens: data.usage?.output_tokens ?? 0,
      latencyMs: Date.now() - startedAt,
    };
  }

  // OpenAI, OpenRouter, DeepSeek, Mistral, and OpenAI-Compatible endpoints
  const defaultBases: Record<string, string> = {
    openai: 'https://api.openai.com/v1',
    openrouter: 'https://openrouter.ai/api/v1',
    deepseek: 'https://api.deepseek.com/v1',
    mistral: 'https://api.mistral.ai/v1',
  };
  const base = provider.baseUrl
    ? validateExternalBaseUrl(provider.baseUrl)
    : defaultBases[provider.providerType];
  if (!base) {
    throw new Error(`Base URL is missing for provider "${provider.name}".`);
  }

  const endpoint = base.endsWith('/chat/completions')
    ? base
    : `${base}/chat/completions`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: req.systemInstruction },
        { role: 'user', content: req.prompt },
      ],
      ...(req.jsonMode && provider.providerType !== 'mistral'
        ? { response_format: { type: 'json_object' } }
        : {}),
    }),
    signal: AbortSignal.timeout(45000),
  });

  if (!resp.ok) {
    const errBody = await resp.text();
    throw new Error(`${provider.name} HTTP ${resp.status}: ${errBody.slice(0, 300)}`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = data.choices?.[0]?.message?.content?.trim() ?? '';
  if (!text) throw new Error(`${provider.name} returned empty completion.`);

  return {
    text,
    providerSlug: provider.slug,
    modelUsed: model,
    promptTokens: data.usage?.prompt_tokens ?? 0,
    completionTokens: data.usage?.completion_tokens ?? 0,
    latencyMs: Date.now() - startedAt,
  };
}

async function recordProviderUsage(
  provider: typeof aiProviders.$inferSelect,
  result: AiCompletionResult,
) {
  const costPer1k =
    provider.providerType === 'gemini'
      ? 0.0002
      : provider.providerType === 'deepseek'
        ? 0.0003
        : 0.0025;
  const incrementalCost =
    ((result.promptTokens + result.completionTokens) / 1000) * costPer1k;
  const newCost = (
    parseFloat(provider.estimatedCostUsd || '0') + incrementalCost
  ).toFixed(4);

  await db
    .update(aiProviders)
    .set({
      status: 'connected',
      lastError: null,
      lastLatencyMs: result.latencyMs,
      lastTestedAt: new Date(),
      totalRequests: provider.totalRequests + 1,
      totalPromptTokens: provider.totalPromptTokens + result.promptTokens,
      totalCompletionTokens:
        provider.totalCompletionTokens + result.completionTokens,
      estimatedCostUsd: newCost,
      updatedAt: new Date(),
    })
    .where(eq(aiProviders.id, provider.id));
}

export async function generateWithProviderFallback(
  req: AiCompletionRequest,
): Promise<AiCompletionResult> {
  const allProviders = await db.select().from(aiProviders);
  const primary = allProviders.find((p) => p.slug === req.providerSlug);

  const candidates: Array<typeof aiProviders.$inferSelect> = [];
  if (primary && primary.enabled) {
    candidates.push(primary);
  }
  if (primary?.fallbackProviderSlug) {
    const fb = allProviders.find(
      (p) => p.slug === primary.fallbackProviderSlug && p.enabled,
    );
    if (fb && !candidates.some((c) => c.slug === fb.slug)) {
      candidates.push(fb);
    }
  }
  // Always allow built-in connected gemini as final fallback if primary is disabled/down
  const gemini = allProviders.find((p) => p.slug === 'gemini' && p.enabled);
  if (gemini && !candidates.some((c) => c.slug === gemini.slug)) {
    candidates.push(gemini);
  }

  if (candidates.length === 0) {
    throw new Error('No enabled AI providers are available.');
  }

  const errors: string[] = [];
  for (const candidate of candidates) {
    try {
      const modelToUse =
        candidate.slug === primary?.slug
          ? req.model || candidate.defaultModel
          : candidate.defaultModel;
      const result = await callSingleProvider(candidate, {
        ...req,
        model: modelToUse,
      });
      await recordProviderUsage(candidate, result);
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`${candidate.name}: ${message}`);
      await db
        .update(aiProviders)
        .set({
          status: 'error',
          lastError: message.slice(0, 500),
          updatedAt: new Date(),
        })
        .where(eq(aiProviders.id, candidate.id));

      if (req.projectId) {
        await db.insert(developmentLogs).values({
          projectId: req.projectId,
          agentCode: req.agentCode ?? null,
          level: 'warn',
          stage: 'AI Provider Routing',
          message: `Provider ${candidate.name} failed, checking fallback route.`,
          details: message,
        });
      }
    }
  }

  throw new Error(`All candidate AI providers failed: ${errors.join(' | ')}`);
}

export interface ChatTurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiStreamRequest {
  providerSlug: string;
  model?: string;
  systemInstruction: string;
  messages: ChatTurnMessage[];
  signal?: AbortSignal;
  onChunk: (delta: string) => void;
  agentCode?: string;
}

async function streamSingleProvider(
  provider: typeof aiProviders.$inferSelect,
  req: AiStreamRequest,
): Promise<AiCompletionResult> {
  const startedAt = Date.now();
  const model = req.model || provider.defaultModel;
  let fullText = '';

  if (provider.providerType === 'gemini') {
    const ai = getGeminiClient();
    const contents = req.messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    const isGemini4 =
      model.startsWith('gemini-4-') || model.startsWith('gemini-3');

    const stream = await ai.models.generateContentStream({
      model,
      contents,
      config: {
        systemInstruction: req.systemInstruction,
        ...(isGemini4 && model === 'gemini-4-hydrogen'
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : {}),
      },
    });

    for await (const chunk of stream) {
      if (req.signal?.aborted) break;
      const delta = chunk.text ?? '';
      if (delta) {
        fullText += delta;
        req.onChunk(delta);
      }
    }

    const totalPromptChars =
      req.systemInstruction.length +
      req.messages.reduce((sum, m) => sum + m.content.length, 0);
    return {
      text: fullText,
      providerSlug: provider.slug,
      modelUsed: model,
      promptTokens: Math.ceil(totalPromptChars / 4),
      completionTokens: Math.ceil(fullText.length / 4),
      latencyMs: Date.now() - startedAt,
    };
  }

  if (!provider.encryptedApiKey) {
    throw new Error(`No API credential configured for provider "${provider.name}".`);
  }
  const apiKey = decryptSecret(provider.encryptedApiKey);

  if (provider.providerType === 'anthropic') {
    const base = provider.baseUrl
      ? validateExternalBaseUrl(provider.baseUrl)
      : 'https://api.anthropic.com';
    const resp = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        stream: true,
        system: req.systemInstruction,
        messages: req.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      }),
      signal: req.signal ?? AbortSignal.timeout(90000),
    });

    if (!resp.ok || !resp.body) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`Anthropic HTTP ${resp.status}: ${errBody.slice(0, 300)}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      if (req.signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          const evt = JSON.parse(raw) as {
            type?: string;
            delta?: { type?: string; text?: string };
          };
          if (evt.type === 'content_block_delta' && evt.delta?.text) {
            fullText += evt.delta.text;
            req.onChunk(evt.delta.text);
          }
        } catch {
          // ignore partial JSON frame
        }
      }
    }

    return {
      text: fullText,
      providerSlug: provider.slug,
      modelUsed: model,
      promptTokens: Math.ceil(
        req.messages.reduce((s, m) => s + m.content.length, 0) / 4,
      ),
      completionTokens: Math.ceil(fullText.length / 4),
      latencyMs: Date.now() - startedAt,
    };
  }

  // OpenAI, OpenRouter, DeepSeek, Mistral, OpenAI-compatible streaming
  const defaultBases: Record<string, string> = {
    openai: 'https://api.openai.com/v1',
    openrouter: 'https://openrouter.ai/api/v1',
    deepseek: 'https://api.deepseek.com/v1',
    mistral: 'https://api.mistral.ai/v1',
  };
  const base = provider.baseUrl
    ? validateExternalBaseUrl(provider.baseUrl)
    : defaultBases[provider.providerType];
  if (!base) {
    throw new Error(`Base URL is missing for provider "${provider.name}".`);
  }
  const endpoint = base.endsWith('/chat/completions')
    ? base
    : `${base}/chat/completions`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [
        { role: 'system', content: req.systemInstruction },
        ...req.messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
    signal: req.signal ?? AbortSignal.timeout(90000),
  });

  if (!resp.ok || !resp.body) {
    const errBody = await resp.text().catch(() => '');
    throw new Error(`${provider.name} HTTP ${resp.status}: ${errBody.slice(0, 300)}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    if (req.signal?.aborted) break;
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const raw = line.slice(5).trim();
      if (!raw || raw === '[DONE]') continue;
      try {
        const evt = JSON.parse(raw) as {
          choices?: Array<{ delta?: { content?: string } }>;
        };
        const delta = evt.choices?.[0]?.delta?.content ?? '';
        if (delta) {
          fullText += delta;
          req.onChunk(delta);
        }
      } catch {
        // ignore partial frame
      }
    }
  }

  return {
    text: fullText,
    providerSlug: provider.slug,
    modelUsed: model,
    promptTokens: Math.ceil(
      req.messages.reduce((s, m) => s + m.content.length, 0) / 4,
    ),
    completionTokens: Math.ceil(fullText.length / 4),
    latencyMs: Date.now() - startedAt,
  };
}

export async function streamWithProviderFallback(
  req: AiStreamRequest,
): Promise<AiCompletionResult> {
  const allProviders = await db.select().from(aiProviders);
  const primary = allProviders.find((p) => p.slug === req.providerSlug);

  const candidates: Array<typeof aiProviders.$inferSelect> = [];
  if (primary && primary.enabled) candidates.push(primary);
  if (primary?.fallbackProviderSlug) {
    const fb = allProviders.find(
      (p) => p.slug === primary.fallbackProviderSlug && p.enabled,
    );
    if (fb && !candidates.some((c) => c.slug === fb.slug)) {
      candidates.push(fb);
    }
  }
  const gemini = allProviders.find((p) => p.slug === 'gemini' && p.enabled);
  if (gemini && !candidates.some((c) => c.slug === gemini.slug)) {
    candidates.push(gemini);
  }

  if (candidates.length === 0) {
    throw new Error('No enabled AI providers are available for streaming.');
  }

  const errors: string[] = [];
  for (const candidate of candidates) {
    let emittedAnyChunk = false;
    try {
      const modelToUse =
        candidate.slug === primary?.slug
          ? req.model || candidate.defaultModel
          : candidate.defaultModel;
      const result = await streamSingleProvider(candidate, {
        ...req,
        model: modelToUse,
        onChunk: (delta) => {
          emittedAnyChunk = true;
          req.onChunk(delta);
        },
      });
      await recordProviderUsage(candidate, result);
      return result;
    } catch (err) {
      if (req.signal?.aborted) {
        throw err;
      }
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`${candidate.name}: ${message}`);
      await db
        .update(aiProviders)
        .set({
          status: 'error',
          lastError: message.slice(0, 500),
          updatedAt: new Date(),
        })
        .where(eq(aiProviders.id, candidate.id));
      // If chunks already started streaming mid-response, don't splice a second provider mid-sentence
      if (emittedAnyChunk) {
        throw err;
      }
    }
  }

  throw new Error(`All candidate AI providers failed: ${errors.join(' | ')}`);
}

export async function testProviderConnection(slug: string) {
  const [provider] = await db
    .select()
    .from(aiProviders)
    .where(eq(aiProviders.slug, slug));

  if (!provider) {
    throw new Error('Provider not found.');
  }

  try {
    const res = await callSingleProvider(provider, {
      providerSlug: provider.slug,
      model: provider.defaultModel,
      systemInstruction: 'Respond with exactly the single word OK.',
      prompt: 'Health check ping. Reply OK.',
    });

    await recordProviderUsage(provider, res);
    return {
      ok: true,
      latencyMs: res.latencyMs,
      modelUsed: res.modelUsed,
      replyPreview: res.text.slice(0, 40),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(aiProviders)
      .set({
        status: 'error',
        lastError: message.slice(0, 500),
        lastTestedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(aiProviders.id, provider.id));
    return {
      ok: false,
      error: message,
    };
  }
}
