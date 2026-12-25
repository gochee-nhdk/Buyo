const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
const http = require('http');
const { URL } = require('url');
const { handleApiRequest, getMaxBodyBytesForPath } = require('./app');
const { DANGEROUS_PROTO_KEYS, applyCorsAndSecurityHeaders, redactLogSecrets } = require('./lib/http');

const MAX_QUERY_PARAMS = 100;
const MAX_LINGER_DRAIN_BYTES = 8 * 1024 * 1024;
const LINGER_CLOSE_TIMEOUT_MS = 1500;

/**
 * Bounded HTTP/1.1 lingering close (similar to nginx lingering_close):
 * Discards in-flight request bytes (0 RAM buffered) up to a strict byte/time cap
 * so normal clients receive the 413 response cleanly without TCP RST, while
 * infinite/abusive upload streams are forcefully destroyed.
 */
function lingerAndDestroyRequest(req) {
  let drained = 0;
  const destroyNow = () => {
    clearTimeout(timer);
    req.removeListener('data', onDrainChunk);
    try {
      if (!req.destroyed) req.destroy();
      if (req.socket && !req.socket.destroyed) req.socket.destroy();
    } catch (_) {}
  };
  const onDrainChunk = (chunk) => {
    drained += chunk.length;
    if (drained > MAX_LINGER_DRAIN_BYTES) {
      destroyNow();
    }
  };
  const timer = setTimeout(destroyNow, LINGER_CLOSE_TIMEOUT_MS);
  timer.unref();
  req.on('data', onDrainChunk);
  req.once('end', () => {
    clearTimeout(timer);
    req.removeListener('data', onDrainChunk);
  });
  req.once('close', () => {
    clearTimeout(timer);
    req.removeListener('data', onDrainChunk);
  });
  req.resume();
}

function enhanceResponse(res) {
  res.status = function status(code) {
    res.statusCode = code;
    return res;
  };
  res.json = function json(payload) {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(payload));
    return res;
  };
  res.send = function send(payload) {
    if (payload === undefined || payload === null) {
      res.end();
      return res;
    }
    if (typeof payload === 'object' && !Buffer.isBuffer(payload)) {
      return res.json(payload);
    }
    res.end(payload);
    return res;
  };
  return res;
}

function parseQuery(rawUrl) {
  const query = Object.create(null);
  try {
    const parsed = new URL(rawUrl || '/', 'http://localhost');
    let count = 0;
    for (const [key, value] of parsed.searchParams.entries()) {
      if (DANGEROUS_PROTO_KEYS.has(key)) continue;
      count += 1;
      if (count > MAX_QUERY_PARAMS) break;
      if (Object.prototype.hasOwnProperty.call(query, key)) {
        if (Array.isArray(query[key])) {
          query[key].push(value);
        } else {
          query[key] = [query[key], value];
        }
      } else {
        query[key] = value;
      }
    }
  } catch (_) {}
  return query;
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return resolve('');
    }
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      const err = new Error('Payload too large');
      err.code = 'PAYLOAD_TOO_LARGE';
      req.pause();
      return reject(err);
    }

    const chunks = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        aborted = true;
        chunks.length = 0;
        const err = new Error('Payload too large');
        err.code = 'PAYLOAD_TOO_LARGE';
        req.pause();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => {
      if (aborted) return;
      reject(err);
    });
  });
}

const HEALTH_PATHS = new Set(['/', '/health', '/api/health']);

function createServer() {
  let loggedFirstHealthProbe = false;
  const server = http.createServer(async (req, res) => {
    enhanceResponse(res);

    // Zero-allocation synchronous fast-path for Render port-scan & health probes
    const method = (req.method || 'GET').toUpperCase();
    let cleanPath = (req.url || '/').split('?')[0];
    while (cleanPath.length > 1 && cleanPath.endsWith('/')) {
      cleanPath = cleanPath.slice(0, -1);
    }
    if (!cleanPath) cleanPath = '/';
    if ((method === 'GET' || method === 'HEAD') && HEALTH_PATHS.has(cleanPath) && !req.headers.origin) {
      const { requestId } = applyCorsAndSecurityHeaders(req, res);
      if (!loggedFirstHealthProbe && process.env.RENDER) {
        loggedFirstHealthProbe = true;
        console.log(`[Buyo Backend] Health probe ${method} ${cleanPath} -> 200 OK`);
      }
      if (method === 'HEAD') {
        res.status(200).end();
        return;
      }
      res.status(200).json({
        success: true,
        status: 'ok',
        mode: 'local-first-stateless',
        service: 'Buyo Backend Proxy (Render)',
        requestId,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    req.query = parseQuery(req.url);
    const maxBytes = getMaxBodyBytesForPath(req.url || '/');

    try {
      const rawBody = await readRawBody(req, maxBytes);
      req.body = rawBody || undefined;
    } catch (err) {
      applyCorsAndSecurityHeaders(req, res);
      if (err && err.code === 'PAYLOAD_TOO_LARGE') {
        const declaredLength = Number(req.headers['content-length']);
        const isExtremeUpload =
          Number.isFinite(declaredLength) && declaredLength > maxBytes + MAX_LINGER_DRAIN_BYTES;
        if (isExtremeUpload) {
          res.setHeader('Connection', 'close');
          res.once('finish', () => {
            try {
              if (!req.destroyed) req.destroy();
            } catch (_) {}
          });
        } else {
          lingerAndDestroyRequest(req);
        }
        res.status(413).json({
          success: false,
          error: 'PayloadTooLarge',
          message: 'Dung lượng yêu cầu vượt quá giới hạn cho phép',
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: 'BadRequest',
        message: 'Không thể đọc nội dung yêu cầu',
      });
      return;
    }

    await handleApiRequest(req, res);
  });

  // Render Node.js recommended timeouts (keepAliveTimeout < headersTimeout <= requestTimeout)
  server.keepAliveTimeout = 120000;
  server.headersTimeout = 125000;
  server.requestTimeout = 130000;
  return server;
}

function resolveListenConfig(env = process.env) {
  const parsedPort = Number(env.PORT);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;
  const isRender = Boolean(
    env.RENDER ||
    env.RENDER_SERVICE_ID ||
    env.RENDER_EXTERNAL_URL ||
    env.RENDER_INSTANCE_ID
  );
  const isProdOrHosted =
    isRender ||
    env.HOSTED === 'true' ||
    (env.NODE_ENV === 'production' && !env.LOCAL_DEV && !env.ELECTRON_RUN);

  // Cloud hosts (Render) require 0.0.0.0; never allow a stray HOST=127.0.0.1/localhost to hide the port
  const rawHost = typeof env.HOST === 'string' ? env.HOST.trim() : '';
  const host = isProdOrHosted ? '0.0.0.0' : (rawHost || '127.0.0.1');
  return { host, port, isRender, isProdOrHosted };
}

if (require.main === module) {
  const server = createServer();
  const { host, port, isRender } = resolveListenConfig(process.env);

  console.log(
    `[Buyo Backend] Booting stateless proxy on http://${host}:${port} (node ${process.version}, render=${isRender}, env=${process.env.NODE_ENV || 'unset'})`
  );

  server.on('error', (err) => {
    console.error('[Buyo Backend] Fatal server error:', err?.code || err?.message || err);
    process.exit(1);
  });

  server.listen(port, host, () => {
    const addr = server.address();
    const boundLabel = addr && typeof addr === 'object' ? `${addr.address}:${addr.port} (${addr.family})` : `${host}:${port}`;
    console.log(`[Buyo Backend] Stateless proxy listening on http://${boundLabel}`);
  });

  const shutdown = (signal) => {
    console.log(`[Buyo Backend] Received ${signal}, shutting down gracefully...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('uncaughtException', (err) => {
    console.error('[Buyo Backend] Uncaught exception:', redactLogSecrets(err?.stack || err));
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('[Buyo Backend] Unhandled rejection:', redactLogSecrets(reason?.stack || reason));
    process.exit(1);
  });
}

module.exports = { createServer, resolveListenConfig };
