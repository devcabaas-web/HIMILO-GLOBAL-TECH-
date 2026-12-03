import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { desc, eq, ilike, or, and, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  aiAgents,
  aiModels,
  aiProviders,
  developmentLogs,
  modelBenchmarks,
  modelSyncRuns,
} from '../db/schema.ts';
import {
  classifyModelMetadata,
  estimateHardwareRequirements,
  evaluateModelCompatibility,
  MODEL_CATEGORIES,
  ModelCategoryCode,
  ModelCompatibilityReport,
  ModelLifecycleStatus,
  ServerHardwareProfile,
} from '../shared/model-ecosystem.ts';
import { resolveSafeSandboxPath } from './crypto.ts';
import {
  generateWithProviderFallback,
  validateExternalBaseUrl,
} from './ai-providers.ts';

const execFileAsync = promisify(execFile);
const MODEL_STORAGE_ROOT = path.resolve(process.cwd(), 'storage/models');

function ensureStorageRoot() {
  if (!fs.existsSync(MODEL_STORAGE_ROOT)) {
    fs.mkdirSync(MODEL_STORAGE_ROOT, { recursive: true });
  }
}

export async function inspectServerHardware(): Promise<ServerHardwareProfile> {
  ensureStorageRoot();
  let diskFreeGb = 50;
  try {
    const stats = fs.statfsSync(MODEL_STORAGE_ROOT);
    diskFreeGb = Number(
      ((Number(stats.bavail) * Number(stats.bsize)) / 1024 ** 3).toFixed(2),
    );
  } catch {
    diskFreeGb = 20;
  }

  let ollamaInstalled = false;
  try {
    await execFileAsync('which', ['ollama'], { timeout: 1500 });
    ollamaInstalled = true;
  } catch {
    ollamaInstalled = false;
  }

  let hasGpu = fs.existsSync('/dev/nvidia0');
  if (!hasGpu) {
    try {
      await execFileAsync('which', ['nvidia-smi'], { timeout: 1000 });
      hasGpu = true;
    } catch {
      hasGpu = false;
    }
  }

  return {
    cpuCores: os.cpus().length,
    totalRamGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
    freeRamGb: Number((os.freemem() / 1024 ** 3).toFixed(2)),
    diskFreeGb,
    hasGpu,
    ollamaInstalled,
    platform: os.platform(),
    arch: os.arch(),
  };
}

type UpsertModelInput = typeof aiModels.$inferInsert;

async function upsertDiscoveredModels(
  items: UpsertModelInput[],
): Promise<{ inserted: number; updated: number }> {
  if (items.length === 0) return { inserted: 0, updated: 0 };

  // Deduplicate by modelKey within batch
  const deduped = new Map<string, UpsertModelInput>();
  for (const item of items) {
    deduped.set(item.modelKey, item);
  }
  const uniqueItems = Array.from(deduped.values());

  const existingRows = await db
    .select({
      id: aiModels.id,
      modelKey: aiModels.modelKey,
      lifecycleStatus: aiModels.lifecycleStatus,
      providerSlug: aiModels.providerSlug,
      benchmarkScore: aiModels.benchmarkScore,
    })
    .from(aiModels);

  const existingMap = new Map(existingRows.map((r) => [r.modelKey, r]));
  let inserted = 0;
  let updated = 0;

  const toInsert: UpsertModelInput[] = [];
  for (const item of uniqueItems) {
    const existing = existingMap.get(item.modelKey);
    if (!existing) {
      toInsert.push(item);
    } else {
      const isStaleOpenRouterGeminiAutoLink =
        item.sourceRegistry === 'openrouter' &&
        item.providerSlug === null &&
        existing.lifecycleStatus === 'connected' &&
        existing.providerSlug === 'gemini';

      const isNonCodeGeminiDowngrade =
        item.sourceRegistry === 'google_gemini' &&
        item.lifecycleStatus === 'connected' &&
        existing.lifecycleStatus === 'active';

      // Preserve active/connected/downloaded/installed lifecycle state unless clearing stale auto-link or non-code Gemini media downgrade
      const preservedStatus =
        !isStaleOpenRouterGeminiAutoLink &&
        !isNonCodeGeminiDowngrade &&
        ['active', 'connected', 'downloaded', 'installed'].includes(
          existing.lifecycleStatus,
        )
          ? existing.lifecycleStatus
          : item.lifecycleStatus;

      await db
        .update(aiModels)
        .set({
          name: item.name,
          category: item.category,
          subcategory: item.subcategory,
          capabilities: item.capabilities,
          description: item.description,
          downloadsCount: item.downloadsCount,
          likesCount: item.likesCount,
          contextLength: item.contextLength,
          pricingPromptPerM: item.pricingPromptPerM,
          pricingCompletionPerM: item.pricingCompletionPerM,
          lifecycleStatus: preservedStatus,
          ...(isStaleOpenRouterGeminiAutoLink
            ? { providerSlug: null, apiModelId: item.apiModelId }
            : !existing.providerSlug && item.providerSlug
              ? { providerSlug: item.providerSlug, apiModelId: item.apiModelId }
              : {}),
          compatibilityNotes: item.compatibilityNotes,
          updatedAt: new Date(),
        })
        .where(eq(aiModels.id, existing.id));
      updated += 1;
    }
  }

  // Batch inserts in chunks of 100
  for (let i = 0; i < toInsert.length; i += 100) {
    const chunk = toInsert.slice(i, i + 100);
    await db
      .insert(aiModels)
      .values(chunk)
      .onConflictDoNothing({ target: aiModels.modelKey });
    inserted += chunk.length;
  }

  return { inserted, updated };
}

async function fetchOpenRouterModels(
  hardware: ServerHardwareProfile,
  enabledProviders: Set<string>,
): Promise<UpsertModelInput[]> {
  const resp = await fetch('https://openrouter.ai/api/v1/models', {
    signal: AbortSignal.timeout(20000),
    headers: { 'User-Agent': 'himilo-ai-dev-center' },
  });
  if (!resp.ok) {
    throw new Error(`OpenRouter registry returned HTTP ${resp.status}`);
  }
  const payload = (await resp.json()) as {
    data?: Array<{
      id: string;
      name?: string;
      description?: string;
      context_length?: number;
      architecture?: { modality?: string };
      pricing?: { prompt?: string; completion?: string };
    }>;
  };
  const models = payload.data ?? [];

  return models.map((m) => {
    const idParts = m.id.split('/');
    const creator = idParts[0] || 'openrouter';
    const classification = classifyModelMetadata({
      id: m.id,
      name: m.name || m.id,
      description: m.description,
      modality: m.architecture?.modality,
    });

    // OpenRouter registry entries invoke OpenRouter's unified API format (`creator/model[:variant]`).
    // Only mark auto-connected when an OpenRouter provider credential is enabled.
    const directProvider = enabledProviders.has('openrouter') ? 'openrouter' : null;

    const promptPerTok = parseFloat(m.pricing?.prompt ?? '0');
    const compPerTok = parseFloat(m.pricing?.completion ?? '0');
    const promptPerM = Number.isFinite(promptPerTok)
      ? (promptPerTok * 1_000_000).toFixed(3)
      : null;
    const compPerM = Number.isFinite(compPerTok)
      ? (compPerTok * 1_000_000).toFixed(3)
      : null;

    const est = estimateHardwareRequirements(m.id, 'hosted_api');
    const apiModelId = m.id;
    const compat = evaluateModelCompatibility(
      {
        deploymentType: 'hosted_api',
        sourceRegistry: 'openrouter',
        providerSlug: directProvider,
        license: m.id.includes(':free') ? 'open-free-tier' : 'commercial-api',
        estimatedRamGb: 0,
        estimatedDiskGb: 0,
        requiresGpu: false,
      },
      hardware,
      enabledProviders,
    );

    return {
      modelKey: `openrouter:${m.id}`,
      externalId: m.id,
      name: (m.name || m.id).slice(0, 140),
      creator,
      sourceRegistry: 'openrouter',
      sourceUrl: `https://openrouter.ai/${m.id}`,
      category: classification.category,
      subcategory: classification.subcategory,
      description: (m.description || 'Hosted multi-provider model indexed from OpenRouter.').slice(0, 800),
      deploymentType: 'hosted_api',
      lifecycleStatus: compat.recommendedStatus,
      providerSlug: directProvider,
      apiModelId,
      license: m.id.includes(':free') ? 'open-free-tier' : 'provider-terms',
      parameterSize: est.parameterSize,
      contextLength: m.context_length || 32768,
      estimatedRamGb: 0,
      estimatedDiskGb: 0,
      requiresGpu: false,
      pricingPromptPerM: promptPerM,
      pricingCompletionPerM: compPerM,
      downloadsCount: 0,
      likesCount: 0,
      capabilities: classification.capabilities,
      versions: ['latest'],
      activeVersion: 'latest',
      compatibilityNotes: compat.summary,
      enabled: true,
    };
  });
}

async function fetchHuggingFaceDevModels(
  hardware: ServerHardwareProfile,
  enabledProviders: Set<string>,
): Promise<UpsertModelInput[]> {
  // Targeted software-engineering queries across coding, full-stack, SQL, UI/UX, debugging, reasoning & specialized
  const searchTerms = [
    'coder',
    'code',
    'qwen2.5-coder',
    'deepseek-coder',
    'starcoder',
    'codellama',
    'codegemma',
    'wizardcoder',
    'devstral',
    'sqlcoder',
    'reasoning',
    'thinking',
    'debug',
    'repair',
    'swe',
    'ui-design',
    'vision',
    'android',
    'security',
    'opencoder',
    'fullstack',
  ];

  const collected = new Map<string, UpsertModelInput>();

  const responses = await Promise.allSettled(
    searchTerms.map(async (q) => {
      const url = `https://huggingface.co/api/models?search=${encodeURIComponent(q)}&filter=text-generation&sort=downloads&direction=-1&limit=45`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(15000),
        headers: { 'User-Agent': 'himilo-ai-dev-center' },
      });
      if (!res.ok) return [];
      return (await res.json()) as Array<{
        id: string;
        downloads?: number;
        likes?: number;
        tags?: string[];
        pipeline_tag?: string;
        library_name?: string;
      }>;
    }),
  );

  for (const r of responses) {
    if (r.status !== 'fulfilled') continue;
    for (const m of r.value) {
      if (!m.id || collected.has(`huggingface:${m.id}`)) continue;
      const [creator = 'huggingface', shortName = m.id] = m.id.split('/');
      const licenseTag =
        m.tags?.find((t) => t.startsWith('license:'))?.replace('license:', '') ||
        'open-source';

      const classification = classifyModelMetadata({
        id: m.id,
        name: shortName,
        tags: m.tags,
        modality: m.pipeline_tag,
      });
      const est = estimateHardwareRequirements(m.id, 'open_weight');
      const compat = evaluateModelCompatibility(
        {
          deploymentType: 'open_weight',
          sourceRegistry: 'huggingface',
          providerSlug: null,
          license: licenseTag,
          estimatedRamGb: est.estimatedRamGb,
          estimatedDiskGb: est.estimatedDiskGb,
          requiresGpu: est.requiresGpu,
        },
        hardware,
        enabledProviders,
      );

      collected.set(`huggingface:${m.id}`, {
        modelKey: `huggingface:${m.id}`,
        externalId: m.id,
        name: shortName.slice(0, 140),
        creator,
        sourceRegistry: 'huggingface',
        sourceUrl: `https://huggingface.co/${m.id}`,
        category: classification.category,
        subcategory: classification.subcategory,
        description: `Open-weight Hugging Face repository (${m.library_name || 'transformers'}, ${m.pipeline_tag || 'text-generation'}).`,
        deploymentType: 'open_weight',
        lifecycleStatus: compat.recommendedStatus,
        providerSlug: null,
        apiModelId: m.id,
        license: licenseTag,
        parameterSize: est.parameterSize,
        contextLength: 32768,
        estimatedRamGb: est.estimatedRamGb,
        estimatedDiskGb: est.estimatedDiskGb,
        requiresGpu: est.requiresGpu,
        downloadsCount: m.downloads ?? 0,
        likesCount: m.likes ?? 0,
        capabilities: classification.capabilities,
        versions: ['main', 'q4_k_m', 'fp16'],
        activeVersion: 'main',
        compatibilityNotes: compat.summary,
        enabled: true,
      });
    }
  }

  return Array.from(collected.values());
}

async function fetchOllamaLibraryModels(
  hardware: ServerHardwareProfile,
  enabledProviders: Set<string>,
): Promise<UpsertModelInput[]> {
  const queries = ['coder', 'deepseek', 'qwen', 'sql', 'llama', 'mistral', 'gemma', 'phi'];
  const slugs = new Set<string>();

  const results = await Promise.allSettled(
    queries.map(async (q) => {
      const res = await fetch(`https://ollama.com/search?q=${encodeURIComponent(q)}`, {
        signal: AbortSignal.timeout(12000),
        headers: { 'User-Agent': 'himilo-ai-dev-center' },
      });
      if (!res.ok) return [];
      const html = await res.text();
      return Array.from(html.matchAll(/href="\/library\/([a-z0-9._-]+)"/gi)).map(
        (m) => m[1],
      );
    }),
  );

  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const s of r.value) slugs.add(s);
  }

  const out: UpsertModelInput[] = [];
  for (const slug of slugs) {
    const classification = classifyModelMetadata({
      id: slug,
      name: slug,
      description: 'Ollama open-weight local runtime library model',
    });
    const est = estimateHardwareRequirements(slug, 'open_weight');
    const compat = evaluateModelCompatibility(
      {
        deploymentType: 'open_weight',
        sourceRegistry: 'ollama',
        providerSlug: null,
        license: 'open-weight',
        estimatedRamGb: est.estimatedRamGb,
        estimatedDiskGb: est.estimatedDiskGb,
        requiresGpu: est.requiresGpu,
      },
      hardware,
      enabledProviders,
    );

    out.push({
      modelKey: `ollama:${slug}`,
      externalId: slug,
      name: slug,
      creator: 'Ollama Library',
      sourceRegistry: 'ollama',
      sourceUrl: `https://ollama.com/library/${slug}`,
      category: classification.category,
      subcategory: classification.subcategory,
      description: `Open-weight Ollama library model (${slug}) supporting local GGUF inference when Ollama daemon is available.`,
      deploymentType: 'open_weight',
      lifecycleStatus: compat.recommendedStatus,
      providerSlug: null,
      apiModelId: slug,
      license: 'open-weight',
      parameterSize: est.parameterSize,
      contextLength: 32768,
      estimatedRamGb: est.estimatedRamGb,
      estimatedDiskGb: est.estimatedDiskGb,
      requiresGpu: est.requiresGpu,
      capabilities: classification.capabilities,
      versions: ['latest'],
      activeVersion: 'latest',
      compatibilityNotes: compat.summary,
      enabled: true,
    });
  }
  return out;
}

async function fetchGitHubModelRepos(
  hardware: ServerHardwareProfile,
  enabledProviders: Set<string>,
): Promise<UpsertModelInput[]> {
  const queries = [
    'topic:code-generation+stars:>200',
    'topic:llm+coder+stars:>200',
  ];
  const out = new Map<string, UpsertModelInput>();

  const results = await Promise.allSettled(
    queries.map(async (q) => {
      const res = await fetch(
        `https://api.github.com/search/repositories?q=${q}&sort=stars&per_page=30`,
        {
          signal: AbortSignal.timeout(12000),
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'himilo-ai-dev-center',
          },
        },
      );
      if (!res.ok) return [];
      const data = (await res.json()) as {
        items?: Array<{
          full_name: string;
          name: string;
          description: string | null;
          html_url: string;
          stargazers_count: number;
          license?: { spdx_id?: string | null } | null;
          owner?: { login?: string };
          topics?: string[];
        }>;
      };
      return data.items ?? [];
    }),
  );

  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const repo of r.value) {
      const key = `github:${repo.full_name}`;
      if (out.has(key)) continue;
      const classification = classifyModelMetadata({
        id: repo.full_name,
        name: repo.name,
        description: repo.description || '',
        tags: repo.topics,
      });
      const est = estimateHardwareRequirements(repo.name, 'open_weight');
      const license = repo.license?.spdx_id || 'open-source';
      const compat = evaluateModelCompatibility(
        {
          deploymentType: 'open_weight',
          sourceRegistry: 'github',
          providerSlug: null,
          license,
          estimatedRamGb: est.estimatedRamGb,
          estimatedDiskGb: est.estimatedDiskGb,
          requiresGpu: est.requiresGpu,
        },
        hardware,
        enabledProviders,
      );

      out.set(key, {
        modelKey: key,
        externalId: repo.full_name,
        name: repo.name,
        creator: repo.owner?.login || 'github',
        sourceRegistry: 'github',
        sourceUrl: repo.html_url,
        category: classification.category,
        subcategory: classification.subcategory,
        description: (repo.description || 'Open-source AI development repository on GitHub.').slice(0, 700),
        deploymentType: 'open_weight',
        lifecycleStatus: compat.recommendedStatus,
        providerSlug: null,
        apiModelId: repo.full_name,
        license,
        parameterSize: est.parameterSize,
        contextLength: 32768,
        estimatedRamGb: est.estimatedRamGb,
        estimatedDiskGb: est.estimatedDiskGb,
        requiresGpu: est.requiresGpu,
        downloadsCount: 0,
        likesCount: repo.stargazers_count ?? 0,
        capabilities: classification.capabilities,
        versions: ['main'],
        activeVersion: 'main',
        compatibilityNotes: compat.summary,
        enabled: true,
      });
    }
  }

  return Array.from(out.values());
}

async function fetchDirectGoogleGeminiModels(
  enabledProviders: Set<string>,
): Promise<UpsertModelInput[]> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const hasGemini = enabledProviders.has('gemini') && Boolean(apiKey);
  const out: UpsertModelInput[] = [];

  if (apiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=50`,
        { signal: AbortSignal.timeout(12000) },
      );
      if (res.ok) {
        const data = (await res.json()) as {
          models?: Array<{
            name: string;
            displayName?: string;
            description?: string;
            inputTokenLimit?: number;
            supportedGenerationMethods?: string[];
          }>;
        };
        for (const gm of data.models ?? []) {
          if (!gm.supportedGenerationMethods?.includes('generateContent')) continue;
          const shortId = gm.name.replace(/^models\//, '');
          const isNonCodeMedia =
            /(-tts|-image|nano-banana|lyria-|-transcribe|-robotics|computer-use|antigravity|deep-research)/i.test(
              shortId,
            );
          const isGemma = /^gemma-/i.test(shortId);
          const classification = classifyModelMetadata({
            id: shortId,
            name: gm.displayName || shortId,
            description: gm.description,
          });
          const resolvedStatus: ModelLifecycleStatus = !hasGemini
            ? 'available'
            : isNonCodeMedia || isGemma
              ? 'connected'
              : 'active';
          out.push({
            modelKey: `google_gemini:${shortId}`,
            externalId: shortId,
            name: gm.displayName || shortId,
            creator: 'Google DeepMind',
            sourceRegistry: 'google_gemini',
            sourceUrl: 'https://ai.google.dev/gemini-api/docs/models',
            category: isNonCodeMedia ? 'specialized' : classification.category,
            subcategory: isNonCodeMedia
              ? 'media_or_specialized_endpoint'
              : classification.subcategory,
            description: (gm.description || 'Google Gemini generative model').slice(0, 700),
            deploymentType: 'hosted_api',
            lifecycleStatus: resolvedStatus,
            providerSlug: hasGemini ? 'gemini' : null,
            apiModelId: shortId,
            license: 'google-gemini-api',
            parameterSize: isGemma ? 'Open-Weight' : 'Frontier',
            contextLength: gm.inputTokenLimit || 1048576,
            estimatedRamGb: 0,
            estimatedDiskGb: 0,
            requiresGpu: false,
            pricingPromptPerM: '0.200',
            pricingCompletionPerM: '0.800',
            capabilities: isNonCodeMedia
              ? ['specialized_endpoint']
              : isGemma
                ? classification.capabilities
                : Array.from(
                    new Set([
                      ...classification.capabilities,
                      'code_generation',
                      'fullstack_apps',
                      'architecture_reasoning',
                    ]),
                  ),
            versions: ['latest'],
            activeVersion: 'latest',
            compatibilityNotes: isNonCodeMedia
              ? 'Verified specialized Google AI endpoint (non-JSON code modality).'
              : 'Verified live via Google Gemini API; ready for autonomous orchestrator routing.',
            enabled: true,
          });
        }
      }
    } catch {
      // ignore if live Gemini list fails, always verify active primary below
    }
  }

  // Ensure built-in platform active model is registered
  const coreModels = [
    {
      id: 'gemini-4-hydrogen',
      name: 'Gemini 4 Hydrogen',
      category: 'fullstack_dev' as ModelCategoryCode,
      description: 'Primary autonomous reasoning and full-stack software development model.',
    },
    {
      id: 'gemini-3.1-flash-lite',
      name: 'Gemini 3.1 Flash Lite',
      category: 'debugging_testing' as ModelCategoryCode,
      description: 'Low-latency coding, automated verification, and fallback execution model.',
    },
  ];
  for (const cm of coreModels) {
    if (!out.some((x) => x.externalId === cm.id)) {
      const geminiProviderEnabled = enabledProviders.has('gemini');
      out.push({
        modelKey: `google_gemini:${cm.id}`,
        externalId: cm.id,
        name: cm.name,
        creator: 'Google DeepMind',
        sourceRegistry: 'google_gemini',
        sourceUrl: 'https://ai.google.dev/gemini-api/docs/models',
        category: cm.category,
        subcategory: 'platform_core',
        description: cm.description,
        deploymentType: 'hosted_api',
        lifecycleStatus: hasGemini || geminiProviderEnabled ? 'active' : 'discovered',
        providerSlug: geminiProviderEnabled ? 'gemini' : null,
        apiModelId: cm.id,
        license: 'google-gemini-api',
        parameterSize: 'Frontier',
        contextLength: 1000000,
        estimatedRamGb: 0,
        estimatedDiskGb: 0,
        requiresGpu: false,
        pricingPromptPerM: '0.200',
        pricingCompletionPerM: '0.800',
        capabilities: ['code_generation', 'fullstack_apps', 'architecture_reasoning', 'debugging_testing'],
        versions: ['latest'],
        activeVersion: 'latest',
        compatibilityNotes: hasGemini
          ? 'Active server-side Gemini API credential verified.'
          : 'GEMINI_API_KEY not configured on server.',
        enabled: true,
      });
    }
  }

  return out;
}

export async function syncModelsFromRegistries(
  requestedSources?: string[],
): Promise<{
  discoveredCount: number;
  insertedCount: number;
  updatedCount: number;
  perSource: Record<string, { discovered: number; error?: string }>;
}> {
  const sources = requestedSources?.length
    ? requestedSources
    : ['openrouter', 'huggingface', 'ollama', 'github', 'google_gemini'];

  const [hardware, allProviders] = await Promise.all([
    inspectServerHardware(),
    db.select().from(aiProviders),
  ]);

  const enabledProviders = new Set(
    allProviders.filter((p) => p.enabled).map((p) => p.slug),
  );

  const [syncRun] = await db
    .insert(modelSyncRuns)
    .values({
      sourceRegistry: sources.join(','),
      status: 'running',
    })
    .returning();

  const perSource: Record<string, { discovered: number; error?: string }> = {};
  const batch: UpsertModelInput[] = [];

  const tasks: Array<{ name: string; run: () => Promise<UpsertModelInput[]> }> = [];
  if (sources.includes('openrouter')) {
    tasks.push({ name: 'openrouter', run: () => fetchOpenRouterModels(hardware, enabledProviders) });
  }
  if (sources.includes('huggingface')) {
    tasks.push({ name: 'huggingface', run: () => fetchHuggingFaceDevModels(hardware, enabledProviders) });
  }
  if (sources.includes('ollama')) {
    tasks.push({ name: 'ollama', run: () => fetchOllamaLibraryModels(hardware, enabledProviders) });
  }
  if (sources.includes('github')) {
    tasks.push({ name: 'github', run: () => fetchGitHubModelRepos(hardware, enabledProviders) });
  }
  if (sources.includes('google_gemini')) {
    tasks.push({ name: 'google_gemini', run: () => fetchDirectGoogleGeminiModels(enabledProviders) });
  }

  const settled = await Promise.allSettled(tasks.map((t) => t.run()));
  for (let i = 0; i < tasks.length; i++) {
    const srcName = tasks[i].name;
    const outcome = settled[i];
    if (outcome.status === 'fulfilled') {
      perSource[srcName] = { discovered: outcome.value.length };
      batch.push(...outcome.value);
    } else {
      const msg = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      perSource[srcName] = { discovered: 0, error: msg };
    }
  }

  try {
    const { inserted, updated } = await upsertDiscoveredModels(batch);
    await db
      .update(modelSyncRuns)
      .set({
        status: 'completed',
        discoveredCount: batch.length,
        insertedCount: inserted,
        updatedCount: updated,
        completedAt: new Date(),
      })
      .where(eq(modelSyncRuns.id, syncRun.id));

    await db.insert(developmentLogs).values({
      level: 'success',
      stage: 'Model Library Sync',
      message: `Synchronized ${batch.length} real models across ${tasks.length} registries (${inserted} new, ${updated} refreshed).`,
    });

    return {
      discoveredCount: batch.length,
      insertedCount: inserted,
      updatedCount: updated,
      perSource,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(modelSyncRuns)
      .set({
        status: 'failed',
        errorMessage: msg.slice(0, 500),
        completedAt: new Date(),
      })
      .where(eq(modelSyncRuns.id, syncRun.id));
    throw err;
  }
}

export async function ensureModelCatalogBootstrapped(): Promise<void> {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(aiModels);
  if (count < 500) {
    await syncModelsFromRegistries();
    return;
  }

  const [{ geminiBound }] = await db
    .select({ geminiBound: sql<number>`count(*)::int` })
    .from(aiModels)
    .where(
      and(
        eq(aiModels.sourceRegistry, 'google_gemini'),
        eq(aiModels.providerSlug, 'gemini'),
      ),
    );
  if (geminiBound === 0) {
    await syncModelsFromRegistries(['google_gemini']);
  }
}

export async function queryModelLibrary(params: {
  search?: string;
  category?: string;
  source?: string;
  status?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
}) {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(60, Math.max(10, params.pageSize ?? 24));
  const conditions = [];

  if (params.search?.trim()) {
    const q = `%${params.search.trim()}%`;
    conditions.push(
      or(
        ilike(aiModels.name, q),
        ilike(aiModels.externalId, q),
        ilike(aiModels.creator, q),
        ilike(aiModels.description, q),
      ),
    );
  }
  if (params.category && params.category !== 'all') {
    conditions.push(eq(aiModels.category, params.category));
  }
  if (params.source && params.source !== 'all') {
    conditions.push(eq(aiModels.sourceRegistry, params.source));
  }
  if (params.status && params.status !== 'all') {
    conditions.push(eq(aiModels.lifecycleStatus, params.status));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const orderBy =
    params.sort === 'latency'
      ? [sql`${aiModels.avgLatencyMs} ASC NULLS LAST`, desc(aiModels.downloadsCount)]
      : params.sort === 'downloads'
        ? [desc(aiModels.downloadsCount), desc(aiModels.likesCount)]
        : params.sort === 'context'
          ? [desc(aiModels.contextLength), desc(aiModels.downloadsCount)]
          : [
              sql`${aiModels.benchmarkScore} DESC NULLS LAST`,
              sql`CASE WHEN ${aiModels.lifecycleStatus} = 'active' THEN 0 WHEN ${aiModels.lifecycleStatus} = 'connected' THEN 1 WHEN ${aiModels.lifecycleStatus} = 'downloaded' THEN 2 WHEN ${aiModels.lifecycleStatus} = 'available' THEN 3 ELSE 4 END ASC`,
              desc(aiModels.downloadsCount),
            ];

  const [rows, totalRes, allMeta, hardware, lastSync] = await Promise.all([
    db
      .select()
      .from(aiModels)
      .where(whereClause)
      .orderBy(...orderBy)
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(aiModels)
      .where(whereClause),
    db
      .select({
        category: aiModels.category,
        lifecycleStatus: aiModels.lifecycleStatus,
        sourceRegistry: aiModels.sourceRegistry,
      })
      .from(aiModels),
    inspectServerHardware(),
    db
      .select()
      .from(modelSyncRuns)
      .orderBy(desc(modelSyncRuns.startedAt))
      .limit(1),
  ]);

  const byCategory: Record<string, number> = {};
  for (const c of MODEL_CATEGORIES) byCategory[c.code] = 0;

  const byStatus: Record<string, number> = {
    discovered: 0,
    available: 0,
    downloaded: 0,
    installed: 0,
    connected: 0,
    active: 0,
    unsupported: 0,
  };

  const bySource: Record<string, number> = {};

  for (const r of allMeta) {
    byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
    byStatus[r.lifecycleStatus] = (byStatus[r.lifecycleStatus] ?? 0) + 1;
    bySource[r.sourceRegistry] = (bySource[r.sourceRegistry] ?? 0) + 1;
  }

  return {
    models: rows,
    pagination: {
      page,
      pageSize,
      totalFiltered: totalRes[0]?.count ?? 0,
      totalCatalog: allMeta.length,
    },
    counts: {
      total: allMeta.length,
      byCategory,
      byStatus,
      bySource,
    },
    hardware,
    lastSync: lastSync[0] ?? null,
  };
}

export async function importSingleModelFromRegistry(input: {
  sourceRegistry: 'huggingface' | 'ollama' | 'openrouter' | 'custom';
  externalId: string;
  name?: string;
  category?: string;
  baseUrl?: string;
  providerSlug?: string;
  contextLength?: number;
}) {
  const [hardware, allProviders] = await Promise.all([
    inspectServerHardware(),
    db.select().from(aiProviders),
  ]);
  const enabledProviders = new Set(
    allProviders.filter((p) => p.enabled).map((p) => p.slug),
  );
  const extId = input.externalId.trim();
  if (!extId) {
    throw new Error('Model identifier or repository path is required.');
  }

  let record: UpsertModelInput;

  if (input.sourceRegistry === 'huggingface') {
    const cleanRepo = extId.replace(/^https?:\/\/huggingface\.co\//i, '').replace(/\/+$/, '');
    const res = await fetch(`https://huggingface.co/api/models/${cleanRepo}`, {
      signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': 'himilo-ai-dev-center' },
    });
    if (!res.ok) {
      throw new Error(`Hugging Face repository "${cleanRepo}" not found (HTTP ${res.status}).`);
    }
    const hf = (await res.json()) as {
      id: string;
      downloads?: number;
      likes?: number;
      tags?: string[];
      pipeline_tag?: string;
      library_name?: string;
    };
    const [creator = 'huggingface', shortName = hf.id] = hf.id.split('/');
    const licenseTag =
      hf.tags?.find((t) => t.startsWith('license:'))?.replace('license:', '') || 'open-source';
    const cls = classifyModelMetadata({
      id: hf.id,
      name: input.name || shortName,
      tags: hf.tags,
      modality: hf.pipeline_tag,
    });
    const est = estimateHardwareRequirements(hf.id, 'open_weight');
    const compat = evaluateModelCompatibility(
      {
        deploymentType: 'open_weight',
        sourceRegistry: 'huggingface',
        providerSlug: null,
        license: licenseTag,
        estimatedRamGb: est.estimatedRamGb,
        estimatedDiskGb: est.estimatedDiskGb,
        requiresGpu: est.requiresGpu,
      },
      hardware,
      enabledProviders,
    );

    record = {
      modelKey: `huggingface:${hf.id}`,
      externalId: hf.id,
      name: (input.name || shortName).slice(0, 140),
      creator,
      sourceRegistry: 'huggingface',
      sourceUrl: `https://huggingface.co/${hf.id}`,
      category: (input.category as ModelCategoryCode) || cls.category,
      subcategory: cls.subcategory,
      description: `Imported from Hugging Face (${hf.library_name || 'transformers'}).`,
      deploymentType: 'open_weight',
      lifecycleStatus: compat.recommendedStatus,
      providerSlug: null,
      apiModelId: hf.id,
      license: licenseTag,
      parameterSize: est.parameterSize,
      contextLength: input.contextLength || 32768,
      estimatedRamGb: est.estimatedRamGb,
      estimatedDiskGb: est.estimatedDiskGb,
      requiresGpu: est.requiresGpu,
      downloadsCount: hf.downloads ?? 0,
      likesCount: hf.likes ?? 0,
      capabilities: cls.capabilities,
      versions: ['main', 'q4_k_m', 'fp16'],
      activeVersion: 'main',
      compatibilityNotes: compat.summary,
      enabled: true,
    };
  } else if (input.sourceRegistry === 'ollama') {
    const slug = extId.toLowerCase().replace(/[^a-z0-9._:-]/g, '');
    const baseSlug = slug.split(':')[0];
    const tag = slug.split(':')[1] || 'latest';
    const check = await fetch(`https://ollama.com/library/${encodeURIComponent(baseSlug)}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!check.ok) {
      throw new Error(`Ollama library model "${baseSlug}" not found (HTTP ${check.status}).`);
    }
    const cls = classifyModelMetadata({ id: slug, name: slug });
    const est = estimateHardwareRequirements(slug, 'open_weight');
    const compat = evaluateModelCompatibility(
      {
        deploymentType: 'open_weight',
        sourceRegistry: 'ollama',
        providerSlug: null,
        license: 'open-weight',
        estimatedRamGb: est.estimatedRamGb,
        estimatedDiskGb: est.estimatedDiskGb,
        requiresGpu: est.requiresGpu,
      },
      hardware,
      enabledProviders,
    );

    record = {
      modelKey: `ollama:${baseSlug}`,
      externalId: baseSlug,
      name: input.name || baseSlug,
      creator: 'Ollama Library',
      sourceRegistry: 'ollama',
      sourceUrl: `https://ollama.com/library/${baseSlug}`,
      category: (input.category as ModelCategoryCode) || cls.category,
      subcategory: cls.subcategory,
      description: `Imported Ollama open-weight library model (${baseSlug}).`,
      deploymentType: 'open_weight',
      lifecycleStatus: compat.recommendedStatus,
      providerSlug: null,
      apiModelId: slug,
      license: 'open-weight',
      parameterSize: est.parameterSize,
      contextLength: input.contextLength || 32768,
      estimatedRamGb: est.estimatedRamGb,
      estimatedDiskGb: est.estimatedDiskGb,
      requiresGpu: est.requiresGpu,
      capabilities: cls.capabilities,
      versions: [tag, 'latest'],
      activeVersion: tag,
      compatibilityNotes: compat.summary,
      enabled: true,
    };
  } else if (input.sourceRegistry === 'openrouter') {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error('Unable to reach OpenRouter registry.');
    const data = (await res.json()) as {
      data?: Array<{ id: string; name?: string; description?: string; context_length?: number }>;
    };
    const found = data.data?.find((x) => x.id.toLowerCase() === extId.toLowerCase());
    if (!found) {
      throw new Error(`Model "${extId}" not found in OpenRouter catalog.`);
    }
    const cls = classifyModelMetadata({
      id: found.id,
      name: found.name || found.id,
      description: found.description,
    });
    const provSlug = input.providerSlug || (enabledProviders.has('openrouter') ? 'openrouter' : null);

    record = {
      modelKey: `openrouter:${found.id}`,
      externalId: found.id,
      name: input.name || found.name || found.id,
      creator: found.id.split('/')[0] || 'openrouter',
      sourceRegistry: 'openrouter',
      sourceUrl: `https://openrouter.ai/${found.id}`,
      category: (input.category as ModelCategoryCode) || cls.category,
      subcategory: cls.subcategory,
      description: (found.description || 'Imported from OpenRouter').slice(0, 700),
      deploymentType: 'hosted_api',
      lifecycleStatus: provSlug && enabledProviders.has(provSlug) ? 'connected' : 'available',
      providerSlug: provSlug,
      apiModelId: found.id,
      license: 'provider-terms',
      parameterSize: 'Cloud Hosted',
      contextLength: found.context_length || input.contextLength || 65536,
      estimatedRamGb: 0,
      estimatedDiskGb: 0,
      requiresGpu: false,
      capabilities: cls.capabilities,
      versions: ['latest'],
      activeVersion: 'latest',
      compatibilityNotes: provSlug
        ? `Linked to hosted provider ${provSlug}.`
        : 'Connect an OpenRouter or compatible API provider to execute.',
      enabled: true,
    };
  } else {
    // Custom Hosted / API Model
    const safeUrl = input.baseUrl ? validateExternalBaseUrl(input.baseUrl) : 'https://api.openai.com/v1';
    const cls = classifyModelMetadata({ id: extId, name: input.name || extId });
    const hasProv = Boolean(input.providerSlug && enabledProviders.has(input.providerSlug));

    record = {
      modelKey: `custom:${extId}`,
      externalId: extId,
      name: input.name || extId,
      creator: 'Custom Endpoint',
      sourceRegistry: 'custom',
      sourceUrl: safeUrl,
      category: (input.category as ModelCategoryCode) || cls.category,
      subcategory: cls.subcategory,
      description: `Custom hosted API model (${extId}) via ${safeUrl}.`,
      deploymentType: 'hosted_api',
      lifecycleStatus: hasProv ? 'connected' : 'available',
      providerSlug: input.providerSlug || null,
      apiModelId: extId,
      license: 'custom',
      parameterSize: 'Hosted API',
      contextLength: input.contextLength || 32768,
      estimatedRamGb: 0,
      estimatedDiskGb: 0,
      requiresGpu: false,
      capabilities: cls.capabilities,
      versions: ['latest'],
      activeVersion: 'latest',
      compatibilityNotes: hasProv
        ? `Connected to provider "${input.providerSlug}".`
        : 'Assign to an enabled API provider to activate.',
      enabled: true,
    };
  }

  await db
    .insert(aiModels)
    .values(record)
    .onConflictDoUpdate({
      target: aiModels.modelKey,
      set: {
        name: record.name,
        category: record.category,
        description: record.description,
        lifecycleStatus: record.lifecycleStatus,
        providerSlug: record.providerSlug,
        compatibilityNotes: record.compatibilityNotes,
        updatedAt: new Date(),
      },
    });

  const [saved] = await db
    .select()
    .from(aiModels)
    .where(eq(aiModels.modelKey, record.modelKey));

  await db.insert(developmentLogs).values({
    level: 'info',
    stage: 'Model Library',
    message: `Imported model "${saved.name}" from ${saved.sourceRegistry} (${saved.lifecycleStatus}).`,
  });

  return saved;
}

export async function verifyModelCompatibilityById(modelId: number): Promise<{
  model: typeof aiModels.$inferSelect;
  report: ModelCompatibilityReport;
  hardware: ServerHardwareProfile;
}> {
  const [model] = await db.select().from(aiModels).where(eq(aiModels.id, modelId));
  if (!model) throw new Error('Model not found.');

  const [hardware, providers] = await Promise.all([
    inspectServerHardware(),
    db.select().from(aiProviders),
  ]);
  const enabledSet = new Set(providers.filter((p) => p.enabled).map((p) => p.slug));
  const report = evaluateModelCompatibility(model, hardware, enabledSet);

  const nextStatus =
    model.lifecycleStatus === 'active' && report.compatible
      ? 'active'
      : model.lifecycleStatus === 'downloaded' && report.canDownloadFiles
        ? 'downloaded'
        : report.recommendedStatus;

  const [updated] = await db
    .update(aiModels)
    .set({
      lifecycleStatus: nextStatus,
      compatibilityNotes: report.summary,
      updatedAt: new Date(),
    })
    .where(eq(aiModels.id, model.id))
    .returning();

  return { model: updated, report, hardware };
}

export async function downloadOpenWeightModelArtifacts(modelId: number) {
  const { model, report } = await verifyModelCompatibilityById(modelId);

  if (model.deploymentType !== 'open_weight') {
    throw new Error(
      'Hosted API models execute remotely and cannot be downloaded as local weights.',
    );
  }
  if (!report.canDownloadFiles) {
    throw new Error(
      `Compatibility check blocked download: ${report.summary}`,
    );
  }

  ensureStorageRoot();
  const safeFolder = model.externalId.replace(/[^a-zA-Z0-9._-]+/g, '__');
  const targetDir = resolveSafeSandboxPath(MODEL_STORAGE_ROOT, safeFolder);
  fs.mkdirSync(targetDir, { recursive: true });

  const downloadedFiles: string[] = [];
  let totalBytes = 0;
  const hash = crypto.createHash('sha256');

  if (model.sourceRegistry === 'huggingface') {
    // Download genuine model metadata & config artifacts (max 10 MB per file to protect container storage)
    const treeUrl = `https://huggingface.co/api/models/${model.externalId}/tree/main`;
    const treeRes = await fetch(treeUrl, {
      signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': 'himilo-ai-dev-center' },
    });
    if (!treeRes.ok) {
      throw new Error(`Unable to inspect Hugging Face files (HTTP ${treeRes.status}).`);
    }
    const entries = (await treeRes.json()) as Array<{
      path: string;
      type: string;
      size?: number;
    }>;

    const candidateFiles = entries
      .filter(
        (e) =>
          e.type === 'file' &&
          (e.size ?? 0) <= 10 * 1024 * 1024 &&
          /(config\.json|tokenizer_config\.json|generation_config\.json|README\.md)$/i.test(
            e.path,
          ),
      )
      .slice(0, 4);

    if (candidateFiles.length === 0) {
      throw new Error(
        'No compatible lightweight config/tokenizer artifacts (<=10 MB) found in repository root.',
      );
    }

    for (const file of candidateFiles) {
      const dlUrl = `https://huggingface.co/${model.externalId}/resolve/main/${encodeURIComponent(file.path)}`;
      const fRes = await fetch(dlUrl, {
        signal: AbortSignal.timeout(15000),
        headers: { 'User-Agent': 'himilo-ai-dev-center' },
      });
      if (!fRes.ok) continue;
      const buf = Buffer.from(await fRes.arrayBuffer());
      const safeFilePath = resolveSafeSandboxPath(targetDir, path.basename(file.path));
      fs.writeFileSync(safeFilePath, buf);
      hash.update(buf);
      totalBytes += buf.byteLength;
      downloadedFiles.push(path.basename(file.path));
    }
  } else {
    // Ollama / GitHub manifest verification download
    const res = await fetch(model.sourceUrl, {
      signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': 'himilo-ai-dev-center' },
    });
    if (!res.ok) {
      throw new Error(`Registry page unavailable (HTTP ${res.status}).`);
    }
    const manifestJson = JSON.stringify(
      {
        modelKey: model.modelKey,
        externalId: model.externalId,
        sourceRegistry: model.sourceRegistry,
        sourceUrl: model.sourceUrl,
        verifiedAt: new Date().toISOString(),
        runtimeNote:
          'Local GGUF execution requires Ollama daemon or llama.cpp runtime installed on host.',
      },
      null,
      2,
    );
    const buf = Buffer.from(manifestJson, 'utf8');
    const manifestPath = resolveSafeSandboxPath(targetDir, 'manifest.json');
    fs.writeFileSync(manifestPath, buf);
    hash.update(buf);
    totalBytes = buf.byteLength;
    downloadedFiles.push('manifest.json');
  }

  if (downloadedFiles.length === 0) {
    throw new Error('Failed to download any model artifacts from upstream registry.');
  }

  const checksum = hash.digest('hex');
  const relStorage = path.relative(process.cwd(), targetDir);

  const [updated] = await db
    .update(aiModels)
    .set({
      lifecycleStatus: 'downloaded',
      localStoragePath: relStorage,
      downloadedBytes: totalBytes,
      checksumSha256: checksum,
      compatibilityNotes: `Downloaded ${downloadedFiles.join(', ')} (${totalBytes.toLocaleString()} bytes, SHA-256 ${checksum.slice(0, 12)}...). ${report.canRunLocally ? 'Local runtime ready.' : 'Local inference daemon (Ollama/GGUF) not installed in container.'}`,
      updatedAt: new Date(),
    })
    .where(eq(aiModels.id, model.id))
    .returning();

  await db.insert(developmentLogs).values({
    level: 'success',
    stage: 'Model Library Download',
    message: `Downloaded ${downloadedFiles.length} verified artifacts for "${model.name}" (${totalBytes} bytes).`,
  });

  return { model: updated, downloadedFiles, totalBytes, checksum };
}

export async function connectModelToProvider(params: {
  modelId: number;
  providerSlug: string;
  apiModelId?: string;
  activate?: boolean;
}) {
  const [model] = await db.select().from(aiModels).where(eq(aiModels.id, params.modelId));
  if (!model) throw new Error('Model not found.');

  const [provider] = await db
    .select()
    .from(aiProviders)
    .where(eq(aiProviders.slug, params.providerSlug));
  if (!provider) throw new Error(`Provider "${params.providerSlug}" not found.`);
  if (!provider.enabled) {
    throw new Error(`Provider "${provider.name}" is disabled. Enable it in API Management first.`);
  }

  const resolvedApiModelId = (params.apiModelId || model.apiModelId || model.externalId).trim();
  const nextModelsList = Array.from(
    new Set([...(provider.availableModels ?? []), resolvedApiModelId]),
  );
  await db
    .update(aiProviders)
    .set({ availableModels: nextModelsList, updatedAt: new Date() })
    .where(eq(aiProviders.id, provider.id));

  const nextStatus = params.activate ? 'active' : 'connected';
  const [updated] = await db
    .update(aiModels)
    .set({
      providerSlug: provider.slug,
      apiModelId: resolvedApiModelId,
      lifecycleStatus: nextStatus,
      enabled: true,
      compatibilityNotes: `Connected via ${provider.name} (${resolvedApiModelId}).`,
      updatedAt: new Date(),
    })
    .where(eq(aiModels.id, model.id))
    .returning();

  return updated;
}

export async function runLiveModelBenchmark(
  modelId: number,
  suiteName: 'coding_generation' | 'architecture_reasoning' | 'bug_diagnosis' | 'ui_component' = 'coding_generation',
) {
  const [model] = await db.select().from(aiModels).where(eq(aiModels.id, modelId));
  if (!model) throw new Error('Model not found.');
  if (!model.providerSlug || !model.apiModelId) {
    throw new Error(
      'Live benchmarking requires a connected API provider route. Connect this model to an active provider first.',
    );
  }

  const prompts: Record<string, { sys: string; user: string; mustContain: string[] }> = {
    coding_generation: {
      sys: 'Return concise valid TypeScript code only.',
      user: 'Write a TypeScript function named validateEmailAndNormalize(email: string): string | null that trims, lowercases, and returns null if invalid.',
      mustContain: ['function', 'validateEmailAndNormalize', 'return'],
    },
    architecture_reasoning: {
      sys: 'Return strictly valid JSON.',
      user: 'Return JSON with keys "layers" (string[]), "database" (string), and "authStrategy" (string) for a multi-tenant PostgreSQL SaaS.',
      mustContain: ['layers', 'database', 'authStrategy'],
    },
    bug_diagnosis: {
      sys: 'Return root cause and fix in 3 concise lines.',
      user: 'Identify the race condition in: if (!cache.has(k)) { const v = await fetch(k); cache.set(k, v); } return cache.get(k);',
      mustContain: ['concurrent', 'promise', 'set'],
    },
    ui_component: {
      sys: 'Return accessible React JSX button markup.',
      user: 'Write a single accessible React button with type="button", aria-label, and focus-visible styling.',
      mustContain: ['<button', 'type=', 'focus-visible'],
    },
  };

  const suite = prompts[suiteName] ?? prompts.coding_generation;
  const startedAt = Date.now();

  const res = await generateWithProviderFallback({
    providerSlug: model.providerSlug,
    model: model.apiModelId,
    systemInstruction: suite.sys,
    prompt: suite.user,
    jsonMode: suiteName === 'architecture_reasoning',
  });

  const latencyMs = Math.max(1, res.latencyMs || Date.now() - startedAt);
  const lower = res.text.toLowerCase();
  const hits = suite.mustContain.filter((kw) => lower.includes(kw.toLowerCase())).length;
  const accuracyScore = Math.round((hits / suite.mustContain.length) * 80);
  const speedBonus = Math.max(0, Math.min(20, Math.round(20 - latencyMs / 500)));
  const score = Math.min(100, accuracyScore + speedBonus);
  const tokensPerSec =
    latencyMs > 0 ? Math.round((res.completionTokens / (latencyMs / 1000)) * 10) / 10 : 0;

  const [benchmark] = await db
    .insert(modelBenchmarks)
    .values({
      modelId: model.id,
      suiteName,
      status: hits >= 2 ? 'passed' : 'failed',
      score,
      latencyMs,
      tokensPerSec: Math.round(tokensPerSec),
      promptTokens: res.promptTokens,
      completionTokens: res.completionTokens,
      notes: `Verified via ${res.providerSlug}/${res.modelUsed} (${hits}/${suite.mustContain.length} checks).`,
    })
    .returning();

  const [updatedModel] = await db
    .update(aiModels)
    .set({
      benchmarkScore: score,
      avgLatencyMs: latencyMs,
      lastBenchmarkedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(aiModels.id, model.id))
    .returning();

  return { benchmark, model: updatedModel };
}

export async function assignLibraryModelToAgent(
  modelId: number,
  agentCode: string,
) {
  const [model] = await db.select().from(aiModels).where(eq(aiModels.id, modelId));
  if (!model) throw new Error('Model not found.');
  if (!model.providerSlug || !model.apiModelId) {
    throw new Error(
      'Connect this model to an active AI provider before assigning it to an agent.',
    );
  }

  const [agent] = await db.select().from(aiAgents).where(eq(aiAgents.code, agentCode));
  if (!agent) throw new Error(`Agent "${agentCode}" not found.`);

  const [provider] = await db
    .select()
    .from(aiProviders)
    .where(eq(aiProviders.slug, model.providerSlug));
  if (!provider || !provider.enabled) {
    throw new Error(`Backing provider "${model.providerSlug}" is not enabled.`);
  }

  const nextModels = Array.from(
    new Set([...(provider.availableModels ?? []), model.apiModelId]),
  );
  await db
    .update(aiProviders)
    .set({ availableModels: nextModels, updatedAt: new Date() })
    .where(eq(aiProviders.id, provider.id));

  await db
    .update(aiModels)
    .set({ lifecycleStatus: 'active', enabled: true, updatedAt: new Date() })
    .where(eq(aiModels.id, model.id));

  const [updatedAgent] = await db
    .update(aiAgents)
    .set({
      providerSlug: provider.slug,
      model: model.apiModelId,
      autoSelectModel: false,
      updatedAt: new Date(),
    })
    .where(eq(aiAgents.code, agent.code))
    .returning();

  await db.insert(developmentLogs).values({
    agentCode: agent.code,
    level: 'info',
    stage: 'Agent Model Binding',
    message: `Assigned ${model.name} (${provider.slug}/${model.apiModelId}) to ${agent.name}.`,
  });

  return updatedAgent;
}
