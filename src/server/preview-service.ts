import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { projectFiles, projects } from '../db/schema.ts';
import { sanitizeRelativeFilePath } from '../shared/pipeline.ts';
import {
  resolveSafeSandboxPath,
  signSessionToken,
  verifySessionToken,
} from './crypto.ts';

const execFileAsync = promisify(execFile);

export interface CompiledPreviewBundle {
  html: string;
  bundleJs: string;
  entryFile: string | null;
  mode: 'bundled_web_app' | 'static_html' | 'module_harness';
  compileError: string | null;
  fileCount: number;
}

export function createScopedPreviewToken(params: {
  ownerId: number;
  uid: string;
  email: string;
  projectId: number;
}): string {
  return signSessionToken(
    {
      ownerId: params.ownerId,
      uid: params.uid,
      email: params.email,
      displayName: `preview:${params.projectId}`,
    },
    60 * 60 * 2,
  );
}

export function verifyScopedPreviewToken(
  token: string,
  projectId: number,
): boolean {
  if (!token) return false;
  const payload = verifySessionToken(token);
  if (!payload) return false;
  return payload.displayName === `preview:${projectId}`;
}

function escapeHtmlText(text: string): string {
  return text.replace(/[<>&"']/g, (ch) => {
    const map: Record<string, string> = {
      '<': '&lt;',
      '>': '&gt;',
      '&': '&amp;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return map[ch] || ch;
  });
}

function buildTelemetryBridgeScript(projectId: number): string {
  return `<script>
(function(){
  var pid = ${Number(projectId)};
  function emit(level, message, stack) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          source: 'himilo-preview',
          projectId: pid,
          level: level,
          message: String(message || ''),
          stack: stack ? String(stack) : undefined,
          ts: new Date().toISOString()
        }, '*');
      }
    } catch (_) {}
  }
  function formatArgs(args) {
    var out = [];
    for (var i = 0; i < args.length; i++) {
      var v = args[i];
      if (typeof v === 'string') out.push(v);
      else {
        try { out.push(JSON.stringify(v)); } catch (_) { out.push(String(v)); }
      }
    }
    return out.join(' ');
  }
  var origLog = console.log;
  var origWarn = console.warn;
  var origErr = console.error;
  console.log = function() {
    emit('log', formatArgs(arguments));
    if (origLog) origLog.apply(console, arguments);
  };
  console.warn = function() {
    emit('warn', formatArgs(arguments));
    if (origWarn) origWarn.apply(console, arguments);
  };
  console.error = function() {
    emit('error', formatArgs(arguments));
    if (origErr) origErr.apply(console, arguments);
  };
  window.addEventListener('error', function(ev) {
    emit('error', ev.message || 'Uncaught runtime error', ev.error && ev.error.stack);
  });
  window.addEventListener('unhandledrejection', function(ev) {
    var reason = ev.reason;
    emit('error', 'Unhandled promise rejection: ' + (reason && reason.message ? reason.message : String(reason)), reason && reason.stack);
  });
  emit('info', 'Preview runtime attached cleanly.');
})();
</script>`;
}

function findEntrypoint(files: Array<{ filePath: string; content: string }>): string | null {
  const candidates = [
    'src/app.tsx',
    'src/App.tsx',
    'src/preview-app.tsx',
    'src/main.tsx',
    'src/index.tsx',
    'src/app.jsx',
    'src/main.jsx',
    'src/index.js',
    'src/app.js',
    'app.tsx',
    'index.tsx',
    'index.js',
  ];
  for (const c of candidates) {
    if (files.some((f) => f.filePath.toLowerCase() === c.toLowerCase())) {
      return files.find((f) => f.filePath.toLowerCase() === c.toLowerCase())!.filePath;
    }
  }
  const anyTsx = files.find(
    (f) => /\.(tsx|jsx)$/i.test(f.filePath) && !f.filePath.includes('.test.'),
  );
  return anyTsx ? anyTsx.filePath : null;
}

export async function compileProjectPreviewBundle(
  projectId: number,
  assetBaseHref = '',
): Promise<CompiledPreviewBundle> {
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project) {
    throw new Error('Project not found.');
  }

  const files = await db
    .select()
    .from(projectFiles)
    .where(eq(projectFiles.projectId, projectId));

  const bridgeScript = buildTelemetryBridgeScript(projectId);

  if (files.length === 0) {
    const emptyHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtmlText(project.name)} — Empty Preview</title>
<style>
  body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#040605; color:#f4f6f5; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; }
  .card { max-width:520px; width:100%; border:1px solid rgba(255,255,255,0.1); background:#0b0e0d; border-radius:16px; padding:24px; }
  h1 { margin:0 0 8px; font-size:20px; color:#10b981; }
  p { margin:0; font-size:14px; line-height:1.6; color:#a1aba6; }
</style>
${bridgeScript}
</head>
<body>
  <div class="card">
    <h1>${escapeHtmlText(project.name)}</h1>
    <p>No source files have been generated for this project yet. Run the Development Center pipeline or add files in Source Code to render a live preview.</p>
  </div>
</body>
</html>`;
    return {
      html: emptyHtml,
      bundleJs: '',
      entryFile: null,
      mode: 'module_harness',
      compileError: null,
      fileCount: 0,
    };
  }

  const htmlFile =
    files.find((f) => f.filePath === 'public/index.html') ??
    files.find((f) => f.filePath === 'index.html') ??
    null;

  const cssFiles = files.filter((f) => f.filePath.endsWith('.css'));
  const entryFile = findEntrypoint(files);

  if (!entryFile && htmlFile) {
    let rawHtml = htmlFile.content;
    if (rawHtml.includes('</head>')) {
      rawHtml = rawHtml.replace('</head>', `${bridgeScript}\n</head>`);
    } else {
      rawHtml = `${bridgeScript}\n${rawHtml}`;
    }
    return {
      html: rawHtml,
      bundleJs: '',
      entryFile: htmlFile.filePath,
      mode: 'static_html',
      compileError: null,
      fileCount: files.length,
    };
  }

  if (entryFile) {
    const buildDir = path.join(
      os.tmpdir(),
      `himilo-preview-${projectId}-${crypto.randomUUID().slice(0, 8)}`,
    );
    try {
      await fs.mkdir(buildDir, { recursive: true });
      for (const f of files) {
        try {
          const safeRel = sanitizeRelativeFilePath(f.filePath);
          const fullPath = resolveSafeSandboxPath(buildDir, safeRel);
          await fs.mkdir(path.dirname(fullPath), { recursive: true });
          await fs.writeFile(fullPath, f.content, 'utf8');
        } catch {
          // skip unsafe paths
        }
      }

      // Symlink host node_modules read-only so browser React/TSX bundles cleanly via esbuild
      const hostModules = path.resolve(process.cwd(), 'node_modules');
      await fs
        .symlink(hostModules, path.join(buildDir, 'node_modules'), 'dir')
        .catch(() => {});

      const esbuildBin = path.resolve(process.cwd(), 'node_modules/.bin/esbuild');
      const outBundlePath = path.join(buildDir, '__himilo_bundle.js');

      const entrySource = files.find((f) => f.filePath === entryFile)?.content || '';
      const hasMountCall =
        /createRoot\s*\(|ReactDOM\.render|mount\s*\(/i.test(entrySource);

      let actualEntry = entryFile;
      if (!hasMountCall && /\.(tsx|jsx)$/i.test(entryFile)) {
        // Generate thin mount wrapper when agent exported default App without calling createRoot
        const wrapperPath = path.join(buildDir, '__himilo_mount_entry.tsx');
        const relImport = `./${entryFile.replace(/\.(tsx|jsx)$/i, '')}`;
        await fs.writeFile(
          wrapperPath,
          `import React from 'react';
import { createRoot } from 'react-dom/client';
import * as Mod from ${JSON.stringify(relImport)};
const RootComp = (Mod as any).default || (Mod as any).App || (() => React.createElement('pre', null, 'Exported symbols: ' + Object.keys(Mod).join(', ')));
const container = document.getElementById('root') || document.body.appendChild(document.createElement('div'));
createRoot(container).render(React.createElement(RootComp));
`,
          'utf8',
        );
        actualEntry = '__himilo_mount_entry.tsx';
      }

      await execFileAsync(
        esbuildBin,
        [
          actualEntry,
          '--bundle',
          '--platform=browser',
          '--format=iife',
          '--jsx=automatic',
          `--outfile=${outBundlePath}`,
          '--define:process.env.NODE_ENV="production"',
        ],
        {
          cwd: buildDir,
          env: {
            PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
            HOME: os.tmpdir(),
          },
          timeout: 15000,
          maxBuffer: 4 * 1024 * 1024,
        },
      );

      const bundleJs = await fs.readFile(outBundlePath, 'utf8');
      const inlineCss = cssFiles.map((c) => c.content).join('\n');

      let html = htmlFile?.content || `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtmlText(project.name)}</title>
<style>
  *, *::before, *::after { box-sizing: border-box; }
  body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#070a09; color:#f4f6f5; }
</style>
</head>
<body><div id="root"></div></body>
</html>`;

      const styleTag = inlineCss ? `<style>${inlineCss}</style>` : '';
      const scriptTag = assetBaseHref
        ? `<script src="${assetBaseHref}"></script>`
        : `<script>${bundleJs.replace(/<\/script>/gi, '<\\/script>')}</script>`;

      if (html.includes('</head>')) {
        html = html.replace('</head>', `${styleTag}\n${bridgeScript}\n</head>`);
      } else {
        html = `${styleTag}\n${bridgeScript}\n${html}`;
      }

      if (html.includes('</body>')) {
        html = html.replace('</body>', `${scriptTag}\n</body>`);
      } else {
        html = `${html}\n${scriptTag}`;
      }

      return {
        html,
        bundleJs,
        entryFile,
        mode: 'bundled_web_app',
        compileError: null,
        fileCount: files.length,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const errorHtml = buildFallbackHarnessHtml({
        projectName: project.name,
        category: project.category,
        files,
        bridgeScript,
        compileError: msg,
      });
      return {
        html: errorHtml,
        bundleJs: '',
        entryFile,
        mode: 'module_harness',
        compileError: msg,
        fileCount: files.length,
      };
    } finally {
      await fs.rm(buildDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  // Fallback for backend-only / SQL / Android-only projects (honestly inspect generated files)
  return {
    html: buildFallbackHarnessHtml({
      projectName: project.name,
      category: project.category,
      files,
      bridgeScript,
      compileError: null,
    }),
    bundleJs: '',
    entryFile: null,
    mode: 'module_harness',
    compileError: null,
    fileCount: files.length,
  };
}

function buildFallbackHarnessHtml(params: {
  projectName: string;
  category: string;
  files: Array<{ filePath: string; language: string; content: string }>;
  bridgeScript: string;
  compileError: string | null;
}): string {
  const fileCards = params.files
    .slice(0, 12)
    .map(
      (f) => `
      <div class="file-card">
        <div class="file-head">
          <span class="file-path">${escapeHtmlText(f.filePath)}</span>
          <span class="file-lang">${escapeHtmlText(f.language)}</span>
        </div>
        <pre class="file-body">${escapeHtmlText(f.content.slice(0, 1200))}${f.content.length > 1200 ? '\n// ...' : ''}</pre>
      </div>`,
    )
    .join('\n');

  const errorBanner = params.compileError
    ? `<div class="err-box"><strong>Bundle Diagnostic:</strong><pre>${escapeHtmlText(params.compileError)}</pre></div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtmlText(params.projectName)} — Module Inspector</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; background:#040605; color:#f4f6f5; font-family: system-ui, -apple-system, sans-serif; padding:24px; }
  .wrap { max-width:960px; margin:0 auto; }
  .header { border:1px solid rgba(16,185,129,0.3); background:rgba(16,185,129,0.06); border-radius:16px; padding:20px; margin-bottom:20px; }
  h1 { margin:0 0 6px; font-size:20px; color:#f4f6f5; }
  .sub { font-size:13px; color:#a1aba6; margin:0; }
  .err-box { border:1px solid rgba(239,68,68,0.35); background:rgba(127,29,29,0.25); border-radius:12px; padding:14px; margin-bottom:16px; color:#fecaca; font-size:12px; }
  .err-box pre { margin:6px 0 0; white-space:pre-wrap; font-family:ui-monospace,monospace; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:14px; }
  .file-card { border:1px solid rgba(255,255,255,0.08); background:#0b0e0d; border-radius:14px; overflow:hidden; }
  .file-head { padding:10px 14px; border-bottom:1px solid rgba(255,255,255,0.08); display:flex; justify-content:space-between; font-size:12px; font-family:ui-monospace,monospace; }
  .file-path { color:#10b981; font-weight:600; }
  .file-lang { color:#717b76; }
  .file-body { margin:0; padding:12px 14px; font-size:11px; line-height:1.5; color:#cbd5d0; overflow:auto; max-height:240px; font-family:ui-monospace,monospace; }
</style>
${params.bridgeScript}
</head>
<body>
  <div class="wrap">
    <div class="header">
      <h1>${escapeHtmlText(params.projectName)} · ${escapeHtmlText(params.category)}</h1>
      <p class="sub">Module Runtime Inspector (${params.files.length} generated artifacts). ${params.compileError ? 'Browser bundle compilation diagnostic shown below.' : 'Add public/index.html or src/app.tsx for interactive browser UI preview.'}</p>
    </div>
    ${errorBanner}
    <div class="grid">${fileCards}</div>
  </div>
</body>
</html>`;
}
