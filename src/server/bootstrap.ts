import { db } from '../db/index.ts';
import { aiAgents, aiProviders } from '../db/schema.ts';
import { SPECIALIZED_AGENTS } from '../shared/pipeline.ts';
import { ensureModelCatalogBootstrapped } from './model-ecosystem-service.ts';
import { eq } from 'drizzle-orm';

let bootPromise: Promise<void> | null = null;

export async function ensureSystemSeeded(): Promise<void> {
  if (!bootPromise) {
    bootPromise = seedCoreRecords().catch((err) => {
      bootPromise = null;
      throw err;
    });
  }
  return bootPromise;
}

async function seedCoreRecords(): Promise<void> {
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());

  const existingGemini = await db
    .select()
    .from(aiProviders)
    .where(eq(aiProviders.slug, 'gemini'));

  if (existingGemini.length === 0) {
    await db
      .insert(aiProviders)
      .values({
        slug: 'gemini',
        name: 'Google Gemini',
        providerType: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com',
        encryptedApiKey: null,
        keyPreview: hasGeminiKey ? 'Server Environment Key' : 'Missing Env Secret',
        defaultModel: 'gemini-4-hydrogen',
        availableModels: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
        fallbackProviderSlug: null,
        enabled: true,
        status: hasGeminiKey ? 'connected' : 'error',
        lastError: hasGeminiKey ? null : 'GEMINI_API_KEY is not configured in server secrets.',
      })
      .onConflictDoNothing({ target: aiProviders.slug });
  }

  for (const agent of SPECIALIZED_AGENTS) {
    await db
      .insert(aiAgents)
      .values({
        code: agent.code,
        name: agent.name,
        role: agent.role,
        specialty: agent.specialty,
        providerSlug: agent.providerSlug,
        model: agent.model,
        systemPrompt: agent.systemPrompt,
        enabled: true,
        status: 'idle',
      })
      .onConflictDoNothing({ target: aiAgents.code });
  }

  // Trigger non-blocking real registry discovery if ai_models catalog is < 500
  ensureModelCatalogBootstrapped().catch((err) => {
    console.warn('Initial model catalog sync deferred:', err instanceof Error ? err.message : err);
  });
}
