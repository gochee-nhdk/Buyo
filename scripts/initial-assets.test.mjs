import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { measureInitialAssets, exceedsKiBBudget } from './initial-assets.mjs';

test('initial bundle measurement counts distinct local JS and CSS, not lazy assets or external fonts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buyo-assets-'));
  try {
    fs.mkdirSync(path.join(dir, 'assets'));
    const js = 'console.log("a")';
    const css = 'body{margin:0}';
    fs.writeFileSync(path.join(dir, 'assets', 'index-test.js'), js);
    fs.writeFileSync(path.join(dir, 'assets', 'index-test.css'), css);
    fs.writeFileSync(path.join(dir, 'assets', 'lazy.js'), 'not preloaded');
    fs.writeFileSync(path.join(dir, 'index.html'), '<script src="/assets/index-test.js"></script><link href="/assets/index-test.js" rel="modulepreload"><link href="/assets/index-test.css" rel="stylesheet"><link href="https://external.invalid/font.css" rel="stylesheet">');
    const out = measureInitialAssets(dir);
    assert.equal(out.assets.length, 2);
    assert.equal(out.gzipBytes, zlib.gzipSync(js).length + zlib.gzipSync(css).length);
    fs.unlinkSync(path.join(dir, 'assets', 'index-test.js'));
    assert.throws(() => measureInitialAssets(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bundle limit rejects even one byte over 60 KiB, without display rounding', () => {
  assert.equal(exceedsKiBBudget(60 * 1024 - 1, 60), false);
  assert.equal(exceedsKiBBudget(60 * 1024, 60), false);
  assert.equal(exceedsKiBBudget(60 * 1024 + 1, 60), true);
});
