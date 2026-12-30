#!/usr/bin/env node
/**
 * Parallel runner for Buyo's standalone tsx regression & security test suites.
 * Executes suites concurrently (up to CPU count) while preserving clean per-suite reporting.
 */
import { spawn } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const CLIENT_DIR = path.resolve(import.meta.dirname, '..');
const CONCURRENCY = Math.max(2, Math.min(os.availableParallelism?.() ?? os.cpus().length, 6));
const SUITE_TIMEOUT_MS = 120_000;

// Discover all standalone tests so newly added files cannot silently escape CI.
function findSuites(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) return findSuites(target);
    return entry.isFile() && /\.test\.[cm]?[jt]sx?$/.test(entry.name)
      ? [path.relative(CLIENT_DIR, target)] : [];
  });
}
const SUITES = findSuites(path.join(CLIENT_DIR, 'src')).sort();
if (SUITES.length === 0) throw new Error('No standalone tests discovered');

function runSuite(suite) {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(process.execPath, ['--import', 'tsx', suite], {
      cwd: CLIENT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    let settled = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      stderr += '\nTest suite timed out';
      child.kill('SIGKILL');
    }, SUITE_TIMEOUT_MS);
    function finish(code) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ suite, code: timedOut ? 1 : (code ?? 1), ms: Date.now() - start, stdout, stderr });
    }
    child.once('error', (error) => { stderr += '\n' + error.message; finish(1); });
    child.once('close', finish);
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
