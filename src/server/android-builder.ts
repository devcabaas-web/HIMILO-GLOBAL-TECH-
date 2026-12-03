import crypto from 'node:crypto';
import JSZip from 'jszip';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  buildArtifacts,
  developmentLogs,
  projectFiles,
  projects,
  systemIntegrations,
} from '../db/schema.ts';
import { sanitizeRelativeFilePath } from '../shared/pipeline.ts';
import { decryptSecret } from './crypto.ts';

export interface AndroidBuildInfraStatus {
  githubConfigured: boolean;
  repoConfigured: string | null;
  connectedAccount: string | null;
  authSource: 'env_token' | 'oauth' | 'none';
  oauthClientConfigured: boolean;
  missingRequirements: string[];
}

export async function resolveGitHubCredentials(
  projectRepoOverride?: string | null,
): Promise<{
  token: string | null;
  repo: string | null;
  accountLogin: string | null;
  authSource: 'env_token' | 'oauth' | 'none';
}> {
  const envToken = process.env.GITHUB_ANDROID_TOKEN?.trim() || null;
  const envRepo = process.env.GITHUB_ANDROID_REPO?.trim() || null;

  const [oauthRow] = await db
    .select()
    .from(systemIntegrations)
    .where(eq(systemIntegrations.provider, 'github'));

  let oauthToken: string | null = null;
  if (oauthRow?.encryptedAccessToken) {
    try {
      oauthToken = decryptSecret(oauthRow.encryptedAccessToken);
    } catch {
      oauthToken = null;
    }
  }

  const token = envToken || oauthToken;
  const repo =
    projectRepoOverride?.trim() ||
    envRepo ||
    oauthRow?.configuredRepo?.trim() ||
    null;

  return {
    token,
    repo,
    accountLogin: oauthRow?.accountLogin ?? null,
    authSource: envToken ? 'env_token' : oauthToken ? 'oauth' : 'none',
  };
}

export async function getAndroidBuildInfraStatus(
  projectRepoOverride?: string | null,
): Promise<AndroidBuildInfraStatus> {
  const creds = await resolveGitHubCredentials(projectRepoOverride);
  const oauthClientConfigured = Boolean(
    process.env.GITHUB_OAUTH_CLIENT_ID?.trim() &&
      process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim(),
  );

  const missingRequirements: string[] = [];
  if (!creds.token) {
    missingRequirements.push(
      'GitHub authorization missing: configure GITHUB_ANDROID_TOKEN in Secrets or connect GitHub via OAuth (requires GITHUB_OAUTH_CLIENT_ID & GITHUB_OAUTH_CLIENT_SECRET).',
    );
  }
  if (!creds.repo || !creds.repo.includes('/')) {
    missingRequirements.push(
      'GitHub target repository (owner/repo) is not set via GITHUB_ANDROID_REPO, connected repo creation, or Project Android Settings.',
    );
  }

  return {
    githubConfigured: missingRequirements.length === 0,
    repoConfigured: creds.repo,
    connectedAccount: creds.accountLogin,
    authSource: creds.authSource,
    oauthClientConfigured,
    missingRequirements,
  };
}

export async function createGitHubAndroidRepo(repoName: string) {
  const creds = await resolveGitHubCredentials();
  if (!creds.token) {
    throw new Error(
      'No authorized GitHub token is configured. Connect GitHub or set GITHUB_ANDROID_TOKEN.',
    );
  }

  const cleanRepoName =
    repoName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-|-$/g, '') || 'himilo-android-builds';

  const resp = await fetch('https://api.github.com/user/repos', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creds.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'himilo-ai-dev-center',
    },
    body: JSON.stringify({
      name: cleanRepoName,
      private: true,
      auto_init: true,
      description: 'Automated Android APK/AAB build runner for HIMILO AI DEVELOPMENT CENTER',
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`GitHub repository creation failed (${resp.status}): ${errText.slice(0, 250)}`);
  }

  const created = (await resp.json()) as {
    full_name: string;
    html_url: string;
    owner?: { login?: string };
  };

  const [existing] = await db
    .select()
    .from(systemIntegrations)
    .where(eq(systemIntegrations.provider, 'github'));

  if (existing) {
    await db
      .update(systemIntegrations)
      .set({
        configuredRepo: created.full_name,
        accountLogin: created.owner?.login || existing.accountLogin,
        updatedAt: new Date(),
      })
      .where(eq(systemIntegrations.id, existing.id));
  } else {
    await db.insert(systemIntegrations).values({
      provider: 'github',
      accountLogin: created.owner?.login || null,
      configuredRepo: created.full_name,
    });
  }

  return {
    fullName: created.full_name,
    url: created.html_url,
  };
}

export function generateAndroidScaffoldFiles(options: {
  projectName: string;
  packageName: string;
  minSdk: number;
  targetSdk: number;
}): Array<{ filePath: string; language: string; content: string }> {
  const safeName = options.projectName.replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'HimiloApp';
  const pkg = options.packageName || 'com.devcabaas.himiloapp';
  const pkgPath = pkg.replace(/\./g, '/');

  return [
    {
      filePath: 'android/settings.gradle.kts',
      language: 'kotlin',
      content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "${safeName}"
include(":app")
`,
    },
    {
      filePath: 'android/build.gradle.kts',
      language: 'kotlin',
      content: `plugins {
    id("com.android.application") version "8.7.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
}
`,
    },
    {
      filePath: 'android/app/build.gradle.kts',
      language: 'kotlin',
      content: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "${pkg}"
    compileSdk = ${options.targetSdk}

    defaultConfig {
        applicationId = "${pkg}"
        minSdk = ${options.minSdk}
        targetSdk = ${options.targetSdk}
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation(platform("androidx.compose:compose-bom:2024.11.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
}
`,
    },
    {
      filePath: 'android/app/src/main/AndroidManifest.xml',
      language: 'xml',
      content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <application
        android:allowBackup="false"
        android:label="${safeName}"
        android:supportsRtl="true"
        android:theme="@android:style/Theme.Material.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`,
    },
    {
      filePath: `android/app/src/main/java/${pkgPath}/MainActivity.kt`,
      language: 'kotlin',
      content: `package ${pkg}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            Surface(
                modifier = Modifier.fillMaxSize(),
                color = Color(0xFF050706)
            ) {
                Column(modifier = Modifier.padding(24.dp)) {
                    Text(
                        text = "${safeName}",
                        style = MaterialTheme.typography.headlineMedium,
                        color = Color(0xFF10B981)
                    )
                    Spacer(modifier = Modifier.height(12.dp))
                    Text(
                        text = "Built with HIMILO AI DEVELOPMENT CENTER",
                        style = MaterialTheme.typography.bodyMedium,
                        color = Color(0xFFE4E4E7)
                    )
                }
            }
        }
    }
}
`,
    },
    {
      filePath: '.github/workflows/android-build.yml',
      language: 'yaml',
      content: `name: Himilo Android APK & AAB Build

on:
  workflow_dispatch:
    inputs:
      build_type:
        description: 'Build target (apk or aab)'
        required: true
        default: 'apk'

jobs:
  build-android:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          java-version: '17'
          distribution: 'temurin'
      - name: Setup Gradle
        uses: gradle/actions/setup-gradle@v4
      - name: Build Debug APK
        working-directory: android
        run: ./gradlew assembleDebug
      - name: Build Release AAB
        working-directory: android
        run: ./gradlew bundleRelease
      - name: Upload APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: app-debug-apk
          path: android/app/build/outputs/apk/debug/*.apk
      - name: Upload AAB Artifact
        uses: actions/upload-artifact@v4
        with:
          name: app-release-aab
          path: android/app/build/outputs/bundle/release/*.aab
`,
    },
  ];
}

export async function prepareAndTriggerAndroidBuild(
  projectId: number,
  buildFormat: 'apk' | 'aab',
) {
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project) throw new Error('Project not found.');

  const cfg = project.androidConfig ?? {};
  const packageName =
    cfg.packageName ||
    `com.devcabaas.${project.name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'app'}`;
  const minSdk = cfg.minSdk ?? 26;
  const targetSdk = cfg.targetSdk ?? 35;

  const androidFiles = generateAndroidScaffoldFiles({
    projectName: project.name,
    packageName,
    minSdk,
    targetSdk,
  });

  // Upsert generated Android Gradle files into project_files
  const existingFiles = await db
    .select()
    .from(projectFiles)
    .where(eq(projectFiles.projectId, projectId));

  for (const af of androidFiles) {
    const safePath = sanitizeRelativeFilePath(af.filePath);
    const match = existingFiles.find((ef) => ef.filePath === safePath);
    if (match) {
      await db
        .update(projectFiles)
        .set({
          content: af.content,
          language: af.language,
          generatedByAgent: 'android_build',
          version: match.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(projectFiles.id, match.id));
    } else {
      await db.insert(projectFiles).values({
        projectId,
        filePath: safePath,
        language: af.language,
        content: af.content,
        generatedByAgent: 'android_build',
      });
    }
  }

  // Create real downloadable Android project ZIP artifact
  const zip = new JSZip();
  for (const af of androidFiles) {
    zip.file(af.filePath, af.content);
  }
  const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });
  const checksum = crypto.createHash('sha256').update(zipBuffer).digest('hex');

  await db.insert(buildArtifacts).values({
    projectId,
    artifactType: 'android_project_zip',
    label: `${project.name} Android Gradle Project (.zip)`,
    status: 'ready',
    fileSizeBytes: zipBuffer.byteLength,
    checksumSha256: checksum,
    notes: `Configured for ${packageName} (minSdk ${minSdk}, targetSdk ${targetSdk}) with GitHub Actions workflow.`,
  });

  const infra = await getAndroidBuildInfraStatus(cfg.githubRepo);
  const creds = await resolveGitHubCredentials(cfg.githubRepo);
  if (!infra.githubConfigured || !creds.token) {
    await db.insert(buildArtifacts).values({
      projectId,
      artifactType: buildFormat === 'aab' ? 'android_aab' : 'android_apk',
      label: `${project.name} Cloud ${buildFormat.toUpperCase()} Build`,
      status: 'not_configured',
      notes: infra.missingRequirements.join(' '),
    });

    await db.insert(developmentLogs).values({
      projectId,
      agentCode: 'android_build',
      level: 'warn',
      stage: 'Android Build Center',
      message: `Android Gradle files generated, but cloud ${buildFormat.toUpperCase()} compilation is not configured.`,
      details: infra.missingRequirements.join(' '),
    });

    return {
      gradleGenerated: true,
      cloudBuildTriggered: false,
      infra,
    };
  }

  // Real GitHub Actions workflow_dispatch trigger
  const [owner, repo] = (infra.repoConfigured || '').split('/');
  const workflowFile = cfg.workflowFile || 'android-build.yml';
  const token = creds.token;

  const dispatchRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'himilo-ai-dev-center',
      },
      body: JSON.stringify({
        ref: 'main',
        inputs: { build_type: buildFormat },
      }),
      signal: AbortSignal.timeout(15000),
    },
  );

  if (!dispatchRes.ok) {
    const errText = await dispatchRes.text();
    await db.insert(buildArtifacts).values({
      projectId,
      artifactType: buildFormat === 'aab' ? 'android_aab' : 'android_apk',
      label: `${project.name} Cloud ${buildFormat.toUpperCase()} Build`,
      status: 'failed',
      notes: `GitHub Actions dispatch failed (${dispatchRes.status}): ${errText.slice(0, 300)}`,
    });
    throw new Error(`GitHub Actions dispatch failed (${dispatchRes.status}).`);
  }

  const runUrl = `https://github.com/${owner}/${repo}/actions/workflows/${workflowFile}`;
  await db.insert(buildArtifacts).values({
    projectId,
    artifactType: buildFormat === 'aab' ? 'android_aab' : 'android_apk',
    label: `${project.name} Cloud ${buildFormat.toUpperCase()} Build`,
    status: 'pending_ci',
    externalRunUrl: runUrl,
    notes: `Dispatched ${buildFormat.toUpperCase()} build workflow on ${owner}/${repo}.`,
  });

  await db.insert(developmentLogs).values({
    projectId,
    agentCode: 'android_build',
    level: 'success',
    stage: 'Android Build Center',
    message: `Triggered GitHub Actions ${buildFormat.toUpperCase()} build on ${owner}/${repo}.`,
    details: runUrl,
  });

  return {
    gradleGenerated: true,
    cloudBuildTriggered: true,
    runUrl,
    infra,
  };
}

export interface GitHubWorkflowRunSummary {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
  runNumber: number;
  artifacts: Array<{
    id: number;
    name: string;
    sizeInBytes: number;
    expired: boolean;
    createdAt: string;
  }>;
}

export async function listAndroidWorkflowRuns(
  projectId: number,
): Promise<{ configured: boolean; repo: string | null; runs: GitHubWorkflowRunSummary[]; error?: string }> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  const cfg = project?.androidConfig ?? {};
  const infra = await getAndroidBuildInfraStatus(cfg.githubRepo);
  const creds = await resolveGitHubCredentials(cfg.githubRepo);

  if (!infra.githubConfigured || !creds.token || !infra.repoConfigured) {
    return {
      configured: false,
      repo: infra.repoConfigured,
      runs: [],
    };
  }

  const [owner, repo] = infra.repoConfigured.split('/');
  const runsRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs?per_page=8`,
    {
      headers: {
        Authorization: `Bearer ${creds.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'himilo-ai-dev-center',
      },
      signal: AbortSignal.timeout(12000),
    },
  );

  if (!runsRes.ok) {
    const errText = await runsRes.text();
    return {
      configured: true,
      repo: infra.repoConfigured,
      runs: [],
      error: `GitHub API returned ${runsRes.status}: ${errText.slice(0, 180)}`,
    };
  }

  const runsPayload = (await runsRes.json()) as {
    workflow_runs?: Array<{
      id: number;
      name?: string;
      status?: string;
      conclusion?: string | null;
      html_url?: string;
      created_at?: string;
      updated_at?: string;
      run_number?: number;
    }>;
  };

  const runsList = runsPayload.workflow_runs ?? [];
  const enriched: GitHubWorkflowRunSummary[] = await Promise.all(
    runsList.slice(0, 6).map(async (run) => {
      let artifacts: GitHubWorkflowRunSummary['artifacts'] = [];
      try {
        const artRes = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs/${run.id}/artifacts`,
          {
            headers: {
              Authorization: `Bearer ${creds.token}`,
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': '2022-11-28',
              'User-Agent': 'himilo-ai-dev-center',
            },
            signal: AbortSignal.timeout(10000),
          },
        );
        if (artRes.ok) {
          const artData = (await artRes.json()) as {
            artifacts?: Array<{
              id: number;
              name: string;
              size_in_bytes: number;
              expired: boolean;
              created_at: string;
            }>;
          };
          artifacts = (artData.artifacts ?? []).map((a) => ({
            id: a.id,
            name: a.name,
            sizeInBytes: a.size_in_bytes,
            expired: a.expired,
            createdAt: a.created_at,
          }));
        }
      } catch {
        artifacts = [];
      }

      return {
        id: run.id,
        name: run.name || 'Android CI Workflow',
        status: run.status || 'unknown',
        conclusion: run.conclusion ?? null,
        htmlUrl: run.html_url || '',
        createdAt: run.created_at || '',
        updatedAt: run.updated_at || '',
        runNumber: run.run_number || 0,
        artifacts,
      };
    }),
  );

  return {
    configured: true,
    repo: infra.repoConfigured,
    runs: enriched,
  };
}

export async function downloadGitHubArtifactZip(
  projectId: number,
  artifactId: number,
): Promise<{ buffer: Buffer; filename: string }> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  const creds = await resolveGitHubCredentials(project?.androidConfig?.githubRepo);
  if (!creds.token || !creds.repo || !creds.repo.includes('/')) {
    throw new Error('GitHub credentials or target repository are not configured.');
  }

  const [owner, repo] = creds.repo.split('/');
  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/artifacts/${Number(artifactId)}/zip`,
    {
      headers: {
        Authorization: `Bearer ${creds.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'himilo-ai-dev-center',
      },
      signal: AbortSignal.timeout(30000),
    },
  );

  if (!res.ok) {
    throw new Error(`Failed to download artifact from GitHub (${res.status}).`);
  }

  const arrayBuf = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuf),
    filename: `himilo-android-artifact-${artifactId}.zip`,
  };
}

export async function syncProjectFilesToGitHub(
  projectId: number,
): Promise<{ syncedCount: number; repo: string; failedFiles: string[] }> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!project) throw new Error('Project not found.');

  const creds = await resolveGitHubCredentials(project.androidConfig?.githubRepo);
  if (!creds.token || !creds.repo || !creds.repo.includes('/')) {
    throw new Error(
      'GitHub repository and token must be configured in Settings or Android Build Center before syncing source code.',
    );
  }

  const files = await db
    .select()
    .from(projectFiles)
    .where(eq(projectFiles.projectId, projectId));

  if (files.length === 0) {
    throw new Error('No source files to sync to GitHub.');
  }

  const [owner, repo] = creds.repo.split('/');
  let syncedCount = 0;
  const failedFiles: string[] = [];

  for (const file of files) {
    const cleanPath = sanitizeRelativeFilePath(file.filePath);
    const apiPath = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${cleanPath.split('/').map(encodeURIComponent).join('/')}`;

    try {
      let existingSha: string | undefined;
      const getRes = await fetch(apiPath, {
        headers: {
          Authorization: `Bearer ${creds.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'himilo-ai-dev-center',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (getRes.ok) {
        const meta = (await getRes.json()) as { sha?: string };
        existingSha = meta.sha;
      }

      const putRes = await fetch(apiPath, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${creds.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'himilo-ai-dev-center',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: `Sync ${cleanPath} from HIMILO AI DEVELOPMENT CENTER`,
          content: Buffer.from(file.content, 'utf8').toString('base64'),
          ...(existingSha ? { sha: existingSha } : {}),
        }),
        signal: AbortSignal.timeout(12000),
      });

      if (putRes.ok) {
        syncedCount += 1;
      } else {
        failedFiles.push(`${cleanPath} (${putRes.status})`);
      }
    } catch {
      failedFiles.push(cleanPath);
    }
  }

  await db.insert(developmentLogs).values({
    projectId,
    agentCode: 'project_manager',
    level: failedFiles.length === 0 ? 'success' : 'warn',
    stage: 'GitHub Sync',
    message: `Synced ${syncedCount}/${files.length} source files to ${creds.repo}.`,
    details: failedFiles.length > 0 ? `Failed: ${failedFiles.join(', ')}` : null,
  });

  return { syncedCount, repo: creds.repo, failedFiles };
}

