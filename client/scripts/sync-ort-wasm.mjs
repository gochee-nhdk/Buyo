/**
 * Deterministic sync script for self-hosted ONNX Runtime Web WASM/MJS binaries.
 * Copies all required `ort-wasm*` runtime assets from `onnxruntime-web/dist`
 * into `client/public/ocr/ort/` so Live Text local Neural OCR works 100% offline
 * without CDN fetches or HTML 404 responses.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(clientRoot, '..');
const targetDir = path.join(clientRoot, 'public', 'ocr', 'ort');

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d]; // \0asm

function findOrtDistDir() {
  const candidates = [
    path.join(clientRoot, 'node_modules', 'onnxruntime-web', 'dist'),
    path.join(repoRoot, 'node_modules', 'onnxruntime-web', 'dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      return dir;
    }
  }
  return null;
}

function isRequiredOrtRuntimeFile(name) {
  return name.startsWith('ort-wasm') && (name.endsWith('.wasm') || name.endsWith('.mjs'));
}

function hasValidWasmMagic(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(4);
    const bytesRead = fs.readSync(fd, header, 0, 4, 0);
    if (bytesRead < 4) return false;
    return WASM_MAGIC.every((byte, idx) => header[idx] === byte);
  } finally {
    fs.closeSync(fd);
  }
}

function filesAreIdentical(src, dst) {
  if (!fs.existsSync(dst)) return false;
  const srcStat = fs.statSync(src);
  const dstStat = fs.statSync(dst);
  if (srcStat.size !== dstStat.size) return false;
  const srcBuf = fs.readFileSync(src);
  const dstBuf = fs.readFileSync(dst);
  return srcBuf.equals(dstBuf);
}

function main() {
  const distDir = findOrtDistDir();
  if (!distDir) {
    console.error('[sync-ort-wasm] Could not locate onnxruntime-web/dist in client/node_modules or root node_modules.');
    process.exit(1);
  }

  const runtimeFiles = fs
    .readdirSync(distDir)
    .filter(isRequiredOrtRuntimeFile)
    .sort();

  if (runtimeFiles.length === 0) {
    console.error(`[sync-ort-wasm] No ort-wasm*.wasm/.mjs files found in ${distDir}`);
    process.exit(1);
  }

  fs.mkdirSync(targetDir, { recursive: true });

  // Remove stale ort-wasm* files no longer present in installed onnxruntime-web
  const expectedSet = new Set(runtimeFiles);
  for (const existing of fs.readdirSync(targetDir)) {
    if (isRequiredOrtRuntimeFile(existing) && !expectedSet.has(existing)) {
      fs.unlinkSync(path.join(targetDir, existing));
    }
  }

  let copied = 0;
  let unchanged = 0;
  for (const file of runtimeFiles) {
    const srcPath = path.join(distDir, file);
    const dstPath = path.join(targetDir, file);

    if (file.endsWith('.wasm') && !hasValidWasmMagic(srcPath)) {
      console.error(`[sync-ort-wasm] Invalid WebAssembly magic header in ${srcPath}`);
      process.exit(1);
    }

    if (filesAreIdentical(srcPath, dstPath)) {
      unchanged += 1;
      continue;
    }

    fs.copyFileSync(srcPath, dstPath);
    if (file.endsWith('.wasm') && !hasValidWasmMagic(dstPath)) {
      console.error(`[sync-ort-wasm] Copied WASM failed magic validation: ${dstPath}`);
      process.exit(1);
    }
    copied += 1;
  }

  console.log(
    `[sync-ort-wasm] Ready (${runtimeFiles.length} assets in public/ocr/ort: ${copied} copied, ${unchanged} unchanged).`
  );
}

main();
