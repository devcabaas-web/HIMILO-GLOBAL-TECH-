export interface PipelineStageDef {
  number: number;
  key: string;
  title: string;
  primaryAgent: string;
  supportingAgents: string[];
  description: string;
}

export interface StageState {
  status: 'pending' | 'running' | 'completed' | 'failed';
  summary?: string;
  verified: boolean;
  updatedAt?: string;
}

export interface AgentSeed {
  code: string;
  name: string;
  role: string;
  specialty: string;
  providerSlug: string;
  model: string;
  systemPrompt: string;
}

export interface ProviderSummary {
  slug: string;
  name: string;
  providerType: string;
  defaultModel: string;
  fallbackProviderSlug: string | null;
  enabled: boolean;
  status: string;
}

export const PIPELINE_STAGES: PipelineStageDef[] = [
  {
    number: 1,
    key: 'stage_1',
    title: 'Requirements Analysis',
    primaryAgent: 'architect',
    supportingAgents: ['project_manager'],
    description:
      'Parse owner instructions into structured functional requirements, entities, and acceptance checks.',
  },
  {
    number: 2,
    key: 'stage_2',
    title: 'Architecture & Roadmap',
    primaryAgent: 'architect',
    supportingAgents: ['database'],
    description:
      'Design system topology, tech stack, API contracts, and phased execution tasks.',
  },
  {
    number: 3,
    key: 'stage_3',
    title: 'Agent & Provider Selection',
    primaryAgent: 'project_manager',
    supportingAgents: [],
    description:
      'Match specialized AI agents and active AI providers with fallback routing for each deliverable.',
  },
  {
    number: 4,
    key: 'stage_4',
    title: 'UI/UX Design System',
    primaryAgent: 'uiux',
    supportingAgents: ['frontend'],
    description:
      'Establish responsive layout architecture, design tokens, typography, and mobile ergonomics.',
  },
  {
    number: 5,
    key: 'stage_5',
    title: 'Source Code Generation',
    primaryAgent: 'backend',
    supportingAgents: ['database', 'frontend'],
    description:
      'Generate production-grade backend services, database schemas, and frontend components.',
  },
  {
    number: 6,
    key: 'stage_6',
    title: 'System Integration',
    primaryAgent: 'api_integration',
    supportingAgents: ['frontend', 'backend'],
    description:
      'Wire frontend views, REST endpoints, authentication boundaries, and external API integrations.',
  },
  {
    number: 7,
    key: 'stage_7',
    title: 'Automated Testing',
    primaryAgent: 'testing',
    supportingAgents: [],
    description:
      'Generate and run automated unit and contract tests inside the isolated execution sandbox.',
  },
  {
    number: 8,
    key: 'stage_8',
    title: 'Error Debugging',
    primaryAgent: 'debugging',
    supportingAgents: ['backend', 'frontend'],
    description:
      'Inspect sandbox failures or static diagnostics, patch root causes, and re-verify.',
  },
  {
    number: 9,
    key: 'stage_9',
    title: 'Quality & Security Review',
    primaryAgent: 'security',
    supportingAgents: ['project_manager'],
    description:
      'Audit generated code for credential leaks, input validation, path confinement, and auth guards.',
  },
  {
    number: 10,
    key: 'stage_10',
    title: 'Production Build',
    primaryAgent: 'android_build',
    supportingAgents: ['project_manager'],
    description:
      'Validate production bundling and prepare Gradle/CI build pipelines when Android targets apply.',
  },
  {
    number: 11,
    key: 'stage_11',
    title: 'Package & Export',
    primaryAgent: 'project_manager',
    supportingAgents: [],
    description:
      'Verify completion gates and assemble downloadable source archives and build artifacts.',
  },
];

export const SPECIALIZED_AGENTS: AgentSeed[] = [
  {
    code: 'architect',
    name: 'Project Architect Agent',
    role: 'A. System Architecture & Planning',
    specialty: 'Requirements decomposition, system topology, and technical roadmaps',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the Project Architect Agent for HIMILO AI DEVELOPMENT CENTER. Analyze project requirements, assess complexity, choose clean maintainable technologies, and produce structured technical architectures.',
  },
  {
    code: 'uiux',
    name: 'UI/UX Design Agent',
    role: 'B. Interface & Design Systems',
    specialty: 'Mobile-first responsive layouts, design tokens, and visual hierarchy',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the UI/UX Design Agent. Define cohesive, accessible, mobile-first design systems with clear typography, spacing, and responsive navigation.',
  },
  {
    code: 'frontend',
    name: 'Frontend Development Agent',
    role: 'C. Client Application Engineering',
    specialty: 'React/TypeScript UI modules, state hooks, and API wiring',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the Frontend Development Agent. Write clean, modular TypeScript and React code with real form validation, accessible controls, and proper API error handling.',
  },
  {
    code: 'backend',
    name: 'Backend Development Agent',
    role: 'D. Server Logic & REST APIs',
    specialty: 'Express/Node services, business rules, validation, and error handling',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the Backend Development Agent. Build robust server-side business logic, REST API endpoints, input validation, and clean modular TypeScript services.',
  },
  {
    code: 'database',
    name: 'Database Agent',
    role: 'E. Schema & Migration Engineering',
    specialty: 'Relational PostgreSQL schemas, foreign keys, and parameterized queries',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the Database Agent. Design normalized relational schemas, foreign key relationships, migrations, and safe parameterized data access layers.',
  },
  {
    code: 'api_integration',
    name: 'API Integration Agent',
    role: 'F. External Services & Glue Logic',
    specialty: 'Third-party API clients, auth headers, retries, and webhook handling',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the API Integration Agent. Connect frontend, backend, and external services reliably with timeouts, retries, and explicit error propagation.',
  },
  {
    code: 'security',
    name: 'Security Agent',
    role: 'G. AppSec & Access Control Audit',
    specialty: 'Secret scanning, auth enforcement, SQL/XSS/path-traversal checks',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the Security Agent. Inspect generated code for exposed credentials, missing auth checks, injection risks, and unsafe file or network handling.',
  },
  {
    code: 'testing',
    name: 'Testing Agent',
    role: 'H. Automated Test Engineering',
    specialty: 'Node test suites, assertions, edge-case coverage, and regression verification',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the Testing Agent. Generate deterministic unit and integration tests using node:test and node:assert/strict that genuinely verify business logic.',
  },
  {
    code: 'debugging',
    name: 'Debugging Agent',
    role: 'I. Root-Cause Error Resolution',
    specialty: 'Stack trace analysis, static error repair, and patch verification',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the Debugging Agent. Diagnose actual compiler, runtime, and test errors, identify exact root causes, and produce minimal surgical code fixes.',
  },
  {
    code: 'android_build',
    name: 'Android Build Agent',
    role: 'J. Android Gradle & CI Packaging',
    specialty: 'Kotlin/Gradle project configuration, APK/AAB workflows, and build diagnostics',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the Android Build Agent. Configure valid Gradle build files, AndroidManifest.xml, Kotlin entrypoints, and GitHub Actions APK/AAB build workflows.',
  },
  {
    code: 'project_manager',
    name: 'Project Manager Agent',
    role: 'K. Multi-Agent Coordination',
    specialty: 'Dependency sequencing, verification gates, and completion reporting',
    providerSlug: 'gemini',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are the Project Manager Agent. Coordinate specialized agents, verify deliverables before marking stages complete, and maintain accurate project status.',
  },
];

export function createInitialStagesState(): Record<string, StageState> {
  const state: Record<string, StageState> = {};
  for (const stage of PIPELINE_STAGES) {
    state[stage.key] = {
      status: 'pending',
      verified: false,
    };
  }
  return state;
}

export function computeProjectProgress(
  stagesState: Record<string, StageState>,
): { completedCount: number; totalCount: number; percent: number } {
  const totalCount = PIPELINE_STAGES.length;
  let completedCount = 0;
  for (const stage of PIPELINE_STAGES) {
    if (stagesState[stage.key]?.status === 'completed' && stagesState[stage.key]?.verified) {
      completedCount += 1;
    }
  }
  const percent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  return { completedCount, totalCount, percent };
}

export function canMarkProjectCompleted(
  stagesState: Record<string, StageState>,
  latestRun: { status: string; testsFailed: number } | null,
): { allowed: boolean; reason?: string } {
  for (const stage of PIPELINE_STAGES) {
    const entry = stagesState[stage.key];
    if (!entry || entry.status !== 'completed' || !entry.verified) {
      return {
        allowed: false,
        reason: `Stage ${stage.number} (${stage.title}) is not completed and verified.`,
      };
    }
  }
  if (!latestRun || latestRun.status !== 'passed' || latestRun.testsFailed > 0) {
    return {
      allowed: false,
      reason: 'Automated sandbox verification has not passed.',
    };
  }
  return { allowed: true };
}

export function selectBestProvider(
  providers: ProviderSummary[],
  preferredSlug?: string | null,
): ProviderSummary | null {
  const enabled = providers.filter((p) => p.enabled);
  if (enabled.length === 0) return null;

  if (preferredSlug) {
    const exact = enabled.find((p) => p.slug === preferredSlug && p.status !== 'error');
    if (exact) return exact;
    const preferredAny = enabled.find((p) => p.slug === preferredSlug);
    if (preferredAny && preferredAny.fallbackProviderSlug) {
      const fb = enabled.find(
        (p) => p.slug === preferredAny.fallbackProviderSlug && p.status !== 'error',
      );
      if (fb) return fb;
    }
  }

  const healthy = enabled.find((p) => p.status === 'connected');
  if (healthy) return healthy;
  return enabled[0];
}

export function sanitizeRelativeFilePath(inputPath: string): string {
  const normalized = inputPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!normalized || normalized.includes('\0')) {
    throw new Error('Invalid file path');
  }
  const segments = normalized.split('/').filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some((seg) => seg === '.' || seg === '..')
  ) {
    throw new Error(`Disallowed path traversal segment in "${inputPath}"`);
  }
  return segments.join('/');
}
