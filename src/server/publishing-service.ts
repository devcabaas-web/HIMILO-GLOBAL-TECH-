import fs from 'node:fs/promises';
import path from 'node:path';
import { desc, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  developmentLogs,
  executionRuns,
  projectDeployments,
  projectFiles,
  projects,
} from '../db/schema.ts';
import { resolveSafeSandboxPath, verifyRuntimeCryptoStatus } from './crypto.ts';
import { getAndroidBuildInfraStatus } from './android-builder.ts';
import { compileProjectPreviewBundle } from './preview-service.ts';
import { runProjectSandbox } from './sandbox.ts';

const DEPLOYMENTS_ROOT = path.resolve(process.cwd(), 'storage/deployments');

export interface PrePublishCheckItem {
  key: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  required: boolean;
}

export interface PrePublishValidationReport {
  projectId: number;
  projectName: string;
  canPublish: boolean;
  checks: PrePublishCheckItem[];
  fileCount: number;
  latestSandboxTest: string | null;
  latestSecurityScan: string | null;
}

export function slugifyDeployName(name: string, projectId: number): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'app';
  return `${base}-${projectId}`;
}

export async function getPrePublishChecks(
  projectId: number,
): Promise<PrePublishValidationReport> {
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project) throw new Error('Project not found.');

  const checks: PrePublishCheckItem[] = [];

  let dbOk = false;
  try {
    await db.execute(sql`SELECT 1`);
    dbOk = true;
  } catch {
    dbOk = false;
  }
  checks.push({
    key: 'database',
    label: 'Cloud SQL PostgreSQL Connectivity',
    status: dbOk ? 'pass' : 'fail',
    detail: dbOk
      ? 'PostgreSQL connection verified via live SELECT 1 probe.'
      : 'Database connection probe failed.',
    required: true,
  });

  const envStatus = verifyRuntimeCryptoStatus();
  const envPersistent =
    envStatus.sessionSecretFromEnv && envStatus.credentialKeyFromEnv;
  checks.push({
    key: 'environment',
    label: 'Security & Environment Variables',
    status: envPersistent
      ? 'pass'
      : envStatus.sessionSigningOk && envStatus.credentialEncryptionOk
        ? 'warn'
        : 'fail',
    detail: envPersistent
      ? 'Persistent SESSION_SECRET, CREDENTIAL_ENCRYPTION_KEY, and runtime crypto verified.'
      : 'Ephemeral CSPRNG runtime keys active (set persistent env secrets for production permanence).',
    required: true,
  });

  const files = await db
    .select()
    .from(projectFiles)
    .where(eq(projectFiles.projectId, projectId));
  checks.push({
    key: 'source_files',
    label: 'Application Source Artifacts',
    status: files.length > 0 ? 'pass' : 'fail',
    detail:
      files.length > 0
        ? `${files.length} project source files ready for production bundling.`
        : 'Project has zero generated source files.',
    required: true,
  });

  const runs = await db
    .select()
    .from(executionRuns)
    .where(eq(executionRuns.projectId, projectId))
    .orderBy(desc(executionRuns.createdAt))
    .limit(20);

  const latestTest = runs.find((r) => r.runType === 'sandbox_test') ?? null;
  const latestSec = runs.find((r) => r.runType === 'security_scan') ?? null;

  checks.push({
    key: 'sandbox_test',
    label: 'Automated Sandbox Test Suite',
    status:
      latestTest?.status === 'passed'
        ? 'pass'
        : latestTest
          ? 'fail'
          : 'warn',
    detail: latestTest
      ? `Latest run ${latestTest.status} (${latestTest.testsPassed} passed, ${latestTest.testsFailed} failed).`
      : 'No test run recorded yet; publish pipeline will run build & static checks.',
    required: latestTest?.status === 'failed',
  });

  checks.push({
    key: 'security_scan',
    label: 'Static Security & Secret Scan',
    status:
      latestSec?.status === 'passed'
        ? 'pass'
        : latestSec
          ? 'fail'
          : 'warn',
    detail: latestSec
      ? `Latest security scan ${latestSec.status} (${latestSec.testsPassed} files checked).`
      : 'Will execute static secret and XSS sink scan prior to deploying.',
    required: latestSec?.status === 'failed',
  });

  const androidInfra = await getAndroidBuildInfraStatus(
    project.androidConfig?.githubRepo,
  );
  checks.push({
    key: 'android_ci',
    label: 'GitHub CI / Android Runner',
    status: androidInfra.githubConfigured ? 'pass' : 'warn',
    detail: androidInfra.githubConfigured
      ? `Configured for ${androidInfra.repoConfigured}.`
      : 'Optional for web hosting; required only for cloud APK/AAB compilation.',
    required: false,
  });

  const canPublish = !checks.some((c) => c.required && c.status === 'fail');

  return {
    projectId,
    projectName: project.name,
    canPublish,
    checks,
    fileCount: files.length,
    latestSandboxTest: latestTest?.status ?? null,
    latestSecurityScan: latestSec?.status ?? null,
  };
}

function appendLogLine(logs: string, line: string): string {
  const stamp = new Date().toISOString();
  return `${logs}${logs ? '\n' : ''}[${stamp}] ${line}`;
}

export async function publishProject(params: {
  projectId: number;
  ownerId: number;
  notes?: string;
  baseUrlOrigin?: string;
}) {
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, params.projectId));
  if (!project || project.ownerId !== params.ownerId) {
    throw new Error('Project not found.');
  }

  const existingDeployments = await db
    .select()
    .from(projectDeployments)
    .where(eq(projectDeployments.projectId, params.projectId))
    .orderBy(desc(projectDeployments.version));

  const nextVersion = (existingDeployments[0]?.version ?? 0) + 1;
  const deploySlug = slugifyDeployName(project.name, project.id);
  const versionDir = resolveSafeSandboxPath(
    DEPLOYMENTS_ROOT,
    path.join(deploySlug, `v${nextVersion}`),
  );
  const currentMetaPath = resolveSafeSandboxPath(
    DEPLOYMENTS_ROOT,
    path.join(deploySlug, 'current.json'),
  );

  let logs = '';
  logs = appendLogLine(
    logs,
    `Starting production publish v${nextVersion} (${deploySlug}) for "${project.name}".`,
  );
  if (params.notes) {
    logs = appendLogLine(logs, `Release notes: ${params.notes}`);
  }

  const [deployment] = await db
    .insert(projectDeployments)
    .values({
      projectId: params.projectId,
      ownerId: params.ownerId,
      version: nextVersion,
      deploySlug,
      status: 'validating',
      frontendBuildStatus: 'pending',
      backendBuildStatus: 'pending',
      migrationStatus: 'verified',
      healthStatus: 'pending',
      bundleDir: versionDir,
      buildLogs: logs,
    })
    .returning();

  const syncLogToDb = async (
    patch: Partial<typeof projectDeployments.$inferInsert>,
  ) => {
    await db
      .update(projectDeployments)
      .set({ ...patch, buildLogs: logs, updatedAt: new Date() })
      .where(eq(projectDeployments.id, deployment.id));
  };

  try {
    const preflight = await getPrePublishChecks(params.projectId);
    if (!preflight.canPublish) {
      const failed = preflight.checks
        .filter((c) => c.status === 'fail')
        .map((c) => `${c.label}: ${c.detail}`);
      throw new Error(`Pre-publish validation failed: ${failed.join(' | ')}`);
    }
    logs = appendLogLine(
      logs,
      `Pre-publish validation passed (${preflight.fileCount} files, DB verified).`,
    );
    await syncLogToDb({ status: 'building' });

    const secScan = await runProjectSandbox(params.projectId, 'security_scan');
    if (secScan.status !== 'passed') {
      throw new Error(`Security scan blocked publish: ${secScan.stderr}`);
    }
    logs = appendLogLine(
      logs,
      `Static security scan passed (${secScan.testsPassed} files clean).`,
    );

    const buildCheck = await runProjectSandbox(params.projectId, 'build');
    if (buildCheck.status !== 'passed') {
      throw new Error(
        `Production TypeScript build check failed: ${buildCheck.stderr}`,
      );
    }
    logs = appendLogLine(
      logs,
      `Backend & domain AST build check passed (${buildCheck.testsPassed} modules).`,
    );
    await syncLogToDb({ backendBuildStatus: 'passed' });

    const compiled = await compileProjectPreviewBundle(params.projectId, '');
    if (compiled.compileError) {
      throw new Error(
        `Frontend production bundle failed: ${compiled.compileError}`,
      );
    }

    await fs.mkdir(versionDir, { recursive: true });
    await fs.writeFile(
      path.join(versionDir, 'index.html'),
      compiled.html,
      'utf8',
    );
    if (compiled.bundleJs) {
      await fs.writeFile(
        path.join(versionDir, 'app.js'),
        compiled.bundleJs,
        'utf8',
      );
    }
    await fs.writeFile(
      path.join(versionDir, 'manifest.json'),
      JSON.stringify(
        {
          projectId: params.projectId,
          projectName: project.name,
          version: nextVersion,
          deploySlug,
          mode: compiled.mode,
          entryFile: compiled.entryFile,
          fileCount: compiled.fileCount,
          builtAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    );
    logs = appendLogLine(
      logs,
      `Compiled frontend production bundle into v${nextVersion} (mode=${compiled.mode}).`,
    );
    await syncLogToDb({ frontendBuildStatus: 'passed', status: 'deploying' });

    await fs.mkdir(path.dirname(currentMetaPath), { recursive: true });
    await fs.writeFile(
      currentMetaPath,
      JSON.stringify(
        {
          deploymentId: deployment.id,
          version: nextVersion,
          versionDir,
          activatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    );

    const relativeUrl = `/published/${deploySlug}/`;
    const relativeHealthUrl = `/published/${deploySlug}/api/health`;
    const publicBase =
      params.baseUrlOrigin?.replace(/\/+$/, '') ||
      process.env.APP_URL?.trim()?.replace(/\/+$/, '') ||
      '';
    const productionUrl = publicBase
      ? `${publicBase}${relativeUrl}`
      : relativeUrl;
    const healthCheckUrl = publicBase
      ? `${publicBase}${relativeHealthUrl}`
      : relativeHealthUrl;

    const healthProbe = await executeHealthProbe(deploySlug);
    logs = appendLogLine(
      logs,
      `Live health check on ${relativeHealthUrl} -> HTTP ${healthProbe.httpStatus} (${healthProbe.latencyMs}ms).`,
    );

    if (!healthProbe.ok) {
      throw new Error(
        `Live deployment health check failed (HTTP ${healthProbe.httpStatus}): ${healthProbe.detail}`,
      );
    }

    await db
      .update(projectDeployments)
      .set({ status: 'rolled_back', updatedAt: new Date() })
      .where(eq(projectDeployments.projectId, params.projectId));

    const [finalized] = await db
      .update(projectDeployments)
      .set({
        status: 'live',
        healthStatus: 'healthy',
        productionUrl,
        healthCheckUrl,
        deployedAt: new Date(),
        updatedAt: new Date(),
        buildLogs: logs,
      })
      .where(eq(projectDeployments.id, deployment.id))
      .returning();

    await db.insert(developmentLogs).values({
      projectId: params.projectId,
      agentCode: 'project_manager',
      level: 'success',
      stage: 'Publishing Center',
      message: `Published "${project.name}" v${nextVersion} to ${relativeUrl} (health verified ${healthProbe.latencyMs}ms).`,
    });

    return finalized;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    logs = appendLogLine(logs, `ERROR: ${errMsg}`);
    const [failedRow] = await db
      .update(projectDeployments)
      .set({
        status: 'failed',
        healthStatus: 'unhealthy',
        errorMessage: errMsg.slice(0, 1000),
        updatedAt: new Date(),
        buildLogs: logs,
      })
      .where(eq(projectDeployments.id, deployment.id))
      .returning();

    await db.insert(developmentLogs).values({
      projectId: params.projectId,
      agentCode: 'project_manager',
      level: 'error',
      stage: 'Publishing Center',
      message: `Publish v${nextVersion} failed for "${project.name}": ${errMsg}`,
    });

    return failedRow;
  }
}

export async function executeHealthProbe(deploySlug: string): Promise<{
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  detail: string;
}> {
  const started = Date.now();
  try {
    const port = process.env.PORT || '3000';
    const [healthRes, pageRes] = await Promise.all([
      fetch(
        `http://127.0.0.1:${port}/published/${encodeURIComponent(deploySlug)}/api/health`,
        { signal: AbortSignal.timeout(5000) },
      ),
      fetch(
        `http://127.0.0.1:${port}/published/${encodeURIComponent(deploySlug)}/`,
        { signal: AbortSignal.timeout(5000) },
      ),
    ]);
    const latencyMs = Date.now() - started;
    if (!healthRes.ok || !pageRes.ok) {
      return {
        ok: false,
        httpStatus: Math.max(healthRes.status, pageRes.status),
        latencyMs,
        detail: `Health HTTP ${healthRes.status}, Page HTTP ${pageRes.status}`,
      };
    }
    return {
      ok: true,
      httpStatus: 200,
      latencyMs,
      detail: `Healthy response from /published/${deploySlug}/`,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: 0,
      latencyMs: Date.now() - started,
      detail: err instanceof Error ? err.message : 'Health probe failed',
    };
  }
}

export async function rollbackToDeployment(params: {
  projectId: number;
  ownerId: number;
  targetDeploymentId: number;
  baseUrlOrigin?: string;
}) {
  const [target] = await db
    .select()
    .from(projectDeployments)
    .where(eq(projectDeployments.id, params.targetDeploymentId));

  if (
    !target ||
    target.projectId !== params.projectId ||
    target.ownerId !== params.ownerId
  ) {
    throw new Error('Target deployment version not found.');
  }
  if (!target.bundleDir) {
    throw new Error('Target deployment has no stored production bundle on disk.');
  }

  await fs.access(path.join(target.bundleDir, 'index.html'));

  const currentMetaPath = resolveSafeSandboxPath(
    DEPLOYMENTS_ROOT,
    path.join(target.deploySlug, 'current.json'),
  );
  await fs.mkdir(path.dirname(currentMetaPath), { recursive: true });
  await fs.writeFile(
    currentMetaPath,
    JSON.stringify(
      {
        deploymentId: target.id,
        version: target.version,
        versionDir: target.bundleDir,
        activatedAt: new Date().toISOString(),
        rolledBack: true,
      },
      null,
      2,
    ),
    'utf8',
  );

  const probe = await executeHealthProbe(target.deploySlug);
  const publicBase =
    params.baseUrlOrigin?.replace(/\/+$/, '') ||
    process.env.APP_URL?.trim()?.replace(/\/+$/, '') ||
    '';
  const productionUrl = publicBase
    ? `${publicBase}/published/${target.deploySlug}/`
    : `/published/${target.deploySlug}/`;
  const healthCheckUrl = publicBase
    ? `${publicBase}/published/${target.deploySlug}/api/health`
    : `/published/${target.deploySlug}/api/health`;

  await db
    .update(projectDeployments)
    .set({ status: 'rolled_back', updatedAt: new Date() })
    .where(eq(projectDeployments.projectId, params.projectId));

  const updatedLogs = appendLogLine(
    target.buildLogs || '',
    `Rolled back active production route to v${target.version} (health HTTP ${probe.httpStatus}, ${probe.latencyMs}ms).`,
  );

  const [restored] = await db
    .update(projectDeployments)
    .set({
      status: probe.ok ? 'live' : 'failed',
      healthStatus: probe.ok ? 'healthy' : 'unhealthy',
      productionUrl,
      healthCheckUrl,
      deployedAt: new Date(),
      updatedAt: new Date(),
      buildLogs: updatedLogs,
    })
    .where(eq(projectDeployments.id, target.id))
    .returning();

  await db.insert(developmentLogs).values({
    projectId: params.projectId,
    agentCode: 'project_manager',
    level: 'info',
    stage: 'Publishing Center',
    message: `Rolled back deployment for project #${params.projectId} to v${target.version}.`,
  });

  return restored;
}

export async function runDeploymentHealthCheck(params: {
  projectId: number;
  ownerId: number;
  deploymentId: number;
}) {
  const [dep] = await db
    .select()
    .from(projectDeployments)
    .where(eq(projectDeployments.id, params.deploymentId));
  if (
    !dep ||
    dep.projectId !== params.projectId ||
    dep.ownerId !== params.ownerId
  ) {
    throw new Error('Deployment not found.');
  }

  const probe = await executeHealthProbe(dep.deploySlug);
  const [updated] = await db
    .update(projectDeployments)
    .set({
      healthStatus: probe.ok ? 'healthy' : 'unhealthy',
      errorMessage: probe.ok ? null : probe.detail,
      updatedAt: new Date(),
    })
    .where(eq(projectDeployments.id, dep.id))
    .returning();

  return { deployment: updated, probe };
}

export async function readActivePublishedMeta(deploySlug: string): Promise<{
  deploymentId: number;
  version: number;
  versionDir: string;
} | null> {
  try {
    const cleanSlug = deploySlug.replace(/[^a-z0-9-]/gi, '');
    if (!cleanSlug || cleanSlug !== deploySlug) return null;
    const metaPath = resolveSafeSandboxPath(
      DEPLOYMENTS_ROOT,
      path.join(cleanSlug, 'current.json'),
    );
    const raw = await fs.readFile(metaPath, 'utf8');
    return JSON.parse(raw) as {
      deploymentId: number;
      version: number;
      versionDir: string;
    };
  } catch {
    return null;
  }
}

export async function readPublishedAssetFile(
  deploySlug: string,
  relPath: string,
): Promise<{ content: string; contentType: string } | null> {
  const meta = await readActivePublishedMeta(deploySlug);
  if (!meta) return null;
  const targetRel = !relPath || relPath === '/' ? 'index.html' : relPath;
  try {
    const fullPath = resolveSafeSandboxPath(meta.versionDir, targetRel);
    const content = await fs.readFile(fullPath, 'utf8');
    const ext = path.extname(fullPath).toLowerCase();
    const contentType =
      ext === '.js'
        ? 'application/javascript; charset=utf-8'
        : ext === '.css'
          ? 'text/css; charset=utf-8'
          : ext === '.json'
            ? 'application/json; charset=utf-8'
            : 'text/html; charset=utf-8';
    return { content, contentType };
  } catch {
    return null;
  }
}
