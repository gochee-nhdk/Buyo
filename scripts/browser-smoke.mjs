#!/usr/bin/env node
// Real-browser regression gate against the built, local Buyo app.
// No production account, backup, API key, camera, SMTP or external traffic.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';

const client = path.resolve(import.meta.dirname, '../client');
const socket = net.createServer();
socket.listen(0, '127.0.0.1');
await once(socket, 'listening');
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [
  path.join(client, 'node_modules/vite/bin/vite.js'), 'preview', '--host', '127.0.0.1',
  '--port', String(port), '--strictPort',
], { cwd: client, stdio: 'inherit' });
let browser;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw Error('Local preview server stopped');
    try { if ((await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok) return; } catch { /* warming */ }
    await sleep(250);
  }
  throw Error('Local preview did not become healthy');
}

async function openApp(size, touch, keyboard = false) {
  const context = await browser.newContext({
    viewport: size, isMobile: touch, hasTouch: touch, deviceScaleFactor: 1,
    reducedMotion: 'no-preference', serviceWorkers: 'block',
  });
  await context.route('**/*', route => {
    const url = route.request().url();
    return url.startsWith(origin + '/') || /^(data:|blob:)/.test(url) ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  await page.addInitScript(({ size, keyboard }) => {
    localStorage.setItem('fm-ui-preferences', JSON.stringify({ state: {
      theme: 'light', lowPowerMode: false, lowPowerModeUserSet: true,
      respectSystemReducedMotion: false, exportExcelIncludePasswords: false,
    }, version: 0 }));
    if (keyboard) {
      // Simulate visualViewport geometry only (not a physical mobile keyboard).
      const vv = new EventTarget();
      Object.assign(vv, { offsetTop: 0, offsetLeft: 0, width: size.width, height: size.height, scale: 1 });
      Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => vv });
      window.qaViewport = (height, top = 0, scale = 1) => {
        Object.assign(vv, { height, offsetTop: top, scale });
        vv.dispatchEvent(new Event('resize'));
      };
    }
  }, { size, keyboard });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const start = performance.now();
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  const button = page.locator('[data-theme-toggle]');
  await button.waitFor({ timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('main') && document.querySelector('[data-theme-toggle]'));
  console.log(`${size.width}×${size.height}: local app shell interactive in ${Math.round(performance.now() - start)} ms (informational)`);
  return { context, page, button, errors };
}

async function checkTheme(name, size, touch) {
  const { context, page, button, errors } = await openApp(size, touch);
  try {
    await page.evaluate(() => {
      const root = document.documentElement;
      window.irisTrace = [];
      window.gestureTrace = [];
      for (const type of ['pointerdown', 'pointerup', 'click']) document.addEventListener(type, e => window.gestureTrace.push({ type, target: e.target?.tagName, capturing: root.dataset.themeCapturing, dir: root.dataset.themeTransition }), true);
      const observer = new MutationObserver(() => {
        const el = document.querySelector('[data-theme-toggle]');
        const rect = el?.getBoundingClientRect();
        const dir = root.dataset.themeTransition;
        if (dir && root.dataset.themeLive === 'true' && !root.dataset.themeCapturing && rect) {
          window.irisTrace.push({
            dir, dark: root.classList.contains('dark'), rootName: getComputedStyle(root).viewTransitionName,
            hit: el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)),
            clip: getComputedStyle(root, '::view-transition-old(root)').clipPath,
          });
        }
      });
      observer.observe(root, { attributes: true, attributeFilter: ['data-theme-transition', 'data-theme-live', 'data-theme-capturing'] });
    });
    const position = await button.boundingBox();
    assert(position, 'theme control is visible');
    const x = position.x + position.width / 2, y = position.y + position.height / 2;
    const tap = () => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
    const settled = dark => page.waitForFunction(d => {
      const root = document.documentElement;
      return root.classList.contains('dark') === d && !root.dataset.themeTransition &&
        !root.dataset.themeLive && !document.querySelector('.buyo-theme-iris-lens');
    }, dark, { timeout: 5000 });
    await tap();
    await settled(true);
    await tap();
    await settled(false);
    const observed = await page.evaluate(() => window.irisTrace);
    assert(observed.some(v => v.dir === 'to-dark' && v.dark && v.hit && v.rootName === 'none' && v.clip.startsWith('path(')), `${name}: real dark iris not observed: ${JSON.stringify(observed)}`);
    assert(observed.some(v => v.dir === 'to-light' && !v.dark && v.hit && v.rootName === 'none' && v.clip.startsWith('circle(')), `${name}: real light iris not observed: ${JSON.stringify(observed)}`);
    // Two genuine sequential pointer inputs while the first animation is recent.
    await tap();
    await tap();
    try { await settled(false); } catch (error) { console.error('Rapid click trace', await page.evaluate(() => window.gestureTrace.slice(-12))); throw error; }
    await button.press('Enter');
    await settled(true);
    await button.press('Enter');
    await settled(false);
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1), true, 'viewport horizontal overflow');
    assert.deepEqual(errors, [], `${name}: uncaught browser exception`);
    console.log(`PASS ${name}: native iris, hit testing, two taps, keyboard, cleanup`);
  } finally { await context.close(); }
}

async function checkKeyboard(name, size, visibleHeight) {
  const { context, page, errors } = await openApp(size, true, true);
  try {
    await page.getByRole('button', { name: 'Thêm Tài khoản', exact: true }).first().click({ timeout: 20000 });
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor();
    await dialog.locator('input').first().focus();
    await page.evaluate(height => window.qaViewport(height, 16, 1), visibleHeight);
    await page.waitForFunction(height => {
      const el = [...document.querySelectorAll('[role=dialog]')].at(-1);
      return el && Math.abs(el.getBoundingClientRect().height - height) < 2;
    }, visibleHeight);
    const bounds = await dialog.evaluate(el => {
      const outer = el.getBoundingClientRect();
      const panel = Array.from(el.children).find(c => c.getAttribute('tabindex') === '-1');
      const scroll = Array.from(el.querySelectorAll('div')).find(d => getComputedStyle(d).overflowY === 'auto' && d.scrollHeight > d.clientHeight);
      const last = Array.from(el.querySelectorAll('button')).find(b => b.innerText.trim().toLowerCase() === 'thêm tài khoản');
      if (!panel || !scroll || !last) return null;
      scroll.scrollTop = scroll.scrollHeight;
      const p = panel.getBoundingClientRect(), r = last.getBoundingClientRect();
      const spatial = panel.getAnimations().some(a => a.effect?.getKeyframes?.().some(k => k.transform && k.transform !== 'none'));
      return { outerTop: outer.top, outerBottom: outer.bottom, panelTop: p.top, panelBottom: p.bottom,
        actionTop: r.top, actionBottom: r.bottom, scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight, spatial };
    });
    assert(bounds && bounds.panelTop >= bounds.outerTop - 1 && bounds.panelBottom <= bounds.outerBottom + 1, JSON.stringify(bounds));
    assert(bounds.actionTop >= bounds.outerTop - 1 && bounds.actionBottom <= bounds.outerBottom + 1 && bounds.scrollHeight > bounds.clientHeight, JSON.stringify(bounds));
    assert.equal(bounds.spatial,false,'Keyboard-constrained panel cannot retain the entrance spatial transform');
    await page.evaluate(height => window.qaViewport(height), size.height);
    await page.waitForFunction(height=>{
      const el=[...document.querySelectorAll('[role=dialog]')].at(-1);
      return el&&Math.abs(el.getBoundingClientRect().height-height)<2;
    },size.height);
    const replayed=await dialog.evaluate(el=>{
      const panel=Array.from(el.children).find(c=>c.getAttribute('tabindex')==='-1');
      return panel?.getAnimations().some(a=>a.effect?.getKeyframes?.().some(k=>k.transform&&k.transform!=='none'));
    });
    assert.equal(replayed,false,'Closing keyboard must not replay modal entrance');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(errors, [], `${name}: uncaught browser exception`);
    console.log(`PASS ${name}: account form and final action inside keyboard viewport (simulated)`);
  } finally { await context.close(); }
}

async function checkResponsiveRoutes(name, size, touch) {
  const { context, page, errors } = await openApp(size, touch);
  async function navigate(label, path) {
    if (size.width < 768) {
      await page.getByRole('button', { name: 'Mở menu điều hướng' }).click();
      await page.getByRole('dialog', { name: 'Menu điều hướng' }).getByRole('link', { name: label }).click();
    } else {
      await page.getByRole('navigation', { name: 'Điều hướng chính' }).getByRole('link', { name: label }).click();
    }
    await page.waitForURL(url => url.pathname === path);
  }
  async function assertControlVisible(locator, label) {
    await locator.waitFor({ state: 'visible', timeout: 20000 });
    const usable = await locator.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right <= innerWidth + 1 && r.left >= -1 &&
        document.documentElement.scrollWidth <= innerWidth + 1;
    });
    assert(usable, name + ': clipped or overflowed ' + label);
  }
  try {
    await assertControlVisible(page.getByRole('button', { name: 'Thêm Tài khoản', exact: true }).first(), 'account action');
    await navigate('Quản lý PO', '/purchase-orders');
    await assertControlVisible(page.getByRole('button', { name: 'Tạo đơn PO thủ công' }).first(), 'PO create action');
    await navigate('Cài đặt', '/settings');
    await assertControlVisible(page.getByRole('tab', { name: 'Sao lưu', exact: true }).first(), 'backup tab');
    await navigate('Bàn làm việc', '/');
    await assertControlVisible(page.getByRole('button', { name: 'Thêm Tài khoản', exact: true }).first(), 'return to workspace');
    assert.deepEqual(errors, [], name + ': uncaught browser exception');
    console.log('PASS ' + name + ': workspace / PO / settings navigation and no viewport clipping');
  } finally { await context.close(); }
}

async function checkManualPoSourceAction() {
  const { context, page, errors } = await openApp({ width: 390, height: 844 }, true);
  try {
    await page.goto(origin + '/purchase-orders', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Tạo đơn PO thủ công' }).click({ timeout: 20000 });
    const form = page.getByRole('dialog', { name: 'Tạo đơn PO thủ công' });
    await form.getByRole('textbox', { name: 'Số PO *' }).fill('990001');
    await form.getByRole('textbox', { name: 'Nhà cung cấp *' }).fill('QA NCC');
    await form.getByRole('textbox', { name: 'Mã SKU dòng 1' }).fill('QA0001');
    await form.getByRole('textbox', { name: 'Tên mặt hàng dòng 1' }).fill('Hàng thử');
    await form.getByRole('spinbutton', { name: 'Số lượng dòng 1' }).fill('2');
    await form.getByRole('spinbutton', { name: 'Đơn giá dòng 1' }).fill('12500');
    await form.getByRole('button', { name: 'Tạo đơn PO', exact: true }).click();
    await form.waitFor({ state: 'detached' });
    const detail = page.getByRole('dialog', { name: 'Chi tiết đơn mua hàng 990001' });
    await detail.waitFor();
    assert.equal(await detail.getByRole('button', { name: 'Mở tệp PO gốc' }).count(), 0,
      'Manual PO without a source must not offer a guaranteed-to-fail file action');
    assert.match(await detail.innerText(), /25[.,]000/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('990001', { exact: true }).first().waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS mobile manual PO: total, persistence, no misleading source-file action');
  } finally { await context.close(); }
}

try {
  await waitForServer();
  // Custom executable can be supplied by local QA; CI uses Playwright's pinned Chromium.
  browser = await chromium.launch({ headless: true, ...(process.env.BUYO_CHROMIUM_EXECUTABLE ? {
    executablePath: process.env.BUYO_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  } : {}) });
  await checkTheme('desktop', { width: 1280, height: 800 }, false);
  await checkTheme('phone', { width: 390, height: 844 }, true);
  await checkTheme('landscape', { width: 844, height: 390 }, true);
  await checkKeyboard('phone', { width: 393, height: 852 }, 400);
  await checkKeyboard('tablet', { width: 1194, height: 834 }, 465);
  await checkResponsiveRoutes('desktop', { width: 1440, height: 900 }, false);
  await checkResponsiveRoutes('compact phone', { width: 320, height: 640 }, true);
  await checkResponsiveRoutes('phone landscape', { width: 844, height: 390 }, true);
  await checkManualPoSourceAction();
  console.log('9/9 real-browser entry-point smoke checks PASS (synthetic data only)');
  await browser.close();
  browser = undefined;
  const sidebar = spawn(process.execPath, [path.resolve(import.meta.dirname, 'sidebar-motion-browser.mjs')], {
    env: { ...process.env, BUYO_URL: origin, CHROMIUM_EXECUTABLE_PATH: process.env.BUYO_CHROMIUM_EXECUTABLE || '' },
    stdio: 'inherit',
  });
  const [status] = await once(sidebar, 'exit');
  assert.equal(status, 0, 'desktop/mobile sidebar regression');
  console.log('PASS desktop/mobile sidebar motion, touch and focus regression');
} finally {
  await browser?.close();
  server.kill();
}
