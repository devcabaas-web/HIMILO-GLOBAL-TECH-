export interface OwnerUser {
  id: number;
  email: string;
  displayName: string;
  role: string;
}

export interface AuthStatus {
  initialized: boolean;
  ownerDisplayName: string;
  ownerEmailMasked: string | null;
  registrationLocked: boolean;
}

export interface DashboardStats {
  totalProjects: number;
  activeProjects: number;
  completedProjects: number;
  runningAgents: number;
  connectedProviders: number;
  totalTokensUsed: number;
  totalTasks: number;
  failedTasks: number;
}

export interface StageState {
  status: 'pending' | 'running' | 'completed' | 'failed';
  summary?: string;
  verified: boolean;
  updatedAt?: string;
}

export interface ProjectRecord {
  id: number;
  ownerId: number;
  name: string;
  description: string;
  category: string;
  techStack: string[];
  requirements: string;
  structuredSpec: Record<string, unknown> | null;
  architecturePlan: string | null;
  designSystem: string | null;
  status: string;
  currentStage: number;
  stagesState: Record<string, StageState>;
  androidConfig: {
    packageName?: string;
    minSdk?: number;
    targetSdk?: number;
    githubRepo?: string;
    workflowFile?: string;
  } | null;
  lastVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectFileRecord {
  id: number;
  projectId: number;
  filePath: string;
  language: string;
  content: string;
  generatedByAgent: string;
  version: number;
  updatedAt: string;
}

export interface AgentTaskRecord {
  id: number;
  projectId: number;
  stageNumber: number;
  stageName: string;
  agentCode: string;
  providerSlug: string;
  modelUsed: string;
  title: string;
  outputSummary: string | null;
  status: string;
  dependsOnTaskId?: number | null;
  attemptCount: number;
  tokensUsed: number;
  durationMs: number | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface DevelopmentLogRecord {
  id: number;
  projectId: number | null;
  taskId: number | null;
  agentCode: string | null;
  level: 'info' | 'success' | 'warn' | 'error';
  stage: string;
  message: string;
  details: string | null;
  createdAt: string;
}

export interface ExecutionRunRecord {
  id: number;
  projectId: number;
  runType: string;
  status: 'running' | 'passed' | 'failed';
  command: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  testsPassed: number;
  testsFailed: number;
  durationMs: number | null;
  createdAt: string;
}

export interface BuildArtifactRecord {
  id: number;
  projectId: number;
  artifactType: string;
  label: string;
  status: 'ready' | 'pending_ci' | 'not_configured' | 'failed';
  fileSizeBytes: number | null;
  checksumSha256: string | null;
  externalRunUrl: string | null;
  notes: string | null;
  createdAt: string;
}

export interface AiProviderRecord {
  id: number;
  slug: string;
  name: string;
  providerType: string;
  baseUrl: string | null;
  keyPreview: string | null;
  defaultModel: string;
  availableModels: string[];
  fallbackProviderSlug: string | null;
  enabled: boolean;
  status: string;
  lastError: string | null;
  lastLatencyMs: number | null;
  lastTestedAt: string | null;
  totalRequests: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  estimatedCostUsd: string;
}

export interface AiAgentRecord {
  id: number;
  code: string;
  name: string;
  role: string;
  specialty: string;
  providerSlug: string;
  model: string;
  autoSelectModel?: boolean;
  systemPrompt: string;
  enabled: boolean;
  status: string;
  currentTaskId: number | null;
  tasksCompleted: number;
  tasksFailed: number;
  updatedAt: string;
}

export interface AndroidInfraStatus {
  githubConfigured: boolean;
  repoConfigured: string | null;
  connectedAccount: string | null;
  authSource: 'env_token' | 'oauth' | 'none';
  oauthClientConfigured: boolean;
  missingRequirements: string[];
}

export interface SystemEnvStatus {
  sessionSecretFromEnv: boolean;
  credentialKeyFromEnv: boolean;
  sessionSigningOk: boolean;
  credentialEncryptionOk: boolean;
  geminiKeyConfigured: boolean;
  githubAndroidTokenFromEnv: boolean;
  githubAndroidRepoFromEnv: string | null;
  githubOAuthConfigured: boolean;
  androidInfra: AndroidInfraStatus;
}

export interface ModelCategoryMeta {
  code: string;
  label: string;
  targetMin: number;
  description: string;
}

export interface ServerHardwareProfile {
  cpuCores: number;
  totalRamGb: number;
  freeRamGb: number;
  diskFreeGb: number;
  hasGpu: boolean;
  ollamaInstalled: boolean;
  platform: string;
  arch: string;
}

export interface CompatibilityCheckItem {
  name: string;
  passed: boolean;
  detail: string;
}

export interface ModelCompatibilityReport {
  compatible: boolean;
  canDownloadFiles: boolean;
  canRunLocally: boolean;
  canRouteViaApi: boolean;
  recommendedStatus: string;
  checks: CompatibilityCheckItem[];
  summary: string;
}

export interface AiModelRecord {
  id: number;
  modelKey: string;
  externalId: string;
  name: string;
  creator: string;
  sourceRegistry: string;
  sourceUrl: string;
  category: string;
  subcategory: string;
  description: string;
  deploymentType: 'open_weight' | 'hosted_api';
  lifecycleStatus:
    | 'discovered'
    | 'available'
    | 'downloaded'
    | 'installed'
    | 'connected'
    | 'active'
    | 'unsupported';
  providerSlug: string | null;
  apiModelId: string | null;
  license: string;
  parameterSize: string | null;
  contextLength: number;
  estimatedRamGb: number | null;
  estimatedDiskGb: number | null;
  requiresGpu: boolean;
  pricingPromptPerM: string | null;
  pricingCompletionPerM: string | null;
  downloadsCount: number;
  likesCount: number;
  capabilities: string[];
  versions: string[];
  activeVersion: string;
  compatibilityNotes: string;
  localStoragePath: string | null;
  downloadedBytes: number | null;
  checksumSha256: string | null;
  benchmarkScore: number | null;
  avgLatencyMs: number | null;
  lastBenchmarkedAt: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ModelBenchmarkRecord {
  id: number;
  modelId: number;
  suiteName: string;
  status: string;
  score: number;
  latencyMs: number;
  tokensPerSec: number;
  promptTokens: number;
  completionTokens: number;
  notes: string;
  createdAt: string;
}

export interface ModelSyncRunRecord {
  id: number;
  sourceRegistry: string;
  status: string;
  discoveredCount: number;
  insertedCount: number;
  updatedCount: number;
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface ChatAttachmentMeta {
  name: string;
  size: number;
  mimeType: string;
  content: string;
}

export interface ChatConversationRecord {
  id: number;
  ownerId: number;
  projectId: number | null;
  title: string;
  providerSlug: string;
  model: string;
  agentCode: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageRecord {
  id: number;
  conversationId: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  attachments: ChatAttachmentMeta[];
  providerSlug: string | null;
  modelUsed: string | null;
  agentCode: string | null;
  tokensUsed: number;
  latencyMs: number | null;
  status: 'completed' | 'stopped' | 'error';
  errorMessage: string | null;
  createdAt: string;
}

export interface ProjectFileVersionRecord {
  id: number;
  projectId: number;
  filePath: string;
  language: string;
  content: string;
  generatedByAgent: string;
  version: number;
  commitNote: string | null;
  createdAt: string;
}

export interface ProjectDeploymentRecord {
  id: number;
  projectId: number;
  ownerId: number;
  version: number;
  deploySlug: string;
  status:
    | 'validating'
    | 'building'
    | 'deploying'
    | 'live'
    | 'failed'
    | 'rolled_back';
  frontendBuildStatus: string;
  backendBuildStatus: string;
  migrationStatus: string;
  healthStatus: 'pending' | 'healthy' | 'unhealthy';
  productionUrl: string | null;
  healthCheckUrl: string | null;
  bundleDir: string | null;
  buildLogs: string;
  errorMessage: string | null;
  rolledBackFromId: number | null;
  deployedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AndroidWorkflowArtifact {
  id: number;
  name: string;
  sizeInBytes: number;
  expired: boolean;
  createdAt: string;
}

export interface AndroidWorkflowRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
  runNumber: number;
  artifacts: AndroidWorkflowArtifact[];
}

