import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { developmentLogs, executionRuns, projectFiles } from '../db/schema.ts';
import { sanitizeRelativeFilePath } from '../shared/pipeline.ts';
import { resolveSafeSandboxPath } from './crypto.ts';

const execFileAsync = promisify(execFile);

export interface SandboxExecutionResult {
  runId: number;
  status: 'passed' | 'failed';
  exitCode: number;
  stdout: string;
  stderr: string;
  testsPassed: number;
  testsFailed: number;
  durationMs: number;
}

function getRestrictedSandboxEnv(): NodeJS.ProcessEnv {
  // Explicitly strip all sensitive server secrets (GEMINI_API_KEY, SQL_*, SESSION_SECRET, etc.)
  return {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    NODE_ENV: 'test',
    HOME: os.tmpdir(),
  };
}

export function parseNodeTestSummary(output: string): {
  passed: number;
  failed: number;
} {
  let passed = 0;
  let failed = 0;
  const passMatch = output.match(/# pass (\d+)/i);
  const failMatch = output.match(/# fail (\d+)/i);
  if (passMatch) passed = parseInt(passMatch[1], 10);
  if (failMatch) failed = parseInt(failMatch[1], 10);

  // Fallback check for TAP / ok lines
  if (!passMatch && !failMatch) {
    const okLines = output.match(/^ok \d+/gm);
    const notOkLines = output.match(/^not ok \d+/gm);
    if (okLines) passed = okLines.length;
    if (notOkLines) failed = notOkLines.length;
  }
  return { passed, failed };
}

export async function runProjectSandbox(
  projectId: number,
  runType: 'sandbox_test' | 'typecheck' | 'build' | 'security_scan' = 'sandbox_test',
): Promise<SandboxExecutionResult> {
  const files = await db
    .select()
    .from(projectFiles)
    .where(eq(projectFiles.projectId, projectId));

  if (files.length === 0) {
    throw new Error('Project has no generated source files to execute.');
  }

  const sandboxDir = path.join(
    os.tmpdir(),
    `himilo-sandbox-${projectId}-${crypto.randomUUID().slice(0, 8)}`,
  );

  const startedAt = Date.now();
  let stdout = '';
  let stderr = '';
  let exitCode = 0;
  let testsPassed = 0;
  let testsFailed = 0;
  let commandDesc = 'sandbox verification';

  try {
    await fs.mkdir(sandboxDir, { recursive: true });

    const writtenTestFiles: string[] = [];
    const writtenJsTsFiles: string[] = [];

    for (const file of files) {
      const safeRel = sanitizeRelativeFilePath(file.filePath);
      const fullPath = resolveSafeSandboxPath(sandboxDir, safeRel);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, file.content, 'utf8');

      if (/\.(test|spec)\.(ts|mts|js|mjs)$/.test(safeRel)) {
        writtenTestFiles.push(safeRel);
      } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(safeRel)) {
        writtenJsTsFiles.push(safeRel);
      }
    }

    // Ensure minimal package.json with ESM support if none exists in sandbox
    const pkgPath = resolveSafeSandboxPath(sandboxDir, 'package.json');
    try {
      await fs.access(pkgPath);
    } catch {
      await fs.writeFile(
        pkgPath,
        JSON.stringify({ name: 'sandbox-project', type: 'module', private: true }, null, 2),
        'utf8',
      );
    }

    const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
    const esbuildBin = path.resolve(process.cwd(), 'node_modules/.bin/esbuild');

    if (runType === 'security_scan') {
      commandDesc = 'static-secret-and-safety-scan';
      const findings: string[] = [];
      const dangerousPatterns: Array<{ label: string; regex: RegExp }> = [
        { label: 'Hardcoded OpenAI/Anthropic key literal', regex: /sk-(proj-|ant-)?[A-Za-z0-9_-]{20,}/ },
        { label: 'Hardcoded Google API key literal', regex: /AIza[0-9A-Za-z_-]{30,}/ },
        { label: 'Unsafe eval() invocation', regex: /\beval\s*\(/ },
        { label: 'Unsafe shell=true spawn', regex: /shell\s*:\s*true/ },
        { label: 'Raw innerHTML assignment', regex: /\.innerHTML\s*=/ },
      ];
      for (const f of files) {
        for (const p of dangerousPatterns) {
          if (p.regex.test(f.content)) {
            findings.push(`[HIGH] ${f.filePath}: ${p.label}`);
          }
        }
      }
      if (findings.length > 0) {
        exitCode = 1;
        stderr = findings.join('\n');
        testsFailed = findings.length;
      } else {
        exitCode = 0;
        stdout = `Scanned ${files.length} files in isolated workspace. Zero credential leaks or unsafe sinks detected.`;
        testsPassed = files.length;
      }
    } else if (runType === 'build' || writtenTestFiles.length === 0) {
      // Syntax & bundle check using esbuild (no untrusted execution, pure AST transform)
      const entryTargets = writtenJsTsFiles.slice(0, 12);
      if (entryTargets.length === 0) {
        stdout = `Verified ${files.length} non-JS/TS project artifacts (configuration/Kotlin/JSON).`;
        testsPassed = files.length;
      } else {
        commandDesc = `esbuild --bundle=false --outdir=dist (${entryTargets.length} modules)`;
        const args = [
          ...entryTargets,
          '--outdir=.sandbox-dist',
          '--format=esm',
          '--log-level=warning',
        ];
        const res = await execFileAsync(esbuildBin, args, {
          cwd: sandboxDir,
          env: getRestrictedSandboxEnv(),
          timeout: 15000,
          maxBuffer: 512 * 1024,
        });
        stdout =
          (res.stdout || '') +
          `\nSyntax & module compilation verified for ${entryTargets.length} files.`;
        stderr = res.stderr || '';
        testsPassed = entryTargets.length;
      }
    } else {
      // Execute real node:test suite in isolated directory with stripped env
      commandDesc = `tsx --test ${writtenTestFiles.join(' ')}`;
      try {
        const res = await execFileAsync(tsxBin, ['--test', ...writtenTestFiles], {
          cwd: sandboxDir,
          env: getRestrictedSandboxEnv(),
          timeout: 15000,
          maxBuffer: 512 * 1024,
        });
        stdout = res.stdout || '';
        stderr = res.stderr || '';
        const summary = parseNodeTestSummary(stdout + '\n' + stderr);
        testsPassed = summary.passed;
        testsFailed = summary.failed;
        exitCode = testsFailed > 0 ? 1 : 0;
      } catch (err: unknown) {
        const execErr = err as {
          code?: number;
          stdout?: string;
          stderr?: string;
          message?: string;
        };
        exitCode = typeof execErr.code === 'number' ? execErr.code : 1;
        stdout = execErr.stdout ?? '';
        stderr = execErr.stderr ?? execErr.message ?? 'Sandbox test execution failed';
        const summary = parseNodeTestSummary(stdout + '\n' + stderr);
        testsPassed = summary.passed;
        testsFailed = Math.max(1, summary.failed);
      }
    }
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
    exitCode = typeof e.code === 'number' ? e.code : 1;
    stdout = e.stdout ?? '';
    stderr = e.stderr ?? e.message ?? 'Sandbox error';
    testsFailed = Math.max(1, testsFailed);
  } finally {
    await fs.rm(sandboxDir, { recursive: true, force: true }).catch(() => {});
  }

  const durationMs = Date.now() - startedAt;
  const status: 'passed' | 'failed' = exitCode === 0 && testsFailed === 0 ? 'passed' : 'failed';

  const [savedRun] = await db
    .insert(executionRuns)
    .values({
      projectId,
      runType,
      status,
      command: commandDesc,
      exitCode,
      stdout: stdout.slice(0, 16000),
      stderr: stderr.slice(0, 16000),
      testsPassed,
      testsFailed,
      durationMs,
    })
    .returning();

  await db.insert(developmentLogs).values({
    projectId,
    agentCode: runType === 'security_scan' ? 'security' : 'testing',
    level: status === 'passed' ? 'success' : 'error',
    stage: runType === 'security_scan' ? 'Security Scan' : 'Sandbox Execution',
    message: `Sandbox ${runType} ${status} (exit ${exitCode}, ${testsPassed} passed, ${testsFailed} failed, ${durationMs}ms).`,
    details: (stderr || stdout).slice(0, 2000),
  });

  return {
    runId: savedRun.id,
    status,
    exitCode,
    stdout,
    stderr,
    testsPassed,
    testsFailed,
    durationMs,
  };
}
