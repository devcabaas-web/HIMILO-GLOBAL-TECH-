import crypto from 'node:crypto';
import JSZip from 'jszip';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  agentTasks,
  aiAgents,
  aiModels,
  aiProviders,
  buildArtifacts,
  developmentLogs,
  projectFiles,
  projectFileVersions,
  projects,
} from '../db/schema.ts';
import { selectBestModelForAgentTask } from '../shared/model-ecosystem.ts';
import {
  PIPELINE_STAGES,
  StageState,
  createInitialStagesState,
  sanitizeRelativeFilePath,
} from '../shared/pipeline.ts';
import { generateWithProviderFallback } from './ai-providers.ts';
import { generateAndroidScaffoldFiles } from './android-builder.ts';
import { runProjectSandbox } from './sandbox.ts';

interface GeneratedFileSpec {
  filePath: string;
  language: string;
  content: string;
}

function safeParseJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      try {
        return JSON.parse(fenced[1]) as T;
      } catch {
        return null;
      }
    }
    const braceStart = raw.indexOf('{');
    const braceEnd = raw.lastIndexOf('}');
    if (braceStart !== -1 && braceEnd > braceStart) {
      try {
        return JSON.parse(raw.slice(braceStart, braceEnd + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function upsertProjectFiles(
  projectId: number,
  files: GeneratedFileSpec[],
  agentCode: string,
  commitNote?: string,
) {
  const existing = await db
    .select()
    .from(projectFiles)
    .where(eq(projectFiles.projectId, projectId));

  for (const f of files) {
    if (!f.filePath || typeof f.content !== 'string') continue;
    let cleanPath: string;
    try {
      cleanPath = sanitizeRelativeFilePath(f.filePath);
    } catch {
      continue;
    }

    const match = existing.find((e) => e.filePath === cleanPath);
    const lang = f.language || inferLanguageFromPath(cleanPath);
    if (match) {
      const nextVersion = match.version + 1;
      await db
        .update(projectFiles)
        .set({
          content: f.content,
          language: lang,
          generatedByAgent: agentCode,
          version: nextVersion,
          updatedAt: new Date(),
        })
        .where(eq(projectFiles.id, match.id));

      await db.insert(projectFileVersions).values({
        projectId,
        filePath: cleanPath,
        language: lang,
        content: f.content,
        generatedByAgent: agentCode,
        version: nextVersion,
        commitNote: commitNote || `Updated by ${agentCode}`,
      });
    } else {
      await db
        .insert(projectFiles)
        .values({
          projectId,
          filePath: cleanPath,
          language: lang,
          content: f.content,
          generatedByAgent: agentCode,
          version: 1,
        });

      await db.insert(projectFileVersions).values({
        projectId,
        filePath: cleanPath,
        language: lang,
        content: f.content,
        generatedByAgent: agentCode,
        version: 1,
        commitNote: commitNote || `Initial generation by ${agentCode}`,
      });
    }
  }
}

function inferLanguageFromPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js')) return 'javascript';
  if (lower.endsWith('.html')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.kt')) return 'kotlin';
  if (lower.endsWith('.xml')) return 'xml';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  return 'plaintext';
}

async function logAgentHandoff(params: {
  projectId: number;
  fromAgent: string;
  toAgent: string;
  stage: string;
  summary: string;
}) {
  await db.insert(developmentLogs).values({
    projectId: params.projectId,
    agentCode: params.fromAgent,
    level: 'info',
    stage: `${params.stage} · Handoff`,
    message: `[${params.fromAgent} -> ${params.toAgent}] ${params.summary}`,
  });
}

async function executeAgentTask(params: {
  projectId: number;
  stageNumber: number;
  stageName: string;
  agentCode: string;
  title: string;
  prompt: string;
  dependsOnTaskId?: number | null;
  jsonMode?: boolean;
}): Promise<{ taskId: number; text: string }> {
  const [agent] = await db
    .select()
    .from(aiAgents)
    .where(eq(aiAgents.code, params.agentCode));

  if (!agent || !agent.enabled) {
    throw new Error(`Agent "${params.agentCode}" is disabled or missing.`);
  }

  let chosenProviderSlug = agent.providerSlug;
  let chosenModel = agent.model;

  if (agent.autoSelectModel) {
    const [libraryModels, providerRows] = await Promise.all([
      db.select().from(aiModels),
      db.select().from(aiProviders),
    ]);
    const best = selectBestModelForAgentTask({
      agentCode: agent.code,
      models: libraryModels,
      providers: providerRows,
    });
    if (best && best.providerSlug && best.apiModelId) {
      chosenProviderSlug = best.providerSlug;
      chosenModel = best.apiModelId;
    }
  }

  const [task] = await db
    .insert(agentTasks)
    .values({
      projectId: params.projectId,
      stageNumber: params.stageNumber,
      stageName: params.stageName,
      agentCode: agent.code,
      providerSlug: chosenProviderSlug,
      modelUsed: chosenModel,
      title: params.title,
      inputContext: params.prompt.slice(0, 6000),
      dependsOnTaskId: params.dependsOnTaskId ?? null,
      status: 'running',
      attemptCount: 1,
    })
    .returning();

  await db
    .update(aiAgents)
    .set({ status: 'running', currentTaskId: task.id, updatedAt: new Date() })
    .where(eq(aiAgents.id, agent.id));

  const startedAt = Date.now();
  try {
    const completion = await generateWithProviderFallback({
      providerSlug: chosenProviderSlug,
      model: chosenModel,
      systemInstruction: agent.systemPrompt,
      prompt: params.prompt,
      jsonMode: params.jsonMode,
      projectId: params.projectId,
      agentCode: agent.code,
    });

    const durationMs = Date.now() - startedAt;
    const totalTokens = completion.promptTokens + completion.completionTokens;

    await db
      .update(agentTasks)
      .set({
        status: 'completed',
        providerSlug: completion.providerSlug,
        modelUsed: completion.modelUsed,
        outputSummary: completion.text.slice(0, 2000),
        tokensUsed: totalTokens,
        durationMs,
        completedAt: new Date(),
      })
      .where(eq(agentTasks.id, task.id));

    await db
      .update(aiAgents)
      .set({
        status: 'idle',
        currentTaskId: null,
        tasksCompleted: agent.tasksCompleted + 1,
        updatedAt: new Date(),
      })
      .where(eq(aiAgents.id, agent.id));

    await db.insert(developmentLogs).values({
      projectId: params.projectId,
      taskId: task.id,
      agentCode: agent.code,
      level: 'success',
      stage: params.stageName,
      message: `${agent.name} completed "${params.title}" via ${completion.providerSlug}/${completion.modelUsed} (${totalTokens} tokens, ${durationMs}ms).`,
    });

    return { taskId: task.id, text: completion.text };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(agentTasks)
      .set({
        status: 'failed',
        errorMessage: message.slice(0, 1000),
        durationMs: Date.now() - startedAt,
      })
      .where(eq(agentTasks.id, task.id));

    await db
      .update(aiAgents)
      .set({
        status: 'error',
        currentTaskId: null,
        tasksFailed: agent.tasksFailed + 1,
        updatedAt: new Date(),
      })
      .where(eq(aiAgents.id, agent.id));

    await db.insert(developmentLogs).values({
      projectId: params.projectId,
      taskId: task.id,
      agentCode: agent.code,
      level: 'error',
      stage: params.stageName,
      message: `${agent.name} failed on "${params.title}": ${message}`,
    });
    throw err;
  }
}

async function updateProjectStage(
  projectId: number,
  stagesState: Record<string, StageState>,
  stageKey: string,
  stageNumber: number,
  patch: Partial<StageState>,
  projectStatus?: string,
) {
  stagesState[stageKey] = {
    ...(stagesState[stageKey] ?? { status: 'pending', verified: false }),
    ...patch,
    updatedAt: new Date().toISOString(),
  };

  await db
    .update(projects)
    .set({
      currentStage: stageNumber,
      stagesState,
      ...(projectStatus ? { status: projectStatus } : {}),
      updatedAt: new Date(),
    })
    .where(eq(projects.id, projectId));
}

export async function runDevelopmentPipeline(projectId: number): Promise<void> {
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project) throw new Error('Project not found.');

  const stagesState: Record<string, StageState> =
    project.stagesState && Object.keys(project.stagesState).length > 0
      ? { ...project.stagesState }
      : createInitialStagesState();

  await db.insert(developmentLogs).values({
    projectId,
    agentCode: 'project_manager',
    level: 'info',
    stage: 'Orchestrator',
    message: `Starting 11-stage autonomous AI development pipeline (with parallel multi-agent branches & file versioning) for "${project.name}".`,
  });

  try {
    // STAGE 1: Requirements Analysis
    await updateProjectStage(projectId, stagesState, 'stage_1', 1, { status: 'running', verified: false }, 'planning');
    const reqResult = await executeAgentTask({
      projectId,
      stageNumber: 1,
      stageName: PIPELINE_STAGES[0].title,
      agentCode: 'architect',
      title: 'Analyze & structure software requirements',
      jsonMode: true,
      prompt: `Analyze this project request and return a JSON object with keys: "complexity" ("low"|"medium"|"high"), "coreModules" (string[]), "entities" (string[]), "apiEndpoints" (string[]), "acceptanceCriteria" (string[]), "summary" (string).
Project Name: ${project.name}
Category: ${project.category}
Tech Stack: ${project.techStack.join(', ')}
Description: ${project.description}
Requirements: ${project.requirements}`,
    });
    const structuredSpec = safeParseJson<Record<string, unknown>>(reqResult.text) ?? {
      summary: reqResult.text.slice(0, 500),
    };
    await db
      .update(projects)
      .set({ structuredSpec, updatedAt: new Date() })
      .where(eq(projects.id, projectId));
    await updateProjectStage(projectId, stagesState, 'stage_1', 1, {
      status: 'completed',
      verified: true,
      summary: String(structuredSpec.summary || 'Requirements structured'),
    });

    await logAgentHandoff({
      projectId,
      fromAgent: 'architect',
      toAgent: 'project_manager',
      stage: PIPELINE_STAGES[0].title,
      summary: `Requirements decomposed (${structuredSpec.complexity ?? 'standard'} complexity). Dispatching parallel Architecture & UI/UX planning.`,
    });

    // STAGE 2: Architecture & Roadmap (with parallel Database Schema planning branch)
    await updateProjectStage(projectId, stagesState, 'stage_2', 2, { status: 'running', verified: false });
    const [archResult, dbSchemaPlanResult] = await Promise.all([
      executeAgentTask({
        projectId,
        stageNumber: 2,
        stageName: PIPELINE_STAGES[1].title,
        agentCode: 'architect',
        dependsOnTaskId: reqResult.taskId,
        title: 'Generate technical architecture & system topology',
        prompt: `Create a concise, concrete technical architecture plan (markdown) covering directory structure, data flow, REST endpoints, and security boundaries for:
Project: ${project.name} (${project.category})
Stack: ${project.techStack.join(', ')}
Structured Spec: ${JSON.stringify(structuredSpec)}`,
      }),
      executeAgentTask({
        projectId,
        stageNumber: 2,
        stageName: PIPELINE_STAGES[1].title,
        agentCode: 'database',
        dependsOnTaskId: reqResult.taskId,
        title: 'Design normalized PostgreSQL schema contract',
        prompt: `Design normalized PostgreSQL DDL tables, foreign keys, and indexes for:
Project: ${project.name}
Entities: ${JSON.stringify(structuredSpec.entities ?? [])}
Requirements: ${project.requirements.slice(0, 1200)}
Return concise SQL DDL + brief index notes.`,
      }),
    ]);

    const combinedArchPlan = `${archResult.text}\n\n## Database Schema Blueprint\n${dbSchemaPlanResult.text}`;
    await db
      .update(projects)
      .set({ architecturePlan: combinedArchPlan, updatedAt: new Date() })
      .where(eq(projects.id, projectId));
    await updateProjectStage(projectId, stagesState, 'stage_2', 2, {
      status: 'completed',
      verified: true,
      summary: 'System architecture & PostgreSQL schema blueprint finalized in parallel.',
    });

    // STAGE 3: Agent & Provider Selection + Parallel Stage 4 UI/UX Prep
    await updateProjectStage(projectId, stagesState, 'stage_3', 3, { status: 'running', verified: false });
    const selectionResult = await executeAgentTask({
      projectId,
      stageNumber: 3,
      stageName: PIPELINE_STAGES[2].title,
      agentCode: 'project_manager',
      dependsOnTaskId: archResult.taskId,
      title: 'Assign specialized agents & validate dependency graph',
      prompt: `Review this architecture and confirm the parallel execution plan across UI/UX, Database, Backend, Frontend, API Integration, Testing, Debugging, Security, and Build agents. Return a short 4-bullet assignment brief.\nArchitecture:\n${combinedArchPlan.slice(0, 2000)}`,
    });
    await updateProjectStage(projectId, stagesState, 'stage_3', 3, {
      status: 'completed',
      verified: true,
      summary: selectionResult.text.slice(0, 240),
    });

    await logAgentHandoff({
      projectId,
      fromAgent: 'project_manager',
      toAgent: 'uiux + backend',
      stage: PIPELINE_STAGES[2].title,
      summary: 'Dependency graph verified. Launching UI/UX Design System specification.',
    });

    // STAGE 4: UI/UX Design System
    await updateProjectStage(projectId, stagesState, 'stage_4', 4, { status: 'running', verified: false }, 'developing');
    const designResult = await executeAgentTask({
      projectId,
      stageNumber: 4,
      stageName: PIPELINE_STAGES[3].title,
      agentCode: 'uiux',
      dependsOnTaskId: selectionResult.taskId,
      title: 'Define responsive UI/UX design system & interactive flows',
      prompt: `Define a mobile-first UI/UX design specification (color tokens, typography scale, navigation layout, key interactive screens) for "${project.name}" (${project.category}). Keep it concise and actionable.`,
    });
    await db
      .update(projects)
      .set({ designSystem: designResult.text, updatedAt: new Date() })
      .where(eq(projects.id, projectId));
    await updateProjectStage(projectId, stagesState, 'stage_4', 4, {
      status: 'completed',
      verified: true,
      summary: 'UI/UX layout and component tokens specified.',
    });

    await logAgentHandoff({
      projectId,
      fromAgent: 'uiux',
      toAgent: 'backend + frontend',
      stage: PIPELINE_STAGES[3].title,
      summary: 'Design tokens handed off. Executing Backend Domain/SQL and Frontend Preview App generation in parallel.',
    });

    // STAGE 5: Parallel Source Code Generation (Backend + Database vs Frontend Live Preview App)
    await updateProjectStage(projectId, stagesState, 'stage_5', 5, { status: 'running', verified: false });

    const [backendGenResult, frontendGenResult] = await Promise.all([
      executeAgentTask({
        projectId,
        stageNumber: 5,
        stageName: PIPELINE_STAGES[4].title,
        agentCode: 'backend',
        dependsOnTaskId: dbSchemaPlanResult.taskId,
        title: 'Generate core TypeScript backend, domain & SQL modules',
        jsonMode: true,
        prompt: `Generate a clean, runnable TypeScript backend/domain module set for "${project.name}".
Return strictly valid JSON with shape:
{
  "files": [
    { "filePath": "src/domain.ts", "language": "typescript", "content": "..." },
    { "filePath": "src/service.ts", "language": "typescript", "content": "..." },
    { "filePath": "src/schema.sql", "language": "sql", "content": "..." },
    { "filePath": "README.md", "language": "markdown", "content": "..." }
  ]
}
CRITICAL RULES for generated TypeScript:
- Use pure standard TypeScript and Node built-ins (zero external npm packages in src/domain.ts and src/service.ts so they execute cleanly in an isolated Node sandbox).
- Export pure functions and business logic cleanly with explicit ".ts" relative imports if importing sibling modules (e.g. "./domain.ts").
- Never hardcode any API keys or secrets.
Requirements: ${project.requirements}
Architecture: ${combinedArchPlan.slice(0, 1500)}`,
      }),
      executeAgentTask({
        projectId,
        stageNumber: 5,
        stageName: PIPELINE_STAGES[4].title,
        agentCode: 'frontend',
        dependsOnTaskId: designResult.taskId,
        title: 'Generate runnable web UI preview bundle (HTML + TSX)',
        jsonMode: true,
        prompt: `Generate a self-contained interactive browser web application for "${project.name}".
Return strictly valid JSON with shape:
{
  "files": [
    { "filePath": "public/index.html", "language": "html", "content": "..." },
    { "filePath": "src/app.tsx", "language": "tsx", "content": "..." }
  ]
}
CRITICAL RULES:
- "public/index.html" must include <div id="root"></div> and a responsive dark/clean viewport meta tag.
- "src/app.tsx" MUST mount a real interactive React 19 UI to document.getElementById('root') using:
  import React, { useState } from 'react';
  import { createRoot } from 'react-dom/client';
- Do NOT use raw innerHTML, eval(), or external CDN scripts. Use Tailwind utility classes OR inline React style props / clean semantic CSS inside <style> in public/index.html.
- Make the UI genuinely interactive with real form inputs, list filtering, state updates, and domain workflows tailored to "${project.name}".
Requirements: ${project.requirements.slice(0, 1200)}
UI/UX Design Spec: ${designResult.text.slice(0, 900)}`,
      }),
    ]);

    const parsedBackend = safeParseJson<{ files?: GeneratedFileSpec[] }>(backendGenResult.text);
    const parsedFrontend = safeParseJson<{ files?: GeneratedFileSpec[] }>(frontendGenResult.text);
    const combinedFiles = [
      ...(parsedBackend?.files ?? []),
      ...(parsedFrontend?.files ?? []),
    ];

    if (!parsedBackend?.files?.length) {
      throw new Error('Backend Development Agent failed to return structured source files.');
    }

    if (parsedBackend.files.length > 0) {
      await upsertProjectFiles(projectId, parsedBackend.files, 'backend', 'Generated backend, domain & SQL schema');
    }
    if (parsedFrontend?.files?.length) {
      await upsertProjectFiles(projectId, parsedFrontend.files, 'frontend', 'Generated interactive React UI & HTML entrypoint');
    }

    await updateProjectStage(projectId, stagesState, 'stage_5', 5, {
      status: 'completed',
      verified: true,
      summary: `Generated ${combinedFiles.length} backend, SQL, and interactive frontend files in parallel.`,
    });

    // STAGE 6: System Integration
    await updateProjectStage(projectId, stagesState, 'stage_6', 6, { status: 'running', verified: false });
    const currentFiles = await db
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.projectId, projectId));

    const integrationResult = await executeAgentTask({
      projectId,
      stageNumber: 6,
      stageName: PIPELINE_STAGES[5].title,
      agentCode: 'api_integration',
      dependsOnTaskId: backendGenResult.taskId,
      title: 'Generate API client & typed integration layer',
      jsonMode: true,
      prompt: `Based on these generated files (${currentFiles.map((f) => f.filePath).join(', ')}), generate a typed integration client module "src/api-client.ts" that wires the domain logic cleanly with explicit ".ts" relative imports if referencing siblings.
Return JSON: { "files": [ { "filePath": "src/api-client.ts", "language": "typescript", "content": "..." } ] }
Existing domain excerpt:
${currentFiles
  .filter((f) => f.filePath.endsWith('.ts'))
  .slice(0, 2)
  .map((f) => `--- ${f.filePath} ---\n${f.content.slice(0, 1200)}`)
  .join('\n')}`,
    });
    const parsedInt = safeParseJson<{ files?: GeneratedFileSpec[] }>(integrationResult.text);
    if (parsedInt?.files?.length) {
      await upsertProjectFiles(projectId, parsedInt.files, 'api_integration', 'Generated API integration client');
    }
    await updateProjectStage(projectId, stagesState, 'stage_6', 6, {
      status: 'completed',
      verified: true,
      summary: 'Frontend/backend/API client integration layer generated.',
    });

    await logAgentHandoff({
      projectId,
      fromAgent: 'api_integration',
      toAgent: 'testing',
      stage: PIPELINE_STAGES[5].title,
      summary: 'Full source workspace assembled. Handing off to Testing Agent & isolated Node sandbox.',
    });

    // STAGE 7: Automated Testing (AI writes tests + Real Sandbox executes them!)
    await updateProjectStage(projectId, stagesState, 'stage_7', 7, { status: 'running', verified: false }, 'testing');
    const filesForTesting = await db
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.projectId, projectId));
    const tsTargets = filesForTesting.filter(
      (f) => f.filePath.endsWith('.ts') && !f.filePath.endsWith('.test.ts'),
    );

    const testGenResult = await executeAgentTask({
      projectId,
      stageNumber: 7,
      stageName: PIPELINE_STAGES[6].title,
      agentCode: 'testing',
      dependsOnTaskId: integrationResult.taskId,
      title: 'Generate executable node:test suite',
      jsonMode: true,
      prompt: `Write a real executable unit test file "src/app.test.ts" using ONLY "node:test" and "node:assert/strict" that imports and tests exported functions from the pure TypeScript modules below.
Return JSON: { "files": [ { "filePath": "src/app.test.ts", "language": "typescript", "content": "..." } ] }
IMPORTANT:
- Only import functions that ACTUALLY exist and are exported in the files below!
- Use relative imports with .ts extension (e.g. "./domain.ts").
- Write at least 3 meaningful assertions.
Modules:
${tsTargets
  .slice(0, 4)
  .map((f) => `--- ${f.filePath} ---\n${f.content.slice(0, 2000)}`)
  .join('\n\n')}`,
    });
    const parsedTests = safeParseJson<{ files?: GeneratedFileSpec[] }>(testGenResult.text);
    if (!parsedTests?.files?.length) {
      throw new Error('Testing Agent did not produce an executable test file.');
    }
    await upsertProjectFiles(projectId, parsedTests.files, 'testing', 'Generated automated node:test suite');

    let sandboxResult = await runProjectSandbox(projectId, 'sandbox_test');
    if (sandboxResult.status === 'passed') {
      await updateProjectStage(projectId, stagesState, 'stage_7', 7, {
        status: 'completed',
        verified: true,
        summary: `Verified ${sandboxResult.testsPassed} automated tests passing in isolated sandbox.`,
      });
      await updateProjectStage(projectId, stagesState, 'stage_8', 8, {
        status: 'completed',
        verified: true,
        summary: 'Zero test errors detected; no repair patch needed.',
      });
    } else {
      await updateProjectStage(projectId, stagesState, 'stage_7', 7, {
        status: 'failed',
        verified: false,
        summary: `Tests failed (${sandboxResult.testsFailed} failures). Escalating to Debugging Agent.`,
      });

      await logAgentHandoff({
        projectId,
        fromAgent: 'testing',
        toAgent: 'debugging',
        stage: PIPELINE_STAGES[6].title,
        summary: `Automated test suite failed in sandbox (${sandboxResult.testsFailed} failure). Escalating stderr to Debugging Agent.`,
      });

      // STAGE 8: Debugging Agent diagnoses REAL sandbox stderr/stdout & patches!
      await updateProjectStage(projectId, stagesState, 'stage_8', 8, { status: 'running', verified: false }, 'debugging');
      const failingFiles = await db
        .select()
        .from(projectFiles)
        .where(eq(projectFiles.projectId, projectId));

      const debugResult = await executeAgentTask({
        projectId,
        stageNumber: 8,
        stageName: PIPELINE_STAGES[7].title,
        agentCode: 'debugging',
        dependsOnTaskId: testGenResult.taskId,
        title: 'Diagnose & patch real sandbox test failure',
        jsonMode: true,
        prompt: `The isolated sandbox test execution failed! Analyze the exact error output below, fix the root cause in the source or test file, and return JSON: { "rootCause": "...", "files": [ { "filePath": "...", "language": "typescript", "content": "..." } ] }.
Sandbox stderr/stdout:
${(sandboxResult.stderr + '\n' + sandboxResult.stdout).slice(0, 3000)}

Current project files:
${failingFiles
  .filter((f) => f.filePath.endsWith('.ts'))
  .slice(0, 5)
  .map((f) => `--- ${f.filePath} ---\n${f.content.slice(0, 2000)}`)
  .join('\n\n')}`,
      });

      const parsedFix = safeParseJson<{ rootCause?: string; files?: GeneratedFileSpec[] }>(debugResult.text);
      if (parsedFix?.files?.length) {
        await upsertProjectFiles(
          projectId,
          parsedFix.files,
          'debugging',
          parsedFix.rootCause ? `Fix: ${parsedFix.rootCause.slice(0, 120)}` : 'Patched failing tests/source',
        );
      }

      sandboxResult = await runProjectSandbox(projectId, 'sandbox_test');
      if (sandboxResult.status !== 'passed') {
        await updateProjectStage(projectId, stagesState, 'stage_8', 8, {
          status: 'failed',
          verified: false,
          summary: `Fix attempt failed verification: ${sandboxResult.stderr.slice(0, 200)}`,
        }, 'failed');
        throw new Error('Automated tests still failing after Debugging Agent patch.');
      }

      await updateProjectStage(projectId, stagesState, 'stage_7', 7, {
        status: 'completed',
        verified: true,
        summary: `Passed ${sandboxResult.testsPassed} tests after fix verification.`,
      });
      await updateProjectStage(projectId, stagesState, 'stage_8', 8, {
        status: 'completed',
        verified: true,
        summary: parsedFix?.rootCause || 'Root cause fixed and re-verified in sandbox.',
      });
    }

    // STAGE 9: Quality Assurance & Security Scan (run static scan + LLM review)
    await updateProjectStage(projectId, stagesState, 'stage_9', 9, { status: 'running', verified: false });
    const secScan = await runProjectSandbox(projectId, 'security_scan');
    const secAuditResult = await executeAgentTask({
      projectId,
      stageNumber: 9,
      stageName: PIPELINE_STAGES[8].title,
      agentCode: 'security',
      dependsOnTaskId: testGenResult.taskId,
      title: 'Security & quality assurance review',
      prompt: `Review static scan results (${secScan.status}: ${secScan.stdout || secScan.stderr}) and summarize verified security posture in 3 concise bullets.`,
    });
    if (secScan.status !== 'passed') {
      await updateProjectStage(projectId, stagesState, 'stage_9', 9, {
        status: 'failed',
        verified: false,
        summary: secScan.stderr.slice(0, 240),
      }, 'failed');
      throw new Error(`Security scan flagged issues: ${secScan.stderr}`);
    }
    await updateProjectStage(projectId, stagesState, 'stage_9', 9, {
      status: 'completed',
      verified: true,
      summary: secAuditResult.text.slice(0, 240),
    });

    // STAGE 10: Production Build & Android Gradle Prep
    await updateProjectStage(projectId, stagesState, 'stage_10', 10, { status: 'running', verified: false });
    const buildRun = await runProjectSandbox(projectId, 'build');
    if (buildRun.status !== 'passed') {
      await updateProjectStage(projectId, stagesState, 'stage_10', 10, {
        status: 'failed',
        verified: false,
        summary: buildRun.stderr.slice(0, 240),
      }, 'failed');
      throw new Error(`Production syntax/build check failed: ${buildRun.stderr}`);
    }

    if (
      project.category.toLowerCase().includes('android') ||
      project.techStack.some((t) => t.toLowerCase().includes('android') || t.toLowerCase().includes('kotlin'))
    ) {
      const androidScaffold = generateAndroidScaffoldFiles({
        projectName: project.name,
        packageName:
          project.androidConfig?.packageName ||
          `com.devcabaas.${project.name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'app'}`,
        minSdk: project.androidConfig?.minSdk ?? 26,
        targetSdk: project.androidConfig?.targetSdk ?? 35,
      });
      await upsertProjectFiles(projectId, androidScaffold, 'android_build', 'Generated Android Gradle & Compose scaffold');
    }

    await updateProjectStage(projectId, stagesState, 'stage_10', 10, {
      status: 'completed',
      verified: true,
      summary: `Production bundle check passed (${buildRun.testsPassed} modules verified).`,
    });

    // STAGE 11: Package & Export
    await updateProjectStage(projectId, stagesState, 'stage_11', 11, { status: 'running', verified: false });
    const finalFiles = await db
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.projectId, projectId));
    const zip = new JSZip();
    for (const f of finalFiles) {
      zip.file(f.filePath, f.content);
    }
    const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
    const checksum = crypto.createHash('sha256').update(zipBuf).digest('hex');

    await db.insert(buildArtifacts).values({
      projectId,
      artifactType: 'source_zip',
      label: `${project.name} Verified Source Package (.zip)`,
      status: 'ready',
      fileSizeBytes: zipBuf.byteLength,
      checksumSha256: checksum,
      notes: `${finalFiles.length} verified project files packaged.`,
    });

    await updateProjectStage(
      projectId,
      stagesState,
      'stage_11',
      11,
      {
        status: 'completed',
        verified: true,
        summary: `Source ZIP (${zipBuf.byteLength} bytes) ready for export.`,
      },
      'completed',
    );

    await db
      .update(projects)
      .set({ lastVerifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(projects.id, projectId));

    await db.insert(developmentLogs).values({
      projectId,
      agentCode: 'project_manager',
      level: 'success',
      stage: 'Completion Gate',
      message: `All 11 pipeline stages verified and completed for "${project.name}".`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await db
      .update(projects)
      .set({ status: 'failed', updatedAt: new Date() })
      .where(eq(projects.id, projectId));
    await db.insert(developmentLogs).values({
      projectId,
      agentCode: 'project_manager',
      level: 'error',
      stage: 'Pipeline Halted',
      message: `Pipeline halted without false completion claim: ${msg}`,
    });
    throw err;
  }
}
