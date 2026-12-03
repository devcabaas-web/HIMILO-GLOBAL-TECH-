import 'dotenv/config';
import express from 'express';
import JSZip from 'jszip';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { desc, eq, sql } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import { db } from './src/db/index.ts';
import {
  agentTasks,
  aiAgents,
  aiModels,
  aiProviders,
  buildArtifacts,
  developmentLogs,
  executionRuns,
  modelBenchmarks,
  projectDeployments,
  projectFiles,
  projectFileVersions,
  projects,
  systemIntegrations,
} from './src/db/schema.ts';
import {
  AuthedRequest,
  handleAuthStatus,
  handleFirebaseLogin,
  handleOwnerBootstrap,
  handleOwnerLogin,
  requireOwnerAuth,
} from './src/server/auth.ts';
import { ensureSystemSeeded } from './src/server/bootstrap.ts';
import {
  encryptSecret,
  maskApiKey,
  signSessionToken,
  verifyRuntimeCryptoStatus,
  verifySessionToken,
} from './src/server/crypto.ts';
import {
  testProviderConnection,
  validateExternalBaseUrl,
} from './src/server/ai-providers.ts';
import {
  createGitHubAndroidRepo,
  downloadGitHubArtifactZip,
  getAndroidBuildInfraStatus,
  listAndroidWorkflowRuns,
  prepareAndTriggerAndroidBuild,
  syncProjectFilesToGitHub,
} from './src/server/android-builder.ts';
import {
  createOwnerConversation,
  createProjectFromConversation,
  deleteOwnerConversation,
  getConversationWithMessages,
  listOwnerConversations,
  prepareConversationStreamTurn,
  runStreamingChatCompletion,
  updateOwnerConversation,
} from './src/server/chat-service.ts';
import {
  assignLibraryModelToAgent,
  connectModelToProvider,
  downloadOpenWeightModelArtifacts,
  importSingleModelFromRegistry,
  inspectServerHardware,
  queryModelLibrary,
  runLiveModelBenchmark,
  syncModelsFromRegistries,
  verifyModelCompatibilityById,
} from './src/server/model-ecosystem-service.ts';
import { runDevelopmentPipeline } from './src/server/orchestrator.ts';
import {
  compileProjectPreviewBundle,
  createScopedPreviewToken,
  verifyScopedPreviewToken,
} from './src/server/preview-service.ts';
import {
  getPrePublishChecks,
  publishProject,
  readActivePublishedMeta,
  readPublishedAssetFile,
  rollbackToDeployment,
  runDeploymentHealthCheck,
} from './src/server/publishing-service.ts';
import { runProjectSandbox } from './src/server/sandbox.ts';
import {
  evaluateModelCompatibility,
  MODEL_CATEGORIES,
} from './src/shared/model-ecosystem.ts';
import {
  createInitialStagesState,
  sanitizeRelativeFilePath,
} from './src/shared/pipeline.ts';

function getGitHubOAuthRedirectUri(): string {
  const appUrl = process.env.APP_URL?.trim()?.replace(/\/+$/, '');
  if (!appUrl) {
    throw new Error('APP_URL environment variable is not configured.');
  }
  return `${appUrl}/auth/github/callback`;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const runningPipelines = new Set<number>();

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Ensure DB seed check runs lazily on API requests
  app.use('/api', async (_req, res, next) => {
    try {
      await ensureSystemSeeded();
      next();
    } catch (err) {
      console.error('System seed check error:', err);
      res.status(503).json({ error: 'Database connection is initializing. Please retry.' });
    }
  });

  // --- Public Auth Endpoints (Single-Owner Lock) ---
  app.get('/api/auth/status', handleAuthStatus);
  app.post('/api/auth/bootstrap', handleOwnerBootstrap);
  app.post('/api/auth/login', handleOwnerLogin);
  app.post('/api/auth/firebase', handleFirebaseLogin);

  // --- Protected Owner Session Endpoint ---
  app.get('/api/auth/me', requireOwnerAuth, (req: AuthedRequest, res) => {
    res.json({ owner: req.owner });
  });

  // --- Main Dashboard Telemetry (Real PostgreSQL Records) ---
  app.get('/api/dashboard', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const ownerId = req.owner!.id;
      const allProjects = await db
        .select()
        .from(projects)
        .where(eq(projects.ownerId, ownerId))
        .orderBy(desc(projects.updatedAt));

      const allAgents = await db.select().from(aiAgents);
      const allProviders = await db.select().from(aiProviders);
      const allTasks = await db.select().from(agentTasks);
      const recentLogs = await db
        .select()
        .from(developmentLogs)
        .orderBy(desc(developmentLogs.createdAt))
        .limit(20);

      const totalTokensUsed = allProviders.reduce(
        (acc, p) => acc + p.totalPromptTokens + p.totalCompletionTokens,
        0,
      );

      res.json({
        stats: {
          totalProjects: allProjects.length,
          activeProjects: allProjects.filter((p) =>
            ['planning', 'developing', 'testing', 'debugging'].includes(p.status),
          ).length,
          completedProjects: allProjects.filter((p) => p.status === 'completed')
            .length,
          runningAgents: allAgents.filter((a) => a.status === 'running').length,
          connectedProviders: allProviders.filter(
            (p) => p.enabled && p.status === 'connected',
          ).length,
          totalTokensUsed,
          totalTasks: allTasks.length,
          failedTasks: allTasks.filter((t) => t.status === 'failed').length,
        },
        recentProjects: allProjects.slice(0, 6),
        recentLogs,
      });
    } catch (err) {
      console.error('Dashboard fetch error:', err);
      res.status(500).json({ error: 'Failed to load dashboard statistics.' });
    }
  });

  // --- AI Provider Management Center ---
  app.get('/api/providers', requireOwnerAuth, async (_req, res) => {
    try {
      const rows = await db
        .select({
          id: aiProviders.id,
          slug: aiProviders.slug,
          name: aiProviders.name,
          providerType: aiProviders.providerType,
          baseUrl: aiProviders.baseUrl,
          keyPreview: aiProviders.keyPreview,
          defaultModel: aiProviders.defaultModel,
          availableModels: aiProviders.availableModels,
          fallbackProviderSlug: aiProviders.fallbackProviderSlug,
          enabled: aiProviders.enabled,
          status: aiProviders.status,
          lastError: aiProviders.lastError,
          lastLatencyMs: aiProviders.lastLatencyMs,
          lastTestedAt: aiProviders.lastTestedAt,
          totalRequests: aiProviders.totalRequests,
          totalPromptTokens: aiProviders.totalPromptTokens,
          totalCompletionTokens: aiProviders.totalCompletionTokens,
          estimatedCostUsd: aiProviders.estimatedCostUsd,
        })
        .from(aiProviders)
        .orderBy(aiProviders.id);

      res.json({ providers: rows });
    } catch (err) {
      console.error('Providers fetch error:', err);
      res.status(500).json({ error: 'Failed to load AI providers.' });
    }
  });

  app.post('/api/providers', requireOwnerAuth, async (req, res) => {
    try {
      const {
        name,
        providerType,
        apiKey,
        baseUrl,
        defaultModel,
        availableModels,
        fallbackProviderSlug,
      } = req.body ?? {};

      const cleanType = String(providerType ?? '').trim();
      const cleanName = String(name ?? '').trim();
      const cleanKey = String(apiKey ?? '').trim();
      const cleanModel = String(defaultModel ?? '').trim();

      if (!cleanName || !cleanType || !cleanModel) {
        return res
          .status(400)
          .json({ error: 'Provider name, type, and default model are required.' });
      }
      if (cleanType === 'gemini') {
        return res.status(400).json({
          error: 'Google Gemini uses the managed server environment credential.',
        });
      }
      if (!cleanKey) {
        return res.status(400).json({ error: 'API credential is required.' });
      }

      let safeBaseUrl: string | null = null;
      if (baseUrl && String(baseUrl).trim()) {
        safeBaseUrl = validateExternalBaseUrl(String(baseUrl).trim());
      }

      const slugBase = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const slug = `${slugBase}-${Date.now().toString(36).slice(-4)}`;

      const modelsList = Array.isArray(availableModels) && availableModels.length > 0
        ? availableModels.map((m) => String(m).trim()).filter(Boolean)
        : [cleanModel];

      const [created] = await db
        .insert(aiProviders)
        .values({
          slug,
          name: cleanName,
          providerType: cleanType,
          baseUrl: safeBaseUrl,
          encryptedApiKey: encryptSecret(cleanKey),
          keyPreview: maskApiKey(cleanKey),
          defaultModel: cleanModel,
          availableModels: modelsList,
          fallbackProviderSlug: fallbackProviderSlug || 'gemini',
          enabled: true,
          status: 'untested',
        })
        .returning({
          id: aiProviders.id,
          slug: aiProviders.slug,
          name: aiProviders.name,
          providerType: aiProviders.providerType,
          baseUrl: aiProviders.baseUrl,
          keyPreview: aiProviders.keyPreview,
          defaultModel: aiProviders.defaultModel,
          availableModels: aiProviders.availableModels,
          fallbackProviderSlug: aiProviders.fallbackProviderSlug,
          enabled: aiProviders.enabled,
          status: aiProviders.status,
        });

      await db.insert(developmentLogs).values({
        level: 'info',
        stage: 'API Management',
        message: `Added AI provider "${cleanName}" (${cleanType}) with encrypted server-side credential.`,
      });

      res.status(201).json({ provider: created });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create provider.';
      res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/providers/:slug', requireOwnerAuth, async (req, res) => {
    try {
      const slug = req.params.slug;
      const [existing] = await db
        .select()
        .from(aiProviders)
        .where(eq(aiProviders.slug, slug));
      if (!existing) {
        return res.status(404).json({ error: 'Provider not found.' });
      }

      const { enabled, defaultModel, fallbackProviderSlug, baseUrl, apiKey } =
        req.body ?? {};

      const updates: Partial<typeof aiProviders.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (typeof enabled === 'boolean') {
        updates.enabled = enabled;
        if (!enabled) updates.status = 'disabled';
      }
      if (typeof defaultModel === 'string' && defaultModel.trim()) {
        updates.defaultModel = defaultModel.trim();
      }
      if (fallbackProviderSlug !== undefined) {
        updates.fallbackProviderSlug = fallbackProviderSlug || null;
      }
      if (typeof baseUrl === 'string' && existing.providerType !== 'gemini') {
        updates.baseUrl = baseUrl.trim()
          ? validateExternalBaseUrl(baseUrl.trim())
          : null;
      }
      if (typeof apiKey === 'string' && apiKey.trim() && existing.providerType !== 'gemini') {
        updates.encryptedApiKey = encryptSecret(apiKey.trim());
        updates.keyPreview = maskApiKey(apiKey.trim());
        updates.status = 'untested';
      }

      await db
        .update(aiProviders)
        .set(updates)
        .where(eq(aiProviders.id, existing.id));

      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update provider.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/providers/:slug/test', requireOwnerAuth, async (req, res) => {
    try {
      const result = await testProviderConnection(req.params.slug);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection test failed.';
      res.status(400).json({ ok: false, error: msg });
    }
  });

  app.delete('/api/providers/:slug', requireOwnerAuth, async (req, res) => {
    try {
      if (req.params.slug === 'gemini') {
        return res
          .status(400)
          .json({ error: 'Built-in Google Gemini provider cannot be deleted.' });
      }
      await db.delete(aiProviders).where(eq(aiProviders.slug, req.params.slug));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete provider.' });
    }
  });

  // --- Agent Control Center ---
  app.get('/api/agents', requireOwnerAuth, async (_req, res) => {
    try {
      const agents = await db.select().from(aiAgents).orderBy(aiAgents.id);
      const recentTasks = await db
        .select()
        .from(agentTasks)
        .orderBy(desc(agentTasks.createdAt))
        .limit(50);
      res.json({ agents, recentTasks });
    } catch {
      res.status(500).json({ error: 'Failed to load specialized agents.' });
    }
  });

  app.patch('/api/agents/:code', requireOwnerAuth, async (req, res) => {
    try {
      const { providerSlug, model, systemPrompt, enabled, autoSelectModel } = req.body ?? {};
      const updates: Partial<typeof aiAgents.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (typeof providerSlug === 'string' && providerSlug.trim()) {
        updates.providerSlug = providerSlug.trim();
      }
      if (typeof model === 'string' && model.trim()) {
        updates.model = model.trim();
      }
      if (typeof systemPrompt === 'string' && systemPrompt.trim()) {
        updates.systemPrompt = systemPrompt.trim();
      }
      if (typeof enabled === 'boolean') {
        updates.enabled = enabled;
      }
      if (typeof autoSelectModel === 'boolean') {
        updates.autoSelectModel = autoSelectModel;
      }
      await db
        .update(aiAgents)
        .set(updates)
        .where(eq(aiAgents.code, req.params.code));
      res.json({ ok: true });
    } catch {
      res.status(400).json({ error: 'Failed to update agent configuration.' });
    }
  });

  // --- Scalable AI Model Library Ecosystem (500+ Real Models) ---
  app.get('/api/models', requireOwnerAuth, async (req, res) => {
    try {
      const result = await queryModelLibrary({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        source: typeof req.query.source === 'string' ? req.query.source : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 24,
      });
      res.json({ categories: MODEL_CATEGORIES, ...result });
    } catch (err) {
      console.error('Model library query error:', err);
      res.status(500).json({ error: 'Failed to query AI Model Library.' });
    }
  });

  app.post('/api/models/sync', requireOwnerAuth, async (req, res) => {
    try {
      const sources = Array.isArray(req.body?.sources)
        ? req.body.sources.map(String)
        : undefined;
      const summary = await syncModelsFromRegistries(sources);
      res.json(summary);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Registry sync failed.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/models/import', requireOwnerAuth, async (req, res) => {
    try {
      const { sourceRegistry, externalId, name, category, baseUrl, providerSlug, contextLength } =
        req.body ?? {};
      if (!sourceRegistry || !externalId) {
        return res
          .status(400)
          .json({ error: 'Registry source and model identifier are required.' });
      }
      const saved = await importSingleModelFromRegistry({
        sourceRegistry,
        externalId: String(externalId),
        name: name ? String(name) : undefined,
        category: category ? String(category) : undefined,
        baseUrl: baseUrl ? String(baseUrl) : undefined,
        providerSlug: providerSlug ? String(providerSlug) : undefined,
        contextLength: contextLength ? Number(contextLength) : undefined,
      });
      res.status(201).json({ model: saved });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Model import failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/models/:id', requireOwnerAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const [model] = await db.select().from(aiModels).where(eq(aiModels.id, id));
      if (!model) return res.status(404).json({ error: 'Model not found.' });

      const [benchmarks, hardware, providerRows] = await Promise.all([
        db
          .select()
          .from(modelBenchmarks)
          .where(eq(modelBenchmarks.modelId, id))
          .orderBy(desc(modelBenchmarks.createdAt))
          .limit(12),
        inspectServerHardware(),
        db.select().from(aiProviders),
      ]);
      const enabledSet = new Set(providerRows.filter((p) => p.enabled).map((p) => p.slug));
      const compatibility = evaluateModelCompatibility(model, hardware, enabledSet);
      res.json({ model, benchmarks, compatibility, hardware });
    } catch {
      res.status(500).json({ error: 'Failed to inspect model details.' });
    }
  });

  app.post('/api/models/:id/verify', requireOwnerAuth, async (req, res) => {
    try {
      const result = await verifyModelCompatibilityById(Number(req.params.id));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Verification failed.' });
    }
  });

  app.post('/api/models/:id/download', requireOwnerAuth, async (req, res) => {
    try {
      const result = await downloadOpenWeightModelArtifacts(Number(req.params.id));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Download failed.' });
    }
  });

  app.post('/api/models/:id/connect', requireOwnerAuth, async (req, res) => {
    try {
      const { providerSlug, apiModelId, activate } = req.body ?? {};
      if (!providerSlug) {
        return res.status(400).json({ error: 'Provider slug is required.' });
      }
      const updated = await connectModelToProvider({
        modelId: Number(req.params.id),
        providerSlug: String(providerSlug),
        apiModelId: apiModelId ? String(apiModelId) : undefined,
        activate: Boolean(activate),
      });
      res.json({ model: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Connection failed.' });
    }
  });

  app.patch('/api/models/:id', requireOwnerAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const [existing] = await db.select().from(aiModels).where(eq(aiModels.id, id));
      if (!existing) return res.status(404).json({ error: 'Model not found.' });

      const { lifecycleStatus, activeVersion, enabled } = req.body ?? {};
      const updates: Partial<typeof aiModels.$inferInsert> = {
        updatedAt: new Date(),
      };

      if (typeof activeVersion === 'string' && activeVersion.trim()) {
        updates.activeVersion = activeVersion.trim();
        updates.versions = Array.from(
          new Set([...(existing.versions ?? []), activeVersion.trim()]),
        );
      }
      if (typeof enabled === 'boolean') {
        updates.enabled = enabled;
      }
      if (typeof lifecycleStatus === 'string' && lifecycleStatus.trim()) {
        const requested = lifecycleStatus.trim();
        if (requested === 'active') {
          if (existing.deploymentType === 'hosted_api' && !existing.providerSlug) {
            return res.status(400).json({
              error: 'Connect this hosted model to an enabled API provider before activating.',
            });
          }
          if (existing.deploymentType === 'open_weight' && existing.lifecycleStatus === 'unsupported' && !existing.providerSlug) {
            return res.status(400).json({
              error: 'Hardware verification marked this model unsupported locally. Connect a hosted API provider route instead.',
            });
          }
        }
        updates.lifecycleStatus = requested;
      }

      const [updated] = await db
        .update(aiModels)
        .set(updates)
        .where(eq(aiModels.id, id))
        .returning();
      res.json({ model: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Update failed.' });
    }
  });

  app.post('/api/models/:id/benchmark', requireOwnerAuth, async (req, res) => {
    try {
      const suiteName = req.body?.suiteName || 'coding_generation';
      const result = await runLiveModelBenchmark(Number(req.params.id), suiteName);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Benchmark failed.' });
    }
  });

  app.post('/api/models/:id/assign-agent', requireOwnerAuth, async (req, res) => {
    try {
      const agentCode = String(req.body?.agentCode ?? '').trim();
      if (!agentCode) return res.status(400).json({ error: 'agentCode is required.' });
      const agent = await assignLibraryModelToAgent(Number(req.params.id), agentCode);
      res.json({ agent });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Agent assignment failed.' });
    }
  });

  // --- Projects & Development Workspace ---
  app.get('/api/projects', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await db
        .select()
        .from(projects)
        .where(eq(projects.ownerId, req.owner!.id))
        .orderBy(desc(projects.updatedAt));
      res.json({ projects: rows });
    } catch {
      res.status(500).json({ error: 'Failed to fetch projects.' });
    }
  });

  app.post('/api/projects', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const { name, description, category, techStack, requirements, androidConfig } =
        req.body ?? {};
      const cleanName = String(name ?? '').trim();
      const cleanDesc = String(description ?? '').trim();
      const cleanReqs = String(requirements ?? '').trim();
      const cleanCat = String(category ?? 'Full-Stack Web').trim();

      if (!cleanName || !cleanReqs) {
        return res
          .status(400)
          .json({ error: 'Project name and requirements are required.' });
      }

      const stackArr = Array.isArray(techStack)
        ? techStack.map((s) => String(s).trim()).filter(Boolean)
        : ['TypeScript', 'React', 'Node.js', 'PostgreSQL'];

      const [created] = await db
        .insert(projects)
        .values({
          ownerId: req.owner!.id,
          name: cleanName,
          description: cleanDesc || cleanReqs.slice(0, 160),
          category: cleanCat,
          techStack: stackArr,
          requirements: cleanReqs,
          status: 'draft',
          currentStage: 0,
          stagesState: createInitialStagesState(),
          androidConfig: androidConfig ?? null,
        })
        .returning();

      await db.insert(developmentLogs).values({
        projectId: created.id,
        level: 'info',
        stage: 'Workspace',
        message: `Created project "${created.name}" (${created.category}).`,
      });

      res.status(201).json({ project: created });
    } catch (err) {
      console.error('Create project error:', err);
      res.status(500).json({ error: 'Failed to create project.' });
    }
  });

  app.get('/api/projects/:id', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }

      const [files, tasks, logs, executions, artifacts] = await Promise.all([
        db
          .select()
          .from(projectFiles)
          .where(eq(projectFiles.projectId, id))
          .orderBy(projectFiles.filePath),
        db
          .select()
          .from(agentTasks)
          .where(eq(agentTasks.projectId, id))
          .orderBy(desc(agentTasks.createdAt)),
        db
          .select()
          .from(developmentLogs)
          .where(eq(developmentLogs.projectId, id))
          .orderBy(desc(developmentLogs.createdAt))
          .limit(80),
        db
          .select()
          .from(executionRuns)
          .where(eq(executionRuns.projectId, id))
          .orderBy(desc(executionRuns.createdAt))
          .limit(20),
        db
          .select()
          .from(buildArtifacts)
          .where(eq(buildArtifacts.projectId, id))
          .orderBy(desc(buildArtifacts.createdAt)),
      ]);

      res.json({
        project,
        pipelineRunning: runningPipelines.has(id),
        files,
        tasks,
        logs,
        executions,
        artifacts,
      });
    } catch (err) {
      console.error('Get project detail error:', err);
      res.status(500).json({ error: 'Failed to load project workspace.' });
    }
  });

  app.patch('/api/projects/:id', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }

      const { name, description, category, techStack, requirements, androidConfig } =
        req.body ?? {};
      const updates: Partial<typeof projects.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (typeof name === 'string' && name.trim()) updates.name = name.trim();
      if (typeof description === 'string') updates.description = description.trim();
      if (typeof category === 'string' && category.trim()) updates.category = category.trim();
      if (Array.isArray(techStack)) updates.techStack = techStack.map(String);
      if (typeof requirements === 'string' && requirements.trim()) {
        updates.requirements = requirements.trim();
      }
      if (androidConfig && typeof androidConfig === 'object') {
        updates.androidConfig = androidConfig;
      }

      const [updated] = await db
        .update(projects)
        .set(updates)
        .where(eq(projects.id, id))
        .returning();
      res.json({ project: updated });
    } catch {
      res.status(400).json({ error: 'Failed to update project settings.' });
    }
  });

  app.delete('/api/projects/:id', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      await db.delete(projects).where(eq(projects.id, id));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete project.' });
    }
  });

  app.put('/api/projects/:id/files', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }

      const { filePath, content, language, commitNote } = req.body ?? {};
      const cleanPath = sanitizeRelativeFilePath(String(filePath ?? ''));
      const cleanContent = String(content ?? '');
      const cleanLang = String(language ?? 'typescript');

      const existing = await db
        .select()
        .from(projectFiles)
        .where(eq(projectFiles.projectId, id));
      const match = existing.find((f) => f.filePath === cleanPath);

      if (match) {
        const nextVersion = match.version + 1;
        await db
          .update(projectFiles)
          .set({
            content: cleanContent,
            language: cleanLang,
            generatedByAgent: 'owner_manual',
            version: nextVersion,
            updatedAt: new Date(),
          })
          .where(eq(projectFiles.id, match.id));

        await db.insert(projectFileVersions).values({
          projectId: id,
          filePath: cleanPath,
          language: cleanLang,
          content: cleanContent,
          generatedByAgent: 'owner_manual',
          version: nextVersion,
          commitNote: commitNote ? String(commitNote).slice(0, 140) : 'Manual save in Source Code',
        });
      } else {
        await db
          .insert(projectFiles)
          .values({
            projectId: id,
            filePath: cleanPath,
            language: cleanLang,
            content: cleanContent,
            generatedByAgent: 'owner_manual',
          });

        await db.insert(projectFileVersions).values({
          projectId: id,
          filePath: cleanPath,
          language: cleanLang,
          content: cleanContent,
          generatedByAgent: 'owner_manual',
          version: 1,
          commitNote: commitNote ? String(commitNote).slice(0, 140) : 'Created in Source Code',
        });
      }

      res.json({ ok: true, filePath: cleanPath });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save file.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/projects/:id/file-versions', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const versions = await db
        .select()
        .from(projectFileVersions)
        .where(eq(projectFileVersions.projectId, id))
        .orderBy(desc(projectFileVersions.createdAt))
        .limit(100);
      res.json({ versions });
    } catch {
      res.status(500).json({ error: 'Failed to load file version history.' });
    }
  });

  app.post('/api/projects/:id/files/restore', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const versionId = Number(req.body?.versionId);
      const [targetVer] = await db
        .select()
        .from(projectFileVersions)
        .where(eq(projectFileVersions.id, versionId));
      if (!targetVer || targetVer.projectId !== id) {
        return res.status(404).json({ error: 'File snapshot not found.' });
      }

      const existing = await db
        .select()
        .from(projectFiles)
        .where(eq(projectFiles.projectId, id));
      const currentFile = existing.find((f) => f.filePath === targetVer.filePath);
      if (currentFile) {
        const nextVersion = currentFile.version + 1;
        await db
          .update(projectFiles)
          .set({
            content: targetVer.content,
            version: nextVersion,
            generatedByAgent: 'owner_restore',
            updatedAt: new Date(),
          })
          .where(eq(projectFiles.id, currentFile.id));

        await db.insert(projectFileVersions).values({
          projectId: id,
          filePath: targetVer.filePath,
          language: targetVer.language,
          content: targetVer.content,
          generatedByAgent: 'owner_restore',
          version: nextVersion,
          commitNote: `Restored from snapshot v${targetVer.version}`,
        });
      }

      res.json({ ok: true, filePath: targetVer.filePath });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Restore failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/projects/:id/github-sync', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const outcome = await syncProjectFilesToGitHub(id);
      res.json(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GitHub sync failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/projects/:id/run-pipeline', requireOwnerAuth, async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const [project] = await db.select().from(projects).where(eq(projects.id, id));
    if (!project || project.ownerId !== req.owner!.id) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    if (runningPipelines.has(id)) {
      return res.status(409).json({ error: 'Pipeline is already running for this project.' });
    }

    runningPipelines.add(id);
    runDevelopmentPipeline(id)
      .catch((err) => {
        console.error(`Pipeline error for project ${id}:`, err);
      })
      .finally(() => {
        runningPipelines.delete(id);
      });

    res.status(202).json({
      started: true,
      message: 'Autonomous 11-stage pipeline started.',
    });
  });

  app.post('/api/projects/:id/sandbox', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const runType = req.body?.runType || 'sandbox_test';
      const result = await runProjectSandbox(id, runType);
      res.json({ execution: result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sandbox run failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/projects/:id/export-zip', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }

      const files = await db
        .select()
        .from(projectFiles)
        .where(eq(projectFiles.projectId, id));
      const zip = new JSZip();
      for (const f of files) {
        zip.file(f.filePath, f.content);
      }
      zip.file(
        'HIMILO_MANIFEST.json',
        JSON.stringify(
          {
            platform: 'HIMILO AI DEVELOPMENT CENTER',
            owner: 'DEV CABAAS',
            projectName: project.name,
            status: project.status,
            exportedAt: new Date().toISOString(),
            fileCount: files.length,
          },
          null,
          2,
        ),
      );

      const buffer = await zip.generateAsync({ type: 'nodebuffer' });
      const safeName = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'project';
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeName}-source.zip"`,
      );
      res.send(buffer);
    } catch {
      res.status(500).json({ error: 'Failed to export ZIP archive.' });
    }
  });

  // --- System Environment & Crypto Verification ---
  app.get('/api/system/env-status', requireOwnerAuth, async (_req, res) => {
    try {
      const runtime = verifyRuntimeCryptoStatus();
      const androidInfra = await getAndroidBuildInfraStatus();
      res.json({
        env: {
          ...runtime,
          androidInfra,
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to verify environment readiness.' });
    }
  });

  // --- Android Build Center & GitHub OAuth ---
  app.get('/api/android/status', requireOwnerAuth, async (req, res) => {
    try {
      const repo = typeof req.query.repo === 'string' ? req.query.repo : undefined;
      const infra = await getAndroidBuildInfraStatus(repo);
      res.json({ infra });
    } catch {
      res.status(500).json({ error: 'Failed to inspect Android build status.' });
    }
  });

  app.get('/api/android/github/oauth-url', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const clientId = process.env.GITHUB_OAUTH_CLIENT_ID?.trim();
      const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim();
      if (!clientId || !clientSecret) {
        return res.status(400).json({
          error:
            'GitHub OAuth is not configured on the server (GITHUB_OAUTH_CLIENT_ID and GITHUB_OAUTH_CLIENT_SECRET are required).',
        });
      }

      const redirectUri = getGitHubOAuthRedirectUri();
      const stateToken = signSessionToken(
        {
          ownerId: req.owner!.id,
          uid: req.owner!.uid,
          email: req.owner!.email,
          displayName: 'github_oauth_state',
        },
        600,
      );

      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: 'repo workflow',
        state: stateToken,
      });

      res.json({ url: `https://github.com/login/oauth/authorize?${params.toString()}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to build GitHub OAuth URL.';
      res.status(400).json({ error: msg });
    }
  });

  const handleGitHubOAuthCallback = async (req: express.Request, res: express.Response) => {
    const sendPopupResult = (ok: boolean, message: string) => {
      const payloadJson = JSON.stringify(
        ok
          ? { type: 'GITHUB_OAUTH_SUCCESS' }
          : { type: 'GITHUB_OAUTH_ERROR', error: message },
      );
      const safeText = message.replace(/[<>&"']/g, (ch) =>
        ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[ch] || ch),
      );
      res.status(ok ? 200 : 400).send(`<!doctype html>
<html>
  <body style="background:#050706;color:#e4e4e7;font-family:system-ui,sans-serif;padding:24px;">
    <p>${safeText}</p>
    <script>
      if (window.opener) {
        window.opener.postMessage(${payloadJson}, '*');
        window.close();
      } else {
        setTimeout(function() { window.location.href = '/'; }, 1200);
      }
    </script>
  </body>
</html>`);
    };

    try {
      const oauthError = req.query.error ? String(req.query.error) : null;
      if (oauthError) {
        return sendPopupResult(false, `GitHub authorization declined: ${oauthError}`);
      }

      const code = req.query.code ? String(req.query.code) : '';
      const state = req.query.state ? String(req.query.state) : '';
      const verifiedState = verifySessionToken(state);
      if (!verifiedState || verifiedState.displayName !== 'github_oauth_state') {
        return sendPopupResult(false, 'Invalid or expired GitHub OAuth state parameter.');
      }
      if (!code) {
        return sendPopupResult(false, 'Missing authorization code from GitHub.');
      }

      const clientId = process.env.GITHUB_OAUTH_CLIENT_ID?.trim();
      const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim();
      if (!clientId || !clientSecret) {
        return sendPopupResult(false, 'Server GitHub OAuth credentials are missing.');
      }

      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: getGitHubOAuthRedirectUri(),
        }),
        signal: AbortSignal.timeout(15000),
      });

      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        scope?: string;
        error?: string;
        error_description?: string;
      };
      if (!tokenRes.ok || !tokenData.access_token) {
        return sendPopupResult(
          false,
          tokenData.error_description || tokenData.error || 'GitHub token exchange failed.',
        );
      }

      const userRes = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'himilo-ai-dev-center',
        },
        signal: AbortSignal.timeout(10000),
      });
      const userData = (await userRes.json()) as { login?: string };
      const accountLogin = userData.login || 'github-user';

      const [existing] = await db
        .select()
        .from(systemIntegrations)
        .where(eq(systemIntegrations.provider, 'github'));

      if (existing) {
        await db
          .update(systemIntegrations)
          .set({
            accountLogin,
            encryptedAccessToken: encryptSecret(tokenData.access_token),
            tokenPreview: maskApiKey(tokenData.access_token),
            scopes: tokenData.scope || 'repo workflow',
            updatedAt: new Date(),
          })
          .where(eq(systemIntegrations.id, existing.id));
      } else {
        await db.insert(systemIntegrations).values({
          provider: 'github',
          accountLogin,
          encryptedAccessToken: encryptSecret(tokenData.access_token),
          tokenPreview: maskApiKey(tokenData.access_token),
          scopes: tokenData.scope || 'repo workflow',
        });
      }

      await db.insert(developmentLogs).values({
        level: 'success',
        stage: 'Android Build Center',
        message: `Connected GitHub account @${accountLogin} via OAuth for Android Build CI.`,
      });

      return sendPopupResult(true, 'GitHub account connected. Closing window...');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GitHub OAuth callback failed.';
      return sendPopupResult(false, msg);
    }
  };

  app.get(['/auth/github/callback', '/auth/github/callback/'], handleGitHubOAuthCallback);

  app.post('/api/android/github/create-repo', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const repoName = String(req.body?.repoName || 'himilo-android-builds').trim();
      const projectId = req.body?.projectId ? Number(req.body.projectId) : null;
      const created = await createGitHubAndroidRepo(repoName);

      if (projectId) {
        const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
        if (project && project.ownerId === req.owner!.id) {
          const updatedConfig = {
            ...(project.androidConfig ?? {}),
            githubRepo: created.fullName,
          };
          await db
            .update(projects)
            .set({ androidConfig: updatedConfig, updatedAt: new Date() })
            .where(eq(projects.id, projectId));
        }
      }

      await db.insert(developmentLogs).values({
        projectId: projectId || null,
        level: 'success',
        stage: 'Android Build Center',
        message: `Created private GitHub Actions Android repository ${created.fullName}.`,
      });

      res.status(201).json(created);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create GitHub repository.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/projects/:id/android-build', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const format = req.body?.format === 'aab' ? 'aab' : 'apk';
      const outcome = await prepareAndTriggerAndroidBuild(id, format);
      res.json(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Android build preparation failed.';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/projects/:id/android-zip', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const files = await db
        .select()
        .from(projectFiles)
        .where(eq(projectFiles.projectId, id));
      const androidFiles = files.filter(
        (f) => f.filePath.startsWith('android/') || f.filePath.startsWith('.github/'),
      );
      if (androidFiles.length === 0) {
        return res
          .status(404)
          .json({ error: 'Generate the Android Gradle project first.' });
      }
      const zip = new JSZip();
      for (const f of androidFiles) {
        zip.file(f.filePath, f.content);
      }
      const buffer = await zip.generateAsync({ type: 'nodebuffer' });
      const safeName = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'android';
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeName}-android-gradle.zip"`,
      );
      res.send(buffer);
    } catch {
      res.status(500).json({ error: 'Failed to export Android Gradle ZIP.' });
    }
  });

  app.get('/api/projects/:id/android-runs', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const data = await listAndroidWorkflowRuns(id);
      res.json(data);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load workflow runs.' });
    }
  });

  app.get('/api/projects/:id/android-artifacts/:artifactId/download', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const artifactId = Number(req.params.artifactId);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const { buffer, filename } = await downloadGitHubArtifactZip(id, artifactId);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Artifact download failed.' });
    }
  });

  // --- AI Development Chat Workspace (Real Streaming + Persistence) ---
  app.get('/api/chat/conversations', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const conversations = await listOwnerConversations(req.owner!.id);
      res.json({ conversations });
    } catch {
      res.status(500).json({ error: 'Failed to load chat conversations.' });
    }
  });

  app.post('/api/chat/conversations', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const { title, projectId, providerSlug, model, agentCode } = req.body ?? {};
      const conversation = await createOwnerConversation({
        ownerId: req.owner!.id,
        title: typeof title === 'string' ? title : undefined,
        projectId: projectId ? Number(projectId) : null,
        providerSlug: typeof providerSlug === 'string' ? providerSlug : undefined,
        model: typeof model === 'string' ? model : undefined,
        agentCode: typeof agentCode === 'string' ? agentCode : undefined,
      });
      res.status(201).json({ conversation });
    } catch {
      res.status(400).json({ error: 'Failed to create conversation.' });
    }
  });

  app.get('/api/chat/conversations/:id', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const data = await getConversationWithMessages(req.owner!.id, Number(req.params.id));
      if (!data) return res.status(404).json({ error: 'Conversation not found.' });
      res.json(data);
    } catch {
      res.status(500).json({ error: 'Failed to load conversation messages.' });
    }
  });

  app.patch('/api/chat/conversations/:id', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const updated = await updateOwnerConversation(
        req.owner!.id,
        Number(req.params.id),
        req.body ?? {},
      );
      if (!updated) return res.status(404).json({ error: 'Conversation not found.' });
      res.json({ conversation: updated });
    } catch {
      res.status(400).json({ error: 'Failed to update conversation.' });
    }
  });

  app.delete('/api/chat/conversations/:id', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const deleted = await deleteOwnerConversation(req.owner!.id, Number(req.params.id));
      if (!deleted) return res.status(404).json({ error: 'Conversation not found.' });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete conversation.' });
    }
  });

  app.post('/api/chat/conversations/:id/stream', requireOwnerAuth, async (req: AuthedRequest, res) => {
    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const conversationId = Number(req.params.id);
      const {
        prompt,
        attachments,
        editMessageId,
        regenerate,
        providerSlug,
        model,
        agentCode,
      } = req.body ?? {};

      const turn = await prepareConversationStreamTurn({
        ownerId: req.owner!.id,
        conversationId,
        prompt,
        attachments,
        editMessageId: editMessageId ? Number(editMessageId) : undefined,
        regenerate: Boolean(regenerate),
        providerSlug,
        model,
        agentCode,
      });

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const writeEvent = (event: string, payload: unknown) => {
        if (res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      };

      writeEvent('meta', {
        conversation: turn.conversation,
        providerSlug: turn.activeProvider,
        model: turn.activeModel,
        agentCode: turn.activeAgentCode,
      });

      const savedMessage = await runStreamingChatCompletion({
        conversationId: turn.conversation.id,
        providerSlug: turn.activeProvider,
        model: turn.activeModel,
        agentCode: turn.activeAgentCode,
        systemInstruction: turn.systemInstruction,
        historyTurns: turn.historyTurns,
        signal: abortController.signal,
        onChunk: (delta) => {
          writeEvent('chunk', { delta });
        },
      });

      writeEvent('done', { message: savedMessage });
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Streaming failed.';
      if (!res.headersSent) {
        res.status(400).json({ error: msg });
      } else {
        res.write(`event: error\ndata: ${JSON.stringify({ error: msg })}\n\n`);
        res.end();
      }
    }
  });

  app.post('/api/chat/conversations/:id/launch-project', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const created = await createProjectFromConversation({
        ownerId: req.owner!.id,
        conversationId: Number(req.params.id),
        name: req.body?.name,
        category: req.body?.category,
        techStack: req.body?.techStack,
      });
      res.status(201).json({ project: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create project from chat.' });
    }
  });

  // --- Isolated Live Preview Workspace ---
  app.post('/api/projects/:id/preview-token', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const previewToken = createScopedPreviewToken({
        ownerId: req.owner!.id,
        uid: req.owner!.uid,
        email: req.owner!.email,
        projectId: id,
      });
      const previewMeta = await compileProjectPreviewBundle(id);
      res.json({
        previewUrl: `/preview/${id}/?token=${encodeURIComponent(previewToken)}`,
        mode: previewMeta.mode,
        entryFile: previewMeta.entryFile,
        compileError: previewMeta.compileError,
        fileCount: previewMeta.fileCount,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to compile preview.' });
    }
  });

  app.get(['/preview/:projectId', '/preview/:projectId/'], async (req, res) => {
    try {
      const projectId = Number(req.params.projectId);
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      if (!verifyScopedPreviewToken(token, projectId)) {
        return res.status(401).send('<!doctype html><html><body style="background:#040605;color:#fca5a5;font-family:sans-serif;padding:24px;">Unauthorized or expired preview token. Click Refresh inside HIMILO Live Preview.</body></html>');
      }
      const bundle = await compileProjectPreviewBundle(projectId);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; connect-src 'self';",
      );
      res.send(bundle.html);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Preview compilation error';
      res.status(500).send(`<!doctype html><html><body style="background:#040605;color:#fca5a5;font-family:monospace;padding:24px;">Preview error: ${msg.replace(/[<>&]/g, '')}</body></html>`);
    }
  });

  // --- Publishing Center & Live Deployment Serving ---
  app.get('/api/projects/:id/publish/preflight', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const report = await getPrePublishChecks(id);
      res.json({ preflight: report });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Preflight check failed.' });
    }
  });

  app.get('/api/projects/:id/deployments', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const [project] = await db.select().from(projects).where(eq(projects.id, id));
      if (!project || project.ownerId !== req.owner!.id) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const deployments = await db
        .select()
        .from(projectDeployments)
        .where(eq(projectDeployments.projectId, id))
        .orderBy(desc(projectDeployments.version));
      res.json({ deployments });
    } catch {
      res.status(500).json({ error: 'Failed to load deployments.' });
    }
  });

  app.post('/api/projects/:id/publish', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const origin = `${req.protocol}://${req.get('host')}`;
      const deployment = await publishProject({
        projectId: id,
        ownerId: req.owner!.id,
        notes: req.body?.notes ? String(req.body.notes) : undefined,
        baseUrlOrigin: origin,
      });
      res.status(deployment.status === 'live' ? 201 : 422).json({ deployment });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Publish failed.' });
    }
  });

  app.post('/api/projects/:id/deployments/:depId/rollback', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const origin = `${req.protocol}://${req.get('host')}`;
      const restored = await rollbackToDeployment({
        projectId: Number(req.params.id),
        ownerId: req.owner!.id,
        targetDeploymentId: Number(req.params.depId),
        baseUrlOrigin: origin,
      });
      res.json({ deployment: restored });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rollback failed.' });
    }
  });

  app.post('/api/projects/:id/deployments/:depId/retry', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const origin = `${req.protocol}://${req.get('host')}`;
      const deployment = await publishProject({
        projectId: Number(req.params.id),
        ownerId: req.owner!.id,
        notes: `Retry of deployment #${req.params.depId}`,
        baseUrlOrigin: origin,
      });
      res.status(deployment.status === 'live' ? 201 : 422).json({ deployment });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Retry publish failed.' });
    }
  });

  app.post('/api/projects/:id/deployments/:depId/health', requireOwnerAuth, async (req: AuthedRequest, res) => {
    try {
      const result = await runDeploymentHealthCheck({
        projectId: Number(req.params.id),
        ownerId: req.owner!.id,
        deploymentId: Number(req.params.depId),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Health check failed.' });
    }
  });

  // Live Published Runtime Endpoints (must precede Vite/SPA catch-all)
  app.get('/published/:deploySlug/api/health', async (req, res) => {
    const meta = await readActivePublishedMeta(req.params.deploySlug);
    if (!meta) {
      return res.status(404).json({ ok: false, error: 'Published deployment not active.' });
    }
    res.json({
      ok: true,
      deploySlug: req.params.deploySlug,
      deploymentId: meta.deploymentId,
      version: meta.version,
    });
  });

  app.get(['/published/:deploySlug', '/published/:deploySlug/', '/published/:deploySlug/*'], async (req, res) => {
    const deploySlug = req.params.deploySlug;
    const prefix = `/published/${deploySlug}`;
    const rest = req.path.startsWith(prefix) ? req.path.slice(prefix.length) : '';
    const relPath = rest.replace(/^\/+/, '') || 'index.html';
    const asset = await readPublishedAssetFile(deploySlug, relPath);
    if (!asset) {
      const fallback = await readPublishedAssetFile(deploySlug, 'index.html');
      if (!fallback) {
        return res.status(404).send('Published deployment not found.');
      }
      res.setHeader('Content-Type', fallback.contentType);
      return res.send(fallback.content);
    }
    res.setHeader('Content-Type', asset.contentType);
    res.send(asset.content);
  });

  // Healthcheck (DB-free liveness)
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'HIMILO AI DEVELOPMENT CENTER' });
  });

  // Clear SQL aggregate check endpoint if needed internally
  app.get('/api/logs', requireOwnerAuth, async (_req, res) => {
    try {
      const logs = await db
        .select()
        .from(developmentLogs)
        .orderBy(desc(developmentLogs.createdAt))
        .limit(100);
      res.json({ logs });
    } catch {
      res.status(500).json({ error: 'Failed to fetch logs.' });
    }
  });

  // Unused sql import guard (keep clean)
  void sql;

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HIMILO AI DEVELOPMENT CENTER running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
