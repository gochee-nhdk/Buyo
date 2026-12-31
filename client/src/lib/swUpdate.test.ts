import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUILD_ID_PLACEHOLDER,
  createThrottledUpdateChecker,
  decideControllerChangeAction,
  decideWaitingWorkerAction,
  isNewerBuildAvailable,
  normalizeBuildId,
} from './swUpdate';

async function run() {
  // 1. normalizeBuildId ignores empty/placeholder values
  assert.equal(normalizeBuildId(null), null);
  assert.equal(normalizeBuildId(''), null);
  assert.equal(normalizeBuildId(BUILD_ID_PLACEHOLDER), null);
  assert.equal(normalizeBuildId('  a1b2c3d4e5f6  '), 'a1b2c3d4e5f6');

  // 2. Manual reload already loaded V2 via Network-First navigation; waiting SW is also V2 -> silent activate, NO popup
  assert.equal(
    decideWaitingWorkerAction('build-v2-1234', 'build-v2-1234'),
    'activate-silently',
    'Same-build waiting SW after manual reload must activate silently without showing a false update popup'
  );

  // 3. Proactive background check while user is still on V1 detects waiting SW V2 -> show update popup BEFORE reload
  assert.equal(
    decideWaitingWorkerAction('build-v1-0000', 'build-v2-1234'),
    'prompt-update',
    'Newer waiting SW while running older build must prompt user to reload'
  );

  // 4. Legacy HTML without fm-build-id meta tag or legacy SW without GET_BUILD_ID -> safe fallback prompt
  assert.equal(decideWaitingWorkerAction(null, 'build-v2-1234'), 'prompt-update');
  assert.equal(decideWaitingWorkerAction('build-v1-0000', null), 'prompt-update');

  // 5. controllerchange behavior across all 3 scenarios
  // 5a. User explicitly clicked "Tải lại" -> reload immediately
  assert.equal(
    decideControllerChangeAction(true, 'build-v1-0000', 'build-v2-1234'),
    'reload'
  );
  // 5b. Silent background takeover for same-build tab -> NEVER double-reload
  assert.equal(
    decideControllerChangeAction(false, 'build-v2-1234', 'build-v2-1234'),
    'ignore'
  );
  // 5c. Second open tab still on V1 when another tab activated V2 -> prompt instead of wiping unsaved edits
  assert.equal(
    decideControllerChangeAction(false, 'build-v1-0000', 'build-v2-1234'),
    'prompt-reload'
  );

  // 6. Throttled proactive update checker prevents spam on rapid focus/visibility switches
  let now = 100_000;
  let calls = 0;
  const check = createThrottledUpdateChecker(
    async () => {
      calls += 1;
    },
    30_000,
    () => now
  );
  assert.equal(await check(), true);
  assert.equal(calls, 1);
  // Within 30s cooldown -> skipped
  now += 5_000;
  assert.equal(await check(), false);
  assert.equal(calls, 1);
  // Forced check (e.g. online event) bypasses cooldown
  assert.equal(await check(true), true);
  assert.equal(calls, 2);
  // After cooldown expires -> allowed again
  now += 31_000;
  assert.equal(await check(), true);
  assert.equal(calls, 3);

  // 7. Static contract verification: index.html, sw.js, and vite.config.ts stay synchronized on __BUILD_ID__
  const clientRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
  const indexHtml = fs.readFileSync(path.join(clientRoot, 'index.html'), 'utf8');
  const swJs = fs.readFileSync(path.join(clientRoot, 'public', 'sw.js'), 'utf8');
  const viteConfig = fs.readFileSync(path.join(clientRoot, 'vite.config.ts'), 'utf8');

  assert.match(indexHtml, /<meta\s+name="fm-build-id"\s+content="__BUILD_ID__"\s*\/?>/);
  assert.match(swJs, /GET_BUILD_ID/);
  assert.match(swJs, /SKIP_WAITING/);
  assert.match(swJs, /\/version\.json/);
  assert.match(viteConfig, /rawIndex\.replace\(\/__BUILD_ID__\/g,\s*buildId\)/);
  assert.match(viteConfig, /rawSw\.replace\(\/__BUILD_ID__\/g,\s*buildId\)/);
  assert.match(viteConfig, /version\.json/);

  // 8. Fast remote build comparison via /version.json
  assert.equal(isNewerBuildAvailable('build-v1', 'build-v2'), true);
  assert.equal(isNewerBuildAvailable('build-v2', 'build-v2'), false);
  assert.equal(isNewerBuildAvailable('build-v1', null), false);
  assert.equal(isNewerBuildAvailable('build-v1', BUILD_ID_PLACEHOLDER), false);

  // 9. The update-ready toast must rotate from first paint, not only after
  // confirmation; stable unkeyed markup prevents restarting the CSS animation.
  const appSource = fs.readFileSync(path.join(clientRoot, 'src/app/App.tsx'), 'utf8');
  const css = fs.readFileSync(path.join(clientRoot, 'src/index.css'), 'utf8');
  const toastSource = appSource.slice(appSource.indexOf('function UpdateAvailableToast('), appSource.indexOf('function ServiceWorkerUpdater('));
  assert.match(toastSource, /aria-hidden="true"\s+className="apple-continuous-spin w-\[15px\] h-\[15px\] shrink-0"/);
  assert.doesNotMatch(toastSource, /isUpdating\s*\?[^\n]*apple-continuous-spin/);
  assert.doesNotMatch(toastSource, /key=\{isUpdating\}/);
  assert.match(toastSource, /isUpdating \? 'Đang cập nhật Buyo\.\.\.' : 'Bản cập nhật mới'/);
  assert.match(css, /\.apple-continuous-spin\s*\{[^}]*animation:\s*appleContinuousSpin 0\.78s linear infinite !important;[^}]*animation-play-state:\s*running !important;/s);
  assert.match(css, /@keyframes appleContinuousSpin[\s\S]*?rotate\(0deg\)[\s\S]*?rotate\(360deg\)/);

  console.log('✅ swUpdate.test.ts: all Service Worker update lifecycle assertions passed');
}

run().catch((err) => {
  console.error('❌ swUpdate.test.ts failed:', err);
  process.exit(1);
});
