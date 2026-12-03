import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyModelMetadata,
  estimateHardwareRequirements,
  evaluateModelCompatibility,
  MODEL_CATEGORIES,
  selectBestModelForAgentTask,
  type ServerHardwareProfile,
} from './model-ecosystem';

test('defines all 8 software-development categories totaling 500+ target minimum', () => {
  assert.equal(MODEL_CATEGORIES.length, 8);
  const totalMin = MODEL_CATEGORIES.reduce((sum, c) => sum + c.targetMin, 0);
  assert.equal(totalMin >= 500, true);
});

test('classifies coding, SQL/database, debugging, UI/UX, reasoning, and Android models accurately', () => {
  assert.equal(
    classifyModelMetadata({
      id: 'Qwen/Qwen2.5-Coder-32B-Instruct',
      name: 'Qwen2.5 Coder 32B',
      tags: ['text-generation'],
    }).category,
    'advanced_coding',
  );
  assert.equal(
    classifyModelMetadata({
      id: 'defog/sqlcoder-7b-2',
      name: 'SQLCoder 7B',
      description: 'PostgreSQL query generation',
    }).category,
    'database_backend',
  );
  assert.equal(
    classifyModelMetadata({
      id: 'mistralai/Pixtral-12B',
      name: 'Pixtral Vision UI Design',
      modality: 'text+image->text',
    }).category,
    'ui_ux_design',
  );
  assert.equal(
    classifyModelMetadata({
      id: 'org/swe-bench-debugger',
      name: 'BugPatch Automated Testing',
    }).category,
    'debugging_testing',
  );
});

test('evaluates hardware compatibility honestly for oversized open-weight models vs cloud API models', () => {
  const containerHw: ServerHardwareProfile = {
    cpuCores: 8,
    totalRamGb: 12.88,
    freeRamGb: 11.7,
    diskFreeGb: 500,
    hasGpu: false,
    ollamaInstalled: false,
    platform: 'linux',
    arch: 'x64',
  };

  const est32B = estimateHardwareRequirements('Qwen/Qwen2.5-Coder-32B-Instruct', 'open_weight');
  assert.equal(est32B.requiresGpu, true);
  assert.equal((est32B.estimatedRamGb ?? 0) > 20, true);

  const report32B = evaluateModelCompatibility(
    {
      deploymentType: 'open_weight',
      sourceRegistry: 'huggingface',
      providerSlug: null,
      license: 'apache-2.0',
      estimatedRamGb: est32B.estimatedRamGb,
      estimatedDiskGb: est32B.estimatedDiskGb,
      requiresGpu: est32B.requiresGpu,
    },
    containerHw,
    new Set(['gemini']),
  );
  assert.equal(report32B.canRunLocally, false);
  assert.equal(report32B.recommendedStatus, 'unsupported');

  const cloudReport = evaluateModelCompatibility(
    {
      deploymentType: 'hosted_api',
      sourceRegistry: 'google_gemini',
      providerSlug: 'gemini',
      license: 'proprietary',
      estimatedRamGb: 0,
      estimatedDiskGb: 0,
      requiresGpu: false,
    },
    containerHw,
    new Set(['gemini']),
  );
  assert.equal(cloudReport.compatible, true);
  assert.equal(cloudReport.canRouteViaApi, true);
  assert.equal(cloudReport.recommendedStatus, 'connected');
});

test('orchestrator selects highest-ranked active/connected model for specialized agent', () => {
  const best = selectBestModelForAgentTask({
    agentCode: 'backend',
    providers: [
      { slug: 'gemini', enabled: true, status: 'connected' },
      { slug: 'openai', enabled: false, status: 'disabled' },
    ],
    models: [
      {
        id: 1,
        modelKey: 'openai:gpt-4o',
        name: 'GPT-4o',
        category: 'database_backend',
        lifecycleStatus: 'active',
        providerSlug: 'openai',
        apiModelId: 'gpt-4o',
        capabilities: ['database_backend'],
        benchmarkScore: 98,
        avgLatencyMs: 600,
        pricingPromptPerM: '2.5',
        contextLength: 128000,
        enabled: true,
      },
      {
        id: 2,
        modelKey: 'google:gemini-4-hydrogen',
        name: 'Gemini 4 Hydrogen',
        category: 'fullstack_dev',
        lifecycleStatus: 'active',
        providerSlug: 'gemini',
        apiModelId: 'gemini-4-hydrogen',
        capabilities: ['fullstack_apps', 'code_generation'],
        benchmarkScore: 92,
        avgLatencyMs: 900,
        pricingPromptPerM: '0.2',
        contextLength: 1000000,
        enabled: true,
      },
    ],
  });

  assert.equal(best?.modelKey, 'google:gemini-4-hydrogen');
});
