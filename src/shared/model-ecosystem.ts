export type ModelCategoryCode =
  | 'advanced_coding'
  | 'fullstack_dev'
  | 'reasoning_architecture'
  | 'debugging_testing'
  | 'ui_ux_design'
  | 'database_backend'
  | 'general_intelligence'
  | 'specialized';

export type ModelLifecycleStatus =
  | 'discovered'
  | 'available'
  | 'downloaded'
  | 'installed'
  | 'connected'
  | 'active'
  | 'unsupported';

export type ModelRegistrySource =
  | 'huggingface'
  | 'ollama'
  | 'openrouter'
  | 'github'
  | 'google_gemini'
  | 'openai'
  | 'anthropic'
  | 'deepseek'
  | 'mistral'
  | 'custom';

export interface ModelCategoryMeta {
  code: ModelCategoryCode;
  label: string;
  targetMin: number;
  description: string;
}

export const MODEL_CATEGORIES: ModelCategoryMeta[] = [
  {
    code: 'advanced_coding',
    label: 'Advanced Coding Models',
    targetMin: 150,
    description: 'Core code synthesis, polyglot compilation, TypeScript/Rust/Go/Kotlin generation.',
  },
  {
    code: 'fullstack_dev',
    label: 'Full-Stack Development Models',
    targetMin: 100,
    description: 'End-to-end web app scaffolding, React/Node/API integration, and project builders.',
  },
  {
    code: 'reasoning_architecture',
    label: 'Reasoning & Architecture Models',
    targetMin: 70,
    description: 'System decomposition, multi-step planning, tradeoff analysis, and formal reasoning.',
  },
  {
    code: 'debugging_testing',
    label: 'Debugging & Testing Models',
    targetMin: 60,
    description: 'Root-cause stack trace repair, regression tests, and SWE-bench patch synthesis.',
  },
  {
    code: 'ui_ux_design',
    label: 'UI/UX & Design Models',
    targetMin: 40,
    description: 'Design systems, visual layout synthesis, multimodal UI inspection, and CSS/Tailwind craft.',
  },
  {
    code: 'database_backend',
    label: 'Database & Backend Models',
    targetMin: 30,
    description: 'PostgreSQL schema design, SQL optimization, migrations, and backend service logic.',
  },
  {
    code: 'general_intelligence',
    label: 'General Intelligence Models',
    targetMin: 25,
    description: 'Broad foundational language models for synthesis, documentation, and orchestration.',
  },
  {
    code: 'specialized',
    label: 'Other Specialized Models',
    targetMin: 25,
    description: 'Android/Gradle engineering, security auditing, DevOps automation, and tool use.',
  },
];

export const LIFECYCLE_STATUS_LABELS: Record<ModelLifecycleStatus, string> = {
  discovered: 'Discovered',
  available: 'Available',
  downloaded: 'Downloaded',
  installed: 'Installed',
  connected: 'Connected API',
  active: 'Active',
  unsupported: 'Unsupported',
};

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

export interface CompatibilityCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface ModelCompatibilityReport {
  compatible: boolean;
  canDownloadFiles: boolean;
  canRunLocally: boolean;
  canRouteViaApi: boolean;
  recommendedStatus: ModelLifecycleStatus;
  checks: CompatibilityCheck[];
  summary: string;
}

export function extractParameterBillions(text: string): number | null {
  const match = text.match(/(?:^|[^a-z0-9])(\d+(?:\.\d+)?)\s*b(?:$|[^a-z0-9])/i);
  if (!match) return null;
  const val = parseFloat(match[1]);
  if (!Number.isFinite(val) || val <= 0 || val > 2000) return null;
  return val;
}

export function estimateHardwareRequirements(
  identifier: string,
  deploymentType: 'open_weight' | 'hosted_api',
): {
  parameterSize: string | null;
  estimatedRamGb: number | null;
  estimatedDiskGb: number | null;
  requiresGpu: boolean;
} {
  const paramsB = extractParameterBillions(identifier);
  if (deploymentType === 'hosted_api' && !paramsB) {
    return {
      parameterSize: 'Cloud Hosted',
      estimatedRamGb: 0,
      estimatedDiskGb: 0,
      requiresGpu: false,
    };
  }
  if (!paramsB) {
    return {
      parameterSize: deploymentType === 'open_weight' ? '7B est.' : 'Cloud Hosted',
      estimatedRamGb: deploymentType === 'open_weight' ? 8 : 0,
      estimatedDiskGb: deploymentType === 'open_weight' ? 5 : 0,
      requiresGpu: false,
    };
  }
  const estimatedDiskGb = Math.max(1, Math.round(paramsB * 0.65));
  const estimatedRamGb = Math.max(2, Math.round(paramsB * 0.85 + 2));
  return {
    parameterSize: `${paramsB}B`,
    estimatedRamGb,
    estimatedDiskGb,
    requiresGpu: paramsB >= 14,
  };
}

export function classifyModelMetadata(input: {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  modality?: string;
}): {
  category: ModelCategoryCode;
  subcategory: string;
  capabilities: string[];
} {
  const idNameBlob = `${input.id} ${input.name}`.toLowerCase();
  const fullBlob = [
    input.id,
    input.name,
    input.description ?? '',
    ...(input.tags ?? []),
    input.modality ?? '',
  ]
    .join(' ')
    .toLowerCase();

  const caps = new Set<string>();

  const isExplicitCoder =
    /coder|codellama|starcoder|codestral|opencoder|devstral|deepcoder|yi-coder|dolphincoder|codegeex|santacoder|wizardcoder|magicoder|granite.*code|codegemma|codegen|qwen.*code|deepseek-v|seed-coder|olympiccoder|xcode|code-/.test(
      idNameBlob,
    ) || /\bcoding\b|code generation|code synthesis|programming/.test(fullBlob);

  const isExplicitSqlDb =
    /sqlcoder|text-to-sql|nl2sql|nsql|duckdb-nsql|\bsql\b|postgres|postgresql|sqlite|prisma|database/i.test(
      idNameBlob,
    ) || /\btext-to-sql\b|\bsql queries\b|\bdatabase schema\b/.test(fullBlob);

  const isExplicitDebugTest =
    /debug|swe-?bench|swe-agent|repair|patch|unittest|testgen|bugfix|fix/i.test(
      idNameBlob,
    ) || /\bunit test\b|\bbug fix\b|\broot cause\b|\bdebugging\b|\bsoftware engineering benchmark\b/.test(fullBlob);

  const isExplicitUiUx =
    /pixtral|llava|molmo|qwen.*vl|internvl|ui-|ux-|design|frontend|tailwind|figma|html|css|vision/i.test(
      idNameBlob,
    ) ||
    (input.modality?.includes('image') ?? false) ||
    /\bui\/ux\b|\bfrontend\b|\bmultimodal\b/.test(fullBlob);

  const isExplicitReason =
    /reason|think|thinking|qwq|\br1\b|\bo1\b|\bo3\b|\bo4\b|architect|distill-qwen|distill-llama|logic|pro\b/i.test(
      idNameBlob,
    ) || /\bchain-of-thought\b|\bcomplex reasoning\b|\barchitecture\b/.test(fullBlob);

  const isExplicitSpecialized =
    /android|kotlin|mobile|security|sec-|cyber|audit|devops|docker|kubernetes|tool|function|agentic|embed/i.test(
      idNameBlob,
    ) || /\bandroid\b|\bcybersecurity\b|\bvulnerability\b|\bdevops\b/.test(fullBlob);

  const isFullstack =
    /instruct|chat|sonnet|opus|gpt-|gemini|claude|llama|qwen|mistral|command|hermes|mixtral|dolphin|openchat|nous|gemma|phi-|glm|granite|schematron|nova|web|fullstack|app/i.test(
      idNameBlob,
    ) || /\bfull-stack\b|\bweb application\b|\bsoftware development\b|\bfunction calling\b|\btool use\b|\bstructured\b|\bjson\b/.test(fullBlob);

  if (isExplicitCoder) caps.add('code_generation');
  if (isFullstack) caps.add('fullstack_apps');
  if (isExplicitReason) caps.add('architecture_reasoning');
  if (isExplicitDebugTest) caps.add('debugging_testing');
  if (isExplicitUiUx) caps.add('ui_ux_design');
  if (isExplicitSqlDb) caps.add('database_backend');
  if (isExplicitSpecialized) caps.add('specialized_ops');
  if (fullBlob.includes('android') || fullBlob.includes('kotlin') || fullBlob.includes('mobile')) {
    caps.add('android_dev');
  }
  if (caps.size === 0) caps.add('general_reasoning');

  if (isExplicitSqlDb) {
    return {
      category: 'database_backend',
      subcategory: 'sql_and_backend',
      capabilities: Array.from(caps),
    };
  }
  if (isExplicitDebugTest) {
    return {
      category: 'debugging_testing',
      subcategory: 'automated_qa_repair',
      capabilities: Array.from(caps),
    };
  }
  if (isExplicitSpecialized && !isExplicitCoder) {
    return {
      category: 'specialized',
      subcategory: 'security_mobile_devops',
      capabilities: Array.from(caps),
    };
  }
  if (isExplicitCoder) {
    return {
      category: 'advanced_coding',
      subcategory: 'code_synthesis',
      capabilities: Array.from(caps),
    };
  }
  if (isExplicitUiUx) {
    return {
      category: 'ui_ux_design',
      subcategory: 'interface_multimodal',
      capabilities: Array.from(caps),
    };
  }
  if (isExplicitReason) {
    return {
      category: 'reasoning_architecture',
      subcategory: 'system_reasoning',
      capabilities: Array.from(caps),
    };
  }
  if (isFullstack) {
    return {
      category: 'fullstack_dev',
      subcategory: 'application_engineering',
      capabilities: Array.from(caps),
    };
  }
  return {
    category: 'general_intelligence',
    subcategory: 'foundation_llm',
    capabilities: Array.from(caps),
  };
}

export function evaluateModelCompatibility(
  model: {
    deploymentType: string;
    sourceRegistry: string;
    providerSlug: string | null;
    license: string;
    estimatedRamGb: number | null;
    estimatedDiskGb: number | null;
    requiresGpu: boolean;
  },
  hardware: ServerHardwareProfile,
  enabledProviderSlugs: Set<string>,
): ModelCompatibilityReport {
  const checks: CompatibilityCheck[] = [];
  const isOpenWeight = model.deploymentType === 'open_weight';
  const neededRam = model.estimatedRamGb ?? (isOpenWeight ? 8 : 0);
  const neededDisk = model.estimatedDiskGb ?? (isOpenWeight ? 5 : 0);

  const hasApiProvider = Boolean(
    model.providerSlug && enabledProviderSlugs.has(model.providerSlug),
  );

  // 1. License verification
  const restrictiveLicense =
    /non-commercial|cc-by-nc|proprietary-restricted/i.test(model.license);
  checks.push({
    name: 'License Verification',
    passed: !restrictiveLicense,
    detail: restrictiveLicense
      ? `Restricted license (${model.license}) requires manual review.`
      : `License verified (${model.license || 'registry terms'}).`,
  });

  if (!isOpenWeight) {
    // Hosted API model checks
    checks.push({
      name: 'Hosted Provider Route',
      passed: hasApiProvider,
      detail: hasApiProvider
        ? `Provider "${model.providerSlug}" is configured and enabled.`
        : `Requires connected API credentials for ${model.sourceRegistry}${model.providerSlug ? ` (${model.providerSlug})` : ''}.`,
    });
    checks.push({
      name: 'Local Hardware Overhead',
      passed: true,
      detail: 'Executes remotely over HTTPS; minimal local RAM/disk usage.',
    });

    return {
      compatible: hasApiProvider && !restrictiveLicense,
      canDownloadFiles: false,
      canRunLocally: false,
      canRouteViaApi: hasApiProvider && !restrictiveLicense,
      recommendedStatus: hasApiProvider ? 'connected' : 'discovered',
      checks,
      summary: hasApiProvider
        ? 'Verified ready for remote API execution.'
        : 'Discovered in remote registry — connect matching API provider in API Management to activate.',
    };
  }

  // Open-weight checks
  const diskOk = hardware.diskFreeGb >= Math.max(2, neededDisk + 2);
  checks.push({
    name: 'Storage Capacity',
    passed: diskOk,
    detail: `${hardware.diskFreeGb.toFixed(1)} GB free disk vs ~${neededDisk} GB estimated model footprint.`,
  });

  const ramOk = hardware.freeRamGb >= neededRam;
  checks.push({
    name: 'Memory (RAM)',
    passed: ramOk,
    detail: `${hardware.freeRamGb.toFixed(1)} GB free RAM (${hardware.totalRamGb.toFixed(1)} GB total) vs ~${neededRam} GB required.`,
  });

  const accelOk = !model.requiresGpu || hardware.hasGpu;
  checks.push({
    name: 'Accelerator / GPU',
    passed: accelOk,
    detail: model.requiresGpu
      ? hardware.hasGpu
        ? 'GPU accelerator detected.'
        : `Requires GPU/VRAM (~${neededRam} GB) for viable inference; this server has CPU-only runtime.`
      : 'CPU inference size threshold compatible.',
  });

  const runtimeOk = hardware.ollamaInstalled;
  checks.push({
    name: 'Local Inference Daemon',
    passed: runtimeOk,
    detail: runtimeOk
      ? 'Ollama local daemon detected and responsive.'
      : 'No local Ollama/GGUF daemon running in this container (metadata/config artifacts can still be downloaded; hosted API routing works when connected).',
  });

  const canRunLocally = diskOk && ramOk && accelOk && runtimeOk && !restrictiveLicense;
  const canDownloadFiles = diskOk && ramOk && !restrictiveLicense;

  let recommendedStatus: ModelLifecycleStatus = 'discovered';
  if (!ramOk || !accelOk || !diskOk) {
    recommendedStatus = hasApiProvider ? 'connected' : 'unsupported';
  } else if (canRunLocally) {
    recommendedStatus = 'available';
  } else if (hasApiProvider) {
    recommendedStatus = 'connected';
  } else if (canDownloadFiles) {
    recommendedStatus = 'available';
  }

  return {
    compatible: canRunLocally || hasApiProvider || (diskOk && ramOk && !restrictiveLicense),
    canDownloadFiles,
    canRunLocally,
    canRouteViaApi: hasApiProvider,
    recommendedStatus,
    checks,
    summary: canRunLocally
      ? 'Fully compatible for local download and execution.'
      : hasApiProvider
        ? 'Local GPU/daemon unavailable, but verified ready via hosted API provider.'
        : !ramOk || !accelOk
          ? `Hardware unsupported locally (needs ~${neededRam} GB RAM/GPU). Connect OpenRouter/API route to run remotely.`
          : 'Storage/RAM sufficient for config artifact download; local GGUF daemon not installed.',
  };
}

export interface RoutableModelCandidate {
  id: number;
  modelKey: string;
  name: string;
  category: string;
  lifecycleStatus: string;
  providerSlug: string | null;
  apiModelId: string | null;
  capabilities: string[];
  benchmarkScore: number | null;
  avgLatencyMs: number | null;
  pricingPromptPerM: string | null;
  contextLength: number;
  enabled: boolean;
}

export interface RoutableProviderState {
  slug: string;
  enabled: boolean;
  status: string;
}

const AGENT_CATEGORY_PREFERENCES: Record<string, ModelCategoryCode[]> = {
  architect: ['reasoning_architecture', 'fullstack_dev', 'advanced_coding'],
  uiux: ['ui_ux_design', 'fullstack_dev', 'general_intelligence'],
  frontend: ['fullstack_dev', 'ui_ux_design', 'advanced_coding'],
  backend: ['database_backend', 'advanced_coding', 'fullstack_dev'],
  database: ['database_backend', 'reasoning_architecture', 'advanced_coding'],
  api_integration: ['advanced_coding', 'fullstack_dev', 'specialized'],
  security: ['specialized', 'debugging_testing', 'reasoning_architecture'],
  testing: ['debugging_testing', 'advanced_coding', 'fullstack_dev'],
  debugging: ['debugging_testing', 'reasoning_architecture', 'advanced_coding'],
  android_build: ['specialized', 'advanced_coding', 'fullstack_dev'],
  project_manager: ['reasoning_architecture', 'general_intelligence', 'fullstack_dev'],
};

export function scoreModelForAgent(
  agentCode: string,
  model: RoutableModelCandidate,
  providerMap: Map<string, RoutableProviderState>,
): number {
  if (!model.enabled || !model.providerSlug || !model.apiModelId) return -1;
  if (
    model.lifecycleStatus !== 'active' &&
    model.lifecycleStatus !== 'connected'
  ) {
    return -1;
  }

  const provider = providerMap.get(model.providerSlug);
  if (!provider || !provider.enabled || provider.status === 'disabled') {
    return -1;
  }

  // Never auto-route software development agents to TTS, image, audio, or robotics media models
  if (
    /(-tts|-image|nano-banana|lyria-|-transcribe|-robotics|computer-use|antigravity|deep-research)/i.test(
      model.apiModelId,
    )
  ) {
    return -1;
  }

  let score = 0;

  // Prefer active over merely connected, and healthy connected providers over error
  score += model.lifecycleStatus === 'active' ? 40 : 20;
  score += provider.status === 'connected' ? 35 : provider.status === 'untested' ? 10 : -50;
  if (/^gemma-/i.test(model.apiModelId)) {
    score -= 20;
  }

  // Category affinity
  const prefs = AGENT_CATEGORY_PREFERENCES[agentCode] ?? [
    'fullstack_dev',
    'advanced_coding',
  ];
  const prefIdx = prefs.indexOf(model.category as ModelCategoryCode);
  if (prefIdx === 0) score += 30;
  else if (prefIdx === 1) score += 20;
  else if (prefIdx === 2) score += 10;

  // Real benchmark score bonus
  if (typeof model.benchmarkScore === 'number' && model.benchmarkScore > 0) {
    score += Math.min(30, model.benchmarkScore * 0.3);
  }

  // Latency bonus (lower latency wins)
  if (typeof model.avgLatencyMs === 'number' && model.avgLatencyMs > 0) {
    score += Math.max(0, 15 - model.avgLatencyMs / 400);
  }

  // Context window bonus
  if (model.contextLength >= 100000) score += 8;
  else if (model.contextLength >= 32000) score += 4;

  // Slight cost efficiency tiebreaker
  const promptCost = model.pricingPromptPerM ? parseFloat(model.pricingPromptPerM) : 0;
  if (Number.isFinite(promptCost) && promptCost > 0) {
    score -= Math.min(10, promptCost * 0.4);
  }

  return score;
}

export function selectBestModelForAgentTask(params: {
  agentCode: string;
  models: RoutableModelCandidate[];
  providers: RoutableProviderState[];
}): RoutableModelCandidate | null {
  const providerMap = new Map(params.providers.map((p) => [p.slug, p]));
  let best: RoutableModelCandidate | null = null;
  let bestScore = -1;

  for (const model of params.models) {
    const score = scoreModelForAgent(params.agentCode, model, providerMap);
    if (score > bestScore) {
      bestScore = score;
      best = model;
    }
  }

  return best;
}
