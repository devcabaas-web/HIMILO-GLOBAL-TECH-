import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export interface StageStateEntry {
  status: 'pending' | 'running' | 'completed' | 'failed';
  summary?: string;
  verified: boolean;
  updatedAt?: string;
}

export interface AndroidProjectConfig {
  packageName?: string;
  minSdk?: number;
  targetSdk?: number;
  githubRepo?: string;
  workflowFile?: string;
}

export const ownerAccounts = pgTable('owner_accounts', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull().default('DEV CABAAS'),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('owner'),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const aiProviders = pgTable('ai_providers', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  providerType: text('provider_type').notNull(),
  baseUrl: text('base_url'),
  encryptedApiKey: text('encrypted_api_key'),
  keyPreview: text('key_preview'),
  defaultModel: text('default_model').notNull(),
  availableModels: jsonb('available_models').$type<string[]>().notNull(),
  fallbackProviderSlug: text('fallback_provider_slug'),
  enabled: boolean('enabled').notNull().default(true),
  status: text('status').notNull().default('untested'),
  lastError: text('last_error'),
  lastLatencyMs: integer('last_latency_ms'),
  lastTestedAt: timestamp('last_tested_at'),
  totalRequests: integer('total_requests').notNull().default(0),
  totalPromptTokens: integer('total_prompt_tokens').notNull().default(0),
  totalCompletionTokens: integer('total_completion_tokens').notNull().default(0),
  estimatedCostUsd: text('estimated_cost_usd').notNull().default('0.0000'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const aiAgents = pgTable('ai_agents', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  specialty: text('specialty').notNull(),
  providerSlug: text('provider_slug').notNull(),
  model: text('model').notNull(),
  autoSelectModel: boolean('auto_select_model').notNull().default(false),
  systemPrompt: text('system_prompt').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  status: text('status').notNull().default('idle'),
  currentTaskId: integer('current_task_id'),
  tasksCompleted: integer('tasks_completed').notNull().default(0),
  tasksFailed: integer('tasks_failed').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const projects = pgTable('projects', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id')
    .references(() => ownerAccounts.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  category: text('category').notNull(),
  techStack: jsonb('tech_stack').$type<string[]>().notNull(),
  requirements: text('requirements').notNull(),
  structuredSpec: jsonb('structured_spec').$type<Record<string, unknown>>(),
  architecturePlan: text('architecture_plan'),
  designSystem: text('design_system'),
  status: text('status').notNull().default('draft'),
  currentStage: integer('current_stage').notNull().default(0),
  stagesState: jsonb('stages_state')
    .$type<Record<string, StageStateEntry>>()
    .notNull(),
  androidConfig: jsonb('android_config').$type<AndroidProjectConfig>(),
  lastVerifiedAt: timestamp('last_verified_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const projectFiles = pgTable('project_files', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  filePath: text('file_path').notNull(),
  language: text('language').notNull(),
  content: text('content').notNull(),
  generatedByAgent: text('generated_by_agent').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const agentTasks = pgTable('agent_tasks', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  stageNumber: integer('stage_number').notNull(),
  stageName: text('stage_name').notNull(),
  agentCode: text('agent_code').notNull(),
  providerSlug: text('provider_slug').notNull(),
  modelUsed: text('model_used').notNull(),
  title: text('title').notNull(),
  inputContext: text('input_context').notNull(),
  outputSummary: text('output_summary'),
  status: text('status').notNull().default('queued'),
  dependsOnTaskId: integer('depends_on_task_id'),
  attemptCount: integer('attempt_count').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(2),
  tokensUsed: integer('tokens_used').notNull().default(0),
  durationMs: integer('duration_ms'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at'),
});

export const developmentLogs = pgTable('development_logs', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').references(() => projects.id, {
    onDelete: 'cascade',
  }),
  taskId: integer('task_id').references(() => agentTasks.id, {
    onDelete: 'set null',
  }),
  agentCode: text('agent_code'),
  level: text('level').notNull(),
  stage: text('stage').notNull(),
  message: text('message').notNull(),
  details: text('details'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const executionRuns = pgTable('execution_runs', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  runType: text('run_type').notNull(),
  status: text('status').notNull(),
  command: text('command').notNull(),
  exitCode: integer('exit_code'),
  stdout: text('stdout').notNull().default(''),
  stderr: text('stderr').notNull().default(''),
  testsPassed: integer('tests_passed').notNull().default(0),
  testsFailed: integer('tests_failed').notNull().default(0),
  durationMs: integer('duration_ms'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const buildArtifacts = pgTable('build_artifacts', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  artifactType: text('artifact_type').notNull(),
  label: text('label').notNull(),
  status: text('status').notNull(),
  fileSizeBytes: integer('file_size_bytes'),
  checksumSha256: text('checksum_sha256'),
  externalRunUrl: text('external_run_url'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const systemIntegrations = pgTable('system_integrations', {
  id: serial('id').primaryKey(),
  provider: text('provider').notNull().unique(),
  accountLogin: text('account_login'),
  encryptedAccessToken: text('encrypted_access_token'),
  tokenPreview: text('token_preview'),
  configuredRepo: text('configured_repo'),
  scopes: text('scopes'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export interface ChatAttachmentMeta {
  name: string;
  size: number;
  mimeType: string;
  content: string;
}

export const chatConversations = pgTable('chat_conversations', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id')
    .references(() => ownerAccounts.id, { onDelete: 'cascade' })
    .notNull(),
  projectId: integer('project_id').references(() => projects.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  providerSlug: text('provider_slug').notNull().default('gemini'),
  model: text('model').notNull().default('gemini-4-hydrogen'),
  agentCode: text('agent_code').notNull().default('architect'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const chatMessages = pgTable('chat_messages', {
  id: serial('id').primaryKey(),
  conversationId: integer('conversation_id')
    .references(() => chatConversations.id, { onDelete: 'cascade' })
    .notNull(),
  role: text('role').notNull(), // 'user' | 'assistant' | 'system'
  content: text('content').notNull(),
  attachments: jsonb('attachments').$type<ChatAttachmentMeta[]>().notNull().default([]),
  providerSlug: text('provider_slug'),
  modelUsed: text('model_used'),
  agentCode: text('agent_code'),
  tokensUsed: integer('tokens_used').notNull().default(0),
  latencyMs: integer('latency_ms'),
  status: text('status').notNull().default('completed'), // 'completed' | 'stopped' | 'error'
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const projectFileVersions = pgTable('project_file_versions', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  filePath: text('file_path').notNull(),
  language: text('language').notNull(),
  content: text('content').notNull(),
  generatedByAgent: text('generated_by_agent').notNull(),
  version: integer('version').notNull(),
  commitNote: text('commit_note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const projectDeployments = pgTable('project_deployments', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  ownerId: integer('owner_id')
    .references(() => ownerAccounts.id, { onDelete: 'cascade' })
    .notNull(),
  version: integer('version').notNull(),
  deploySlug: text('deploy_slug').notNull(),
  status: text('status').notNull().default('validating'), // 'validating' | 'building' | 'deploying' | 'live' | 'failed' | 'rolled_back'
  frontendBuildStatus: text('frontend_build_status').notNull().default('pending'),
  backendBuildStatus: text('backend_build_status').notNull().default('pending'),
  migrationStatus: text('migration_status').notNull().default('pending'),
  healthStatus: text('health_status').notNull().default('pending'), // 'pending' | 'healthy' | 'unhealthy'
  productionUrl: text('production_url'),
  healthCheckUrl: text('health_check_url'),
  bundleDir: text('bundle_dir'),
  buildLogs: text('build_logs').notNull().default(''),
  errorMessage: text('error_message'),
  rolledBackFromId: integer('rolled_back_from_id'),
  deployedAt: timestamp('deployed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const ownerAccountsRelations = relations(ownerAccounts, ({ many }) => ({
  projects: many(projects),
  conversations: many(chatConversations),
  deployments: many(projectDeployments),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  owner: one(ownerAccounts, {
    fields: [projects.ownerId],
    references: [ownerAccounts.id],
  }),
  files: many(projectFiles),
  fileVersions: many(projectFileVersions),
  tasks: many(agentTasks),
  logs: many(developmentLogs),
  executions: many(executionRuns),
  artifacts: many(buildArtifacts),
  deployments: many(projectDeployments),
}));

export const projectFilesRelations = relations(projectFiles, ({ one }) => ({
  project: one(projects, {
    fields: [projectFiles.projectId],
    references: [projects.id],
  }),
}));

export const projectFileVersionsRelations = relations(
  projectFileVersions,
  ({ one }) => ({
    project: one(projects, {
      fields: [projectFileVersions.projectId],
      references: [projects.id],
    }),
  }),
);

export const projectDeploymentsRelations = relations(
  projectDeployments,
  ({ one }) => ({
    project: one(projects, {
      fields: [projectDeployments.projectId],
      references: [projects.id],
    }),
    owner: one(ownerAccounts, {
      fields: [projectDeployments.ownerId],
      references: [ownerAccounts.id],
    }),
  }),
);

export const chatConversationsRelations = relations(
  chatConversations,
  ({ one, many }) => ({
    owner: one(ownerAccounts, {
      fields: [chatConversations.ownerId],
      references: [ownerAccounts.id],
    }),
    project: one(projects, {
      fields: [chatConversations.projectId],
      references: [projects.id],
    }),
    messages: many(chatMessages),
  }),
);

export const chatMessagesRelations = relations(chatMessages, ({ one }) => ({
  conversation: one(chatConversations, {
    fields: [chatMessages.conversationId],
    references: [chatConversations.id],
  }),
}));

export const agentTasksRelations = relations(agentTasks, ({ one }) => ({
  project: one(projects, {
    fields: [agentTasks.projectId],
    references: [projects.id],
  }),
}));

export const developmentLogsRelations = relations(
  developmentLogs,
  ({ one }) => ({
    project: one(projects, {
      fields: [developmentLogs.projectId],
      references: [projects.id],
    }),
    task: one(agentTasks, {
      fields: [developmentLogs.taskId],
      references: [agentTasks.id],
    }),
  }),
);

export const executionRunsRelations = relations(executionRuns, ({ one }) => ({
  project: one(projects, {
    fields: [executionRuns.projectId],
    references: [projects.id],
  }),
}));

export const aiModels = pgTable('ai_models', {
  id: serial('id').primaryKey(),
  modelKey: text('model_key').notNull().unique(),
  externalId: text('external_id').notNull(),
  name: text('name').notNull(),
  creator: text('creator').notNull(),
  sourceRegistry: text('source_registry').notNull(),
  sourceUrl: text('source_url').notNull(),
  category: text('category').notNull(),
  subcategory: text('subcategory').notNull().default('general'),
  description: text('description').notNull().default(''),
  deploymentType: text('deployment_type').notNull().default('open_weight'),
  lifecycleStatus: text('lifecycle_status').notNull().default('discovered'),
  providerSlug: text('provider_slug'),
  apiModelId: text('api_model_id'),
  license: text('license').notNull().default('unknown'),
  parameterSize: text('parameter_size'),
  contextLength: integer('context_length').notNull().default(32768),
  estimatedRamGb: integer('estimated_ram_gb'),
  estimatedDiskGb: integer('estimated_disk_gb'),
  requiresGpu: boolean('requires_gpu').notNull().default(false),
  pricingPromptPerM: text('pricing_prompt_per_m'),
  pricingCompletionPerM: text('pricing_completion_per_m'),
  downloadsCount: integer('downloads_count').notNull().default(0),
  likesCount: integer('likes_count').notNull().default(0),
  capabilities: jsonb('capabilities').$type<string[]>().notNull(),
  versions: jsonb('versions').$type<string[]>().notNull(),
  activeVersion: text('active_version').notNull().default('latest'),
  compatibilityNotes: text('compatibility_notes').notNull().default(''),
  localStoragePath: text('local_storage_path'),
  downloadedBytes: integer('downloaded_bytes'),
  checksumSha256: text('checksum_sha256'),
  benchmarkScore: integer('benchmark_score'),
  avgLatencyMs: integer('avg_latency_ms'),
  lastBenchmarkedAt: timestamp('last_benchmarked_at'),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const modelBenchmarks = pgTable('model_benchmarks', {
  id: serial('id').primaryKey(),
  modelId: integer('model_id')
    .references(() => aiModels.id, { onDelete: 'cascade' })
    .notNull(),
  suiteName: text('suite_name').notNull(),
  status: text('status').notNull(),
  score: integer('score').notNull(),
  latencyMs: integer('latency_ms').notNull(),
  tokensPerSec: integer('tokens_per_sec').notNull().default(0),
  promptTokens: integer('prompt_tokens').notNull().default(0),
  completionTokens: integer('completion_tokens').notNull().default(0),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const modelSyncRuns = pgTable('model_sync_runs', {
  id: serial('id').primaryKey(),
  sourceRegistry: text('source_registry').notNull(),
  status: text('status').notNull(),
  discoveredCount: integer('discovered_count').notNull().default(0),
  insertedCount: integer('inserted_count').notNull().default(0),
  updatedCount: integer('updated_count').notNull().default(0),
  errorMessage: text('error_message'),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at'),
});

export const buildArtifactsRelations = relations(buildArtifacts, ({ one }) => ({
  project: one(projects, {
    fields: [buildArtifacts.projectId],
    references: [projects.id],
  }),
}));

export const aiModelsRelations = relations(aiModels, ({ many }) => ({
  benchmarks: many(modelBenchmarks),
}));

export const modelBenchmarksRelations = relations(modelBenchmarks, ({ one }) => ({
  model: one(aiModels, {
    fields: [modelBenchmarks.modelId],
    references: [aiModels.id],
  }),
}));
