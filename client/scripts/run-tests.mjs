#!/usr/bin/env node
/**
 * Parallel runner for Buyo's standalone tsx regression & security test suites.
 * Executes suites concurrently (up to CPU count) while preserving clean per-suite reporting.
 */
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const SUITES = [
  'src/lib/api.test.ts',
  'src/lib/swUpdate.test.ts',
  'src/services/vault.test.ts',
  'src/services/productionAudit.test.ts',
  'src/services/backupService.test.ts',
  'src/services/security-verification.test.ts',
  'src/services/writingToolsService.test.ts',
  'src/services/liveTextService.test.ts',
  'src/services/ocrBenchmark.test.ts',
  'src/services/motionGuardian.test.ts',
  'src/services/apiKeyHealth.test.ts',
  'src/services/releaseQa.test.ts',
  'src/services/nineDefectRegression.test.ts',
  'src/services/fiveDefectMotionRegression.test.ts',
  'src/services/poParser.test.ts',
  'src/components/notes/image-editor/richTextHelpers.test.ts',
  'src/components/notes/quick-note/noteRichEntities.test.ts',
  'src/components/notes/quick-note/noteMarkdown.test.ts',
  'src/components/notes/quick-note/noteBackgrounds.test.ts',
  'src/components/notes/quick-note/checklistSpacePreservation.test.ts',
  'src/hooks/useAnchoredPopover.test.ts',
  'src/features/workspace/components/TodayFocusStrip.test.ts',
  'src/services/storage/dbMigration.test.ts',
];

const CLIENT_DIR = path.resolve(import.meta.dirname, '..');
const TSX_CLI = path.join(CLIENT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const CONCURRENCY = Math.max(2, Math.min(os.cpus().length, 6));

function runSuite(suite) {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(process.execPath, [TSX_CLI, suite], {
      cwd: CLIENT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('close', (code) => {
      resolve({
        suite,
        code: code ?? 1,
        ms: Date.now() - start,
        stdout,
        stderr,
      });
    });
  });
}

async function main() {
  const startedAt = Date.now();
  const queue = [...SUITES];
  const results = [];

  const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    while (queue.length > 0) {
      const suite = queue.shift();
      if (!suite) break;
      const res = await runSuite(suite);
      results.push(res);
      const badge = res.code === 0 ? 'PASS' : 'FAIL';
      console.log(`[${badge}] ${res.suite} (${res.ms}ms)`);
      if (res.code !== 0) {
        if (res.stdout.trim()) console.error(res.stdout);
        if (res.stderr.trim()) console.error(res.stderr);
      }
    }
  });

  await Promise.all(workers);
  const failed = results.filter((r) => r.code !== 0);
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
  console.log(`\nCompleted ${results.length} suites in ${elapsed}s (concurrency=${CONCURRENCY}): ${results.length - failed.length} passed, ${failed.length} failed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
