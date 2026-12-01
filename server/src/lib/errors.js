// Errors carrying a message that is safe to show to the user. Anything else that
// reaches the error handler is reported generically (no stack traces or paths).
export class AppError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.expose = true;
    Object.assign(this, extra);
  }
}

export const badRequest = (msg, extra) => new AppError(400, msg, extra);
export const notConfigured = (msg, extra) => new AppError(409, msg, { code: 'NOT_CONFIGURED', ...extra });

export function errorHandler(err, req, res, _next) {
  if (err?.name === 'MulterError') {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'The file is larger than the allowed size.' : `Upload rejected: ${err.message}.`;
    return res.status(400).json({ error: msg });
  }
  if (err?.expose) {
    const { status, message, code, details } = err;
    return res.status(status || 400).json({ error: message, code, details });
  }
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path} failed:`, err?.stack || err);
  return res.status(500).json({ error: 'Unexpected server error. Check the server console for details.' });
}

export const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
