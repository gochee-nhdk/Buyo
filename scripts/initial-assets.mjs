import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** Measure the distinct local JS/CSS referenced by the built entry HTML. */
export function measureInitialAssets(distDir) {
  const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const paths = [...new Set([...html.matchAll(/(?:src|href)=["'](\/assets\/[^"'/?#]+\.(?:js|css))["']/gi)].map((match) => match[1]))];
  if (!paths.some((value) => value.endsWith('.js'))) throw new Error('No initial JavaScript assets declared in index.html');
  const assets = paths.map((value) => {
    const data = fs.readFileSync(path.join(distDir, 'assets', path.basename(value)));
    return { path: value, gzipBytes: zlib.gzipSync(data, { level: 6 }).length, rawBytes: data.length };
  });
  return { assets, gzipBytes: assets.reduce((sum, asset) => sum + asset.gzipBytes, 0), rawBytes: assets.reduce((sum, asset) => sum + asset.rawBytes, 0) };
}

/** Compare byte-exact gzip size, never its rounded display value. */
export const exceedsKiBBudget = (bytes, budgetKiB) => bytes > budgetKiB * 1024;
