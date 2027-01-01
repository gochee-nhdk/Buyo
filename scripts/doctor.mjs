#!/usr/bin/env node
/**
 * Buyo Doctor - single-command quality, security, and bundle-size gate.
 * Usage:
 *   node scripts/doctor.mjs              # Full local check: lint + test + build + leak + bundle budget
 *   node scripts/doctor.mjs --check-only # Post-build check only (for CI after lint/test/build)
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { measureInitialAssets, exceedsKiBBudget } from './initial-assets.mjs';

const ROOT = process.cwd();
const CHECK_ONLY = process.argv.includes('--check-only');

// Bundle budgets (generous enough for current features, strict enough to catch accidental bloat)
const BUDGETS = {
  initialAssetsGzipKb: 330, // declared startup JS + CSS, baseline ~300 KiB
  mainJsGzipKb: 165, // current ~115 KB gzip
  cssGzipKb: 60,     // current ~39.5 KB gzip
  maxChunkGzipKb: 380, // current vendor-excel-style ~323 KB gzip
  deploymentRawMib: 110, // all deployable files, including lazy binaries
  selfHostedOrtRawMib: 46, // the standard SIMD and JSEP runtime pairs only
};

const run = (cmd, label) => {
  console.log(`\n▶ ${label} (${cmd})`);
  execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
};

const walkFiles = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name) && !/\.test\.(ts|js)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
};

const checkUrlKeyLeaks = () => {
  console.log('\n▶ Checking for API key leaks in URL query strings (?key=)...');
  const scanRoots = ['client/src', 'client/api', 'server/src', 'api'].map((p) => path.join(ROOT, p));
  const leaks = [];
  for (const dir of scanRoots) {
    for (const file of walkFiles(dir)) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes('?key=')) {
          leaks.push(`${path.relative(ROOT, file)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
  }
  if (leaks.length > 0) {
    console.error('✗ Found ?key= URL leak(s):');
    leaks.forEach((l) => console.error(`  - ${l}`));
    process.exit(1);
  }
  console.log('✓ Zero ?key= URL leaks detected.');
};

const checkBundleBudgets = () => {
  console.log('\n▶ Checking production bundle size budgets (client/dist/assets)...');
  const assetsDir = path.join(ROOT, 'client', 'dist', 'assets');
  if (!fs.existsSync(assetsDir)) {
    console.error('✗ client/dist/assets not found. Run npm run build:all first.');
    process.exit(1);
  }

  const files = fs.readdirSync(assetsDir).filter((f) => /\.(js|css)$/.test(f));
  const stats = files.map((file) => {
    const raw = fs.readFileSync(path.join(assetsDir, file));
    const gzipBytes = zlib.gzipSync(raw, { level: 6 }).length;
    return {
      file,
      rawKb: +(raw.length / 1024).toFixed(2),
      gzipBytes,
      gzipKb: +(gzipBytes / 1024).toFixed(2),
    };
  });

  stats.sort((a, b) => b.gzipKb - a.gzipKb);
  console.log('  Top 5 assets by gzip size:');
  stats.slice(0, 5).forEach((s) => {
    console.log(`    - ${s.file}: ${s.rawKb} KB raw | ${s.gzipKb} KB gzip`);
  });

  const violations = [];
  try {
    const initial = measureInitialAssets(path.dirname(assetsDir));
    const kb = initial.gzipBytes / 1024;
    console.log(`  Initial JS + CSS (distinct HTML references): ${kb.toFixed(2)} KiB gzip, ${initial.assets.length} assets.`);
    if (exceedsKiBBudget(initial.gzipBytes, BUDGETS.initialAssetsGzipKb)) {
      violations.push(`Initial JS + CSS ${kb.toFixed(2)} KiB gzip > budget ${BUDGETS.initialAssetsGzipKb} KiB`);
    }
  } catch (error) {
    violations.push(`Cannot verify initial asset budget: ${error.message}`);
  }
  const directoryBytes = dir => fs.readdirSync(dir, { withFileTypes: true }).reduce((total, entry) => {
    const file = path.join(dir, entry.name);
    return total + (entry.isDirectory() ? directoryBytes(file) : fs.statSync(file).size);
  }, 0);
  const distDir = path.dirname(assetsDir);
  const deploymentMiB = directoryBytes(distDir) / 1048576;
  console.log(`  Complete deployment: ${deploymentMiB.toFixed(2)} MiB raw (not startup transfer).`);
  if (deploymentMiB > BUDGETS.deploymentRawMib) {
    violations.push(`Deployment ${deploymentMiB.toFixed(2)} MiB > budget ${BUDGETS.deploymentRawMib} MiB`);
  }
  const ortDir = path.join(distDir, 'ocr', 'ort');
  if (!fs.existsSync(ortDir)) {
    violations.push('Self-hosted OCR runtime directory missing');
  } else {
    const ortMiB = directoryBytes(ortDir) / 1048576;
    const expected = ['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm',
      'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'].sort();
    const present = fs.readdirSync(ortDir).sort();
    console.log(`  Self-hosted OCR runtime: ${ortMiB.toFixed(2)} MiB raw, ${present.length} assets.`);
    if (JSON.stringify(present) !== JSON.stringify(expected) || ortMiB > BUDGETS.selfHostedOrtRawMib) {
      violations.push(`Unexpected OCR runtime inventory or >${BUDGETS.selfHostedOrtRawMib} MiB budget; review runtime variant requirements`);
    }
  }
  const mainJs = stats.find((s) => /^index-.*\.js$/.test(s.file));
  const mainCss = stats.find((s) => /^index-.*\.css$/.test(s.file));

  if (mainJs && exceedsKiBBudget(mainJs.gzipBytes, BUDGETS.mainJsGzipKb)) {
    violations.push(`Main JS (${mainJs.file}) is ${mainJs.gzipBytes} bytes gzip > budget ${BUDGETS.mainJsGzipKb} KB`);
  }
  if (mainCss && exceedsKiBBudget(mainCss.gzipBytes, BUDGETS.cssGzipKb)) {
    violations.push(`Main CSS (${mainCss.file}) is ${mainCss.gzipBytes} bytes gzip > budget ${BUDGETS.cssGzipKb} KB`);
  }
  for (const s of stats) {
    if (exceedsKiBBudget(s.gzipBytes, BUDGETS.maxChunkGzipKb)) {
      violations.push(`Chunk ${s.file} is ${s.gzipBytes} bytes gzip > max budget ${BUDGETS.maxChunkGzipKb} KB`);
    }
  }

  if (violations.length > 0) {
    console.error('✗ Bundle budget exceeded:');
    violations.forEach((v) => console.error(`  - ${v}`));
    process.exit(1);
  }
  console.log('✓ All production bundle budgets within limits.');
};

const checkStaticRegressionGuards = () => {
  console.log('\n▶ Running static anti-regression guards (cycles, eval, unsafe window.open)...');
  const violations = [];

  // 1. Guard against circular import regression: autoBackupManager -> dataService
  const autoBackupPath = path.join(ROOT, 'client', 'src', 'services', 'autoBackupManager.ts');
  if (fs.existsSync(autoBackupPath)) {
    const abSrc = fs.readFileSync(autoBackupPath, 'utf8');
    if (/^\s*import\s+[\s\S]*?from\s+['"]\.\/dataService['"]/m.test(abSrc)) {
      violations.push('client/src/services/autoBackupManager.ts must NOT statically import ./dataService (breaks 4 circular import cycles via DI)');
    }
  }

  // 2. Guard against raw eval() / new Function() and hardcoded secret keys across non-test source files
  const HARDCODED_SECRET_RE = /\b(AIzaSy[0-9A-Za-z_-]{20,}|sk-ant-[0-9A-Za-z_-]{20,}|sk-proj-[0-9A-Za-z_-]{20,})\b/;
  const scanRoots = ['client/src', 'client/api', 'server/src', 'api'].map((p) => path.join(ROOT, p));
  for (const dir of scanRoots) {
    for (const file of walkFiles(dir)) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
        if (/\beval\s*\(/.test(line) || /\bnew\s+Function\s*\(/.test(line)) {
          violations.push(`${path.relative(ROOT, file)}:${idx + 1}: disallowed dynamic code execution (${trimmed.slice(0, 80)})`);
        }
        if (HARDCODED_SECRET_RE.test(line)) {
          violations.push(`${path.relative(ROOT, file)}:${idx + 1}: potential hardcoded API key detected`);
        }
      });
    }
  }

  // 3. Guard 2026 Security Baseline: HSTS preload + CSP in vercel.json & TLS >= 1.2 in SMTP routes
  for (const relVercel of ['vercel.json', 'client/vercel.json']) {
    const vercelPath = path.join(ROOT, relVercel);
    if (fs.existsSync(vercelPath)) {
      const vercelCfg = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));
      const rootHeaders = vercelCfg?.headers?.[0]?.headers || [];
      const hsts = rootHeaders.find((h) => h.key === 'Strict-Transport-Security')?.value || '';
      const csp = rootHeaders.find((h) => h.key === 'Content-Security-Policy')?.value || '';
      if (!hsts.includes('preload') || !hsts.includes('includeSubDomains')) {
        violations.push(`${relVercel} Strict-Transport-Security must include includeSubDomains and preload`);
      }
      if (!csp.includes("default-src 'self'") || !csp.includes("frame-ancestors 'none'")) {
        violations.push(`${relVercel} Content-Security-Policy must enforce default-src 'self' and frame-ancestors 'none'`);
      }
      const apiHeaderRule = (vercelCfg?.headers || []).find((rule) => rule.source === '/api/(.*)');
      const apiCache = apiHeaderRule?.headers?.find((h) => h.key === 'Cache-Control')?.value || '';
      if (!apiCache.includes('no-store')) {
        violations.push(`${relVercel} must set Cache-Control: no-store on /api/(.*)`);
      }
    }
  }

  for (const relSmtp of ['server/src/routes/notifications.js', 'client/api/notifications/[action].js']) {
    const smtpFile = path.join(ROOT, relSmtp);
    if (fs.existsSync(smtpFile)) {
      const smtpSrc = fs.readFileSync(smtpFile, 'utf8');
      if (!smtpSrc.includes("minVersion: 'TLSv1.2'") || !smtpSrc.includes('rejectUnauthorized: true')) {
        violations.push(`${relSmtp} must enforce TLS minVersion TLSv1.2 and rejectUnauthorized: true`);
      }
      if (!smtpSrc.includes('requireTLS: !secure') || smtpSrc.includes('requireTLS: !secure && port === 587')) {
        violations.push(`${relSmtp} must enforce requireTLS: !secure unconditionally for all non-465 SMTP ports`);
      }
      if (/ALLOWED_SMTP_PORTS\s*=\s*new Set\(\[[^\]]*\b25\b/.test(smtpSrc)) {
        violations.push(`${relSmtp} must NOT allow cleartext SMTP port 25 in ALLOWED_SMTP_PORTS`);
      }
    }
  }

  // 4. Guard against CodeQL js/insufficient-password-hash & js/incomplete-html-attribute-sanitization regressions
  for (const relAi of ['server/src/routes/ai.js', 'client/api/ai/[action].js']) {
    const aiFile = path.join(ROOT, relAi);
    if (fs.existsSync(aiFile)) {
      const aiSrc = fs.readFileSync(aiFile, 'utf8');
      if (!aiSrc.includes('hkdfSync')) {
        violations.push(`${relAi} must derive API key cache keys with hkdfSync (RFC 5869 HKDF-SHA256, non-blocking & CodeQL-safe)`);
      }
      if (/\bcreateHmac\s*\(|\bcreateHash\s*\(/.test(aiSrc) || aiSrc.includes('TOKEN_HASH_CACHE')) {
        violations.push(`${relAi} must NOT use createHmac/createHash on API keys or retain TOKEN_HASH_CACHE`);
      }
    }
  }

  const sanitizeHtmlFile = path.join(ROOT, 'client', 'src', 'lib', 'sanitizeHtml.ts');
  if (fs.existsSync(sanitizeHtmlFile)) {
    const sanitizeSrc = fs.readFileSync(sanitizeHtmlFile, 'utf8');
    if (!sanitizeSrc.includes('escapeHtmlAttrValue(cleanedStyle)') || sanitizeSrc.includes('`style="${cleanedStyle}"`')) {
      violations.push('client/src/lib/sanitizeHtml.ts must escape style attributes via escapeHtmlAttrValue(cleanedStyle) (CodeQL js/incomplete-html-attribute-sanitization)');
    }
  }

  // 5. Guard against regex HTML stripping in noteHelpers.ts and loose regex host checks in reminderService.tsx
  const noteHelpersFile = path.join(ROOT, 'client', 'src', 'components', 'notes', 'quick-note', 'noteHelpers.ts');
  if (fs.existsSync(noteHelpersFile)) {
    const noteHelpersSrc = fs.readFileSync(noteHelpersFile, 'utf8');
    if (noteHelpersSrc.includes('replace(/<[^>]+>/g')) {
      violations.push('client/src/components/notes/quick-note/noteHelpers.ts must NOT strip HTML via regex (use htmlToPlainText)');
    }
  }

  const reminderSvcFile = path.join(ROOT, 'client', 'src', 'services', 'reminderService.tsx');
  if (fs.existsSync(reminderSvcFile)) {
    const reminderSrc = fs.readFileSync(reminderSvcFile, 'utf8');
    if (!reminderSrc.includes('new URL(candidate).hostname')) {
      violations.push('client/src/services/reminderService.tsx must validate Render hostnames via new URL(...).hostname');
    }
  }

  if (violations.length > 0) {
    console.error('✗ Static anti-regression guard failed:');
    violations.forEach((v) => console.error(`  - ${v}`));
    process.exit(1);
  }
  console.log('✓ All static anti-regression & 2026 security baseline guards passed.');
};

try {
  if (!CHECK_ONLY) {
    run('npm run lint', 'Lint & Typecheck');
    run('npm test', 'Unit & Regression Tests');
    run('npm run build:all', 'Production Build (Server + Client)');
  }
  checkUrlKeyLeaks();
  checkStaticRegressionGuards();
  checkBundleBudgets();
  console.log('\n✓ Buyo Doctor: ALL CHECKS PASSED.');
} catch (err) {
  console.error(`\n✗ Buyo Doctor failed: ${err?.message || err}`);
  process.exit(1);
}
