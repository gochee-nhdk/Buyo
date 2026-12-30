const { applyCorsAndSecurityHeaders, sendError } = require('../server/src/lib/http');

module.exports = function handler(req, res) {
  const { isAllowedOrigin, requestId } = applyCorsAndSecurityHeaders(req, res);
  const method = String(req.method || 'GET').toUpperCase();
  res.setHeader('Allow', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,OPTIONS');
  if (req.headers?.origin && !isAllowedOrigin) {
    return sendError(res, 403, 'Forbidden', 'Origin không nằm trong danh sách cho phép');
  }
  if (method === 'OPTIONS' || method === 'HEAD') return res.status(200).end();
  if (method !== 'GET') {
    return sendError(res, 405, 'MethodNotAllowed', 'Phương thức HTTP không được hỗ trợ');
  }
  return res.status(200).json({
    success: true,
    status: 'ok',
    mode: 'local-first-stateless',
    service: 'Buyo Backend Proxy (Vercel)',
    requestId,
    timestamp: new Date().toISOString(),
  });
};
