/**
 * Zero-Knowledge Military-Grade Cryptography Service
 * Standard: AES-GCM 256-bit + PBKDF2-HMAC-SHA256 (600,000 iterations, OWASP 2023-2026)
 * Built with standard Web Crypto API (SubtleCrypto) - zero external dependencies, ultra-fast.
 *
 * Prevents unauthorized reading or tampering of exported backups & synced payloads.
 * Backward-compatible with legacy 100,000-iteration packages via dynamic `pkg.iterations`.
 */

export interface EncryptedPackage {
  algorithm: 'AES-GCM-256';
  kdf: 'PBKDF2';
  iterations: number;
  salt: string; // Base64
  iv: string;   // Base64
  ciphertext: string; // Base64
  aadBound?: boolean; // Optional v1.3 AAD authentication marker
}

/** Authentication failure is retryable, unlike malformed encryption metadata.
 * Never infer it from localized error messages. Wrong passwords and altered
 * ciphertext/AAD intentionally share the same error class. */
export class BackupAuthenticationError extends Error {
  constructor() {
    super('Mật khẩu giải mã không chính xác hoặc dữ liệu sao lưu đã bị thay đổi!');
    this.name = 'BackupAuthenticationError';
  }
}

const KDF_ITERATIONS = 600000;
const MIN_KDF_ITERATIONS = 10000;
const MAX_KDF_ITERATIONS = 1000000;
const B64_CHUNK_SIZE = 0x8000;

export function bytesToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength === 0) return '';
  const nativeEncode = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof nativeEncode === 'function') return nativeEncode.call(bytes);
  if (typeof btoa === 'function') {
    const chunks: string[] = [];
    const chunkSize = B64_CHUNK_SIZE - (B64_CHUNK_SIZE % 3);
    // Only the final chunk may introduce padding. Encode each chunk independently
    // so we never assemble a full-size binary JavaScript string.
    for (let i = 0; i < bytes.byteLength; i += chunkSize) {
      chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength)))));
    }
    return chunks.join('');
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  throw new Error('Base64 encoder unavailable in this environment.');
}

export function base64ToBytes(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  const nativeDecode = (Uint8Array as typeof Uint8Array & {
    fromBase64?: (input: string) => Uint8Array;
  }).fromBase64;
  try {
    // Modern browsers decode directly into bytes, without an equally large binary string.
    if (typeof nativeDecode === 'function') return nativeDecode.call(Uint8Array, base64);
    if (typeof atob === 'function') {
      const clean = /[\t\n\f\r ]/.test(base64) ? base64.replace(/[\t\n\f\r ]/g, '') : base64;
      const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
      if (clean.length % 4 === 1 || (padding > 0 && clean.length % 4 !== 0)) throw new Error('Invalid base64 length');
      const bytes = new Uint8Array(Math.floor(clean.length * 3 / 4) - padding);
      // Every non-final chunk is a multiple of four characters. Bound temporary
      // decoded strings even when restoring large PDFs or encrypted backup payloads.
      let written = 0;
      for (let offset = 0; offset < clean.length; offset += B64_CHUNK_SIZE) {
        const chunk = clean.slice(offset, offset + B64_CHUNK_SIZE);
        if (offset + B64_CHUNK_SIZE < clean.length && chunk.includes('=')) throw new Error('Unexpected base64 padding');
        const binary = atob(chunk);
        for (let i = 0; i < binary.length; i++) bytes[written++] = binary.charCodeAt(i);
      }
      if (written !== bytes.length) throw new Error('Invalid base64 byte count');
      return bytes;
    }
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(base64, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
  } catch {
    throw new Error('Gói dữ liệu mã hóa bị hỏng hoặc không đúng định dạng Base64.');
  }
  throw new Error('Base64 decoder unavailable in this environment.');
}

export async function sha256HexBytes(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  const hashArray = new Uint8Array(hashBuffer);
  const hexParts: string[] = Array.from({ length: hashArray.length });
  for (let i = 0; i < hashArray.length; i++) {
    hexParts[i] = hashArray[i].toString(16).padStart(2, '0');
  }
  return hexParts.join('');
}

export const cryptoService = {
  /**
   * Encrypt a plaintext string using a user password (optional AAD binds header metadata).
   * Returns a structured EncryptedPackage with Salt and IV.
   */
  async encrypt(plaintext: string, passphrase: string, aad?: string): Promise<EncryptedPackage> {
    if (typeof plaintext !== 'string') {
      throw new Error('Dữ liệu đầu vào để mã hóa không hợp lệ.');
    }
    if (typeof passphrase !== 'string' || passphrase.length < 1) {
      throw new Error('Mật khẩu mã hóa không được để trống.');
    }

    const enc = new TextEncoder();
    const data = enc.encode(plaintext);

    // 1. Generate 16 bytes cryptographically secure random Salt
    const salt = crypto.getRandomValues(new Uint8Array(16));

    // 2. Import raw passphrase
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(passphrase),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );

    // 3. Derive 256-bit AES-GCM Key using PBKDF2
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations: KDF_ITERATIONS,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );

    // 4. Generate 12 bytes random IV for AES-GCM
    const iv = crypto.getRandomValues(new Uint8Array(12));

    // 5. Encrypt data (bind optional AAD when provided)
    const algorithm: AesGcmParams = aad
      ? { name: 'AES-GCM', iv, additionalData: enc.encode(aad) }
      : { name: 'AES-GCM', iv };
    const encrypted = await crypto.subtle.encrypt(algorithm, aesKey, data);

    return {
      algorithm: 'AES-GCM-256',
      kdf: 'PBKDF2',
      iterations: KDF_ITERATIONS,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(encrypted),
      ...(aad ? { aadBound: true } : {}),
    };
  },

  /**
   * Decrypt an EncryptedPackage using the passphrase (and optional AAD when `pkg.aadBound` is true).
   * Throws an error if the passphrase is incorrect or ciphertext/AAD has been altered.
   */
  async decrypt(pkg: EncryptedPackage, passphrase: string, aad?: string): Promise<string> {
    if (typeof passphrase !== 'string' || passphrase.length < 1) {
      throw new Error('Vui lòng nhập mật khẩu giải mã.');
    }
    if (
      !pkg ||
      typeof pkg !== 'object' ||
      pkg.algorithm !== 'AES-GCM-256' ||
      pkg.kdf !== 'PBKDF2' ||
      typeof pkg.salt !== 'string' ||
      typeof pkg.iv !== 'string' ||
      typeof pkg.ciphertext !== 'string'
    ) {
      throw new Error('Gói dữ liệu mã hóa không hợp lệ hoặc bị hỏng.');
    }
    const iterations = pkg.iterations === undefined ? KDF_ITERATIONS : Number(pkg.iterations);
    if (!Number.isInteger(iterations) || iterations < MIN_KDF_ITERATIONS || iterations > MAX_KDF_ITERATIONS) {
      throw new Error('Tham số mã hóa KDF không hợp lệ.');
    }

    const enc = new TextEncoder();
    const salt = base64ToBytes(pkg.salt);
    const iv = base64ToBytes(pkg.iv);
    const ciphertext = base64ToBytes(pkg.ciphertext);

    if (salt.byteLength < 16 || salt.byteLength > 64) {
      throw new Error('Tham số Salt của gói mã hóa không hợp lệ.');
    }
    if (iv.byteLength !== 12) {
      throw new Error('Tham số IV của gói mã hóa không hợp lệ.');
    }
    if (ciphertext.byteLength < 16) {
      throw new Error('Dữ liệu mã hóa bị hỏng hoặc bị cắt ngắn.');
    }

    // 1. Import raw passphrase
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(passphrase),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );

    // 2. Derive AES Key
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt as BufferSource,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );

    // 3. Decrypt data (will reject if wrong password or tampered data/AAD)
    try {
      const algorithm: AesGcmParams =
        pkg.aadBound && aad
          ? { name: 'AES-GCM', iv: iv as BufferSource, additionalData: enc.encode(aad) }
          : { name: 'AES-GCM', iv: iv as BufferSource };
      const decrypted = await crypto.subtle.decrypt(
        algorithm,
        aesKey,
        ciphertext as BufferSource
      );

      const dec = new TextDecoder();
      return dec.decode(decrypted);
    } catch {
      throw new BackupAuthenticationError();
    }
  },

  /**
   * Deterministic SHA-256 Hex Digest (UTF-8 string)
   */
  async sha256(text: string): Promise<string> {
    const encoder = new TextEncoder();
    return sha256HexBytes(encoder.encode(text));
  },

  /**
   * Deterministic SHA-256 Hex Digest (raw bytes)
   */
  async sha256Bytes(buffer: ArrayBuffer | Uint8Array): Promise<string> {
    return sha256HexBytes(buffer);
  },
};
