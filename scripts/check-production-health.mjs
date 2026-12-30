#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import path from 'node:path';

export const DEFAULT_FRONTEND_URL = 'https://buyo-studio.vercel.app/';
export const DEFAULT_RENDER_HEALTH_URL = 'https://fm-workspace-2.onrender.com/health';

function checkedUrl(value, fallback) {
  const url = new URL(value?.trim() || fallback);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Health probes require HTTPS URLs without credentials');
  return url;
}

export function getHealthTargets(env = process.env) {
  const frontend = checkedUrl(env.FRONTEND_URL, DEFAULT_FRONTEND_URL);
  return [
    { name: 'Production frontend', url: frontend.href, validate: async (res) => {
      const contentType = res.headers.get('content-type') || '';
      const html = res.status === 200 && contentType.includes('text/html') ? await res.text() : '';
      return /<title[^>]*>[^<]*\bBuyo\b/i.test(html) && /id=["']root["']/i.test(html);
    } },
    { name: 'Vercel API', url: checkedUrl(env.VERCEL_HEALTH_URL, new URL('/api/health', frontend).href).href, validate: validateApi('Vercel') },
    { name: 'Render API', url: checkedUrl(env.BACKEND_HEALTH_URL, DEFAULT_RENDER_HEALTH_URL).href, validate: validateApi('Render') },
  ];
}

function validateApi(platform) {
  return async (res) => {
    if (res.status !== 200) return false;
    const data = await res.json();
    return data?.success === true && data?.status === 'ok' &&
      data?.mode === 'local-first-stateless' && data?.service === `Buyo Backend Proxy (${platform})`;
  };
}

export async function checkTarget(target, {
  fetchImpl = fetch, attempts = 5, timeoutMs = 30_000,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  retryDelayMs = 15_000,
} = {}) {
  let lastReason = 'unavailable';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetchImpl(target.url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
      try {
        if (await target.validate(res)) return { name: target.name, ok: true, attempts: attempt, status: res.status };
        lastReason = `HTTP ${res.status} or invalid service response`;
      } finally {
        if (res.body && !res.bodyUsed) await res.body.cancel().catch(() => {});
      }
    } catch {
      lastReason = 'network, timeout or invalid response';
    }
    if (attempt !== attempts) await wait(retryDelayMs);
  }
  return { name: target.name, ok: false, attempts, reason: lastReason };
}

export async function checkProductionHealth(env = process.env, options = {}) {
  return Promise.all(getHealthTargets(env).map((target) => checkTarget(target, options)));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const results = await checkProductionHealth();
    for (const result of results) {
      console.log(`[${result.ok ? 'PASS' : 'FAIL'}] ${result.name}: ${result.ok ? 'HTTP ' + result.status : result.reason} (attempts: ${result.attempts})`);
    }
    if (!results.every((result) => result.ok)) process.exitCode = 1;
  } catch (error) {
    console.error('Production health check configuration invalid:', error.message);
    process.exitCode = 1;
  }
}
