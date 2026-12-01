// App login for hosted deployments. When APP_PASSWORD is set, every API call (except
// health and the login endpoints) needs a signed, http-only cookie obtained by logging in.
// The cookie is stateless (HMAC with SESSION_SECRET), so it works across serverless
// instances. On Vercel the app refuses to run without APP_PASSWORD and SESSION_SECRET.
import crypto from 'node:crypto';
import { config } from '../config.js';

const COOKIE = 'ft_auth';
const MAX_AGE_S = 12 * 3600;
const attempts = new Map(); // ip -> { count, until } (per instance; slows guessing)

const sign = (payload) => crypto.createHmac('sha256', config.sessionSecret).update(payload).digest('base64url');
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();

export function authStatusProblem() {
  if (!config.isHosted) return null;
  if (!config.appPassword) return 'APP_PASSWORD is not set. The hosted app is locked until it is configured in the Vercel project settings.';
  if (config.sessionSecretIsEphemeral) return 'SESSION_SECRET is not set. Add a long random value in the Vercel project settings.';
  return null;
}

export const loginRequired = () => Boolean(config.appPassword) || config.isHosted;

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

export function isAuthenticated(req) {
  if (!loginRequired()) return true;
  if (authStatusProblem()) return false;
  const raw = readCookie(req, COOKIE);
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return false;
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number(exp) > Date.now() / 1000;
  } catch { return false; }
}

function cookieAttrs(req, maxAge) {
  const secure = req.secure || config.appBaseUrl.startsWith('https://');
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function login(req, res) {
  const problem = authStatusProblem();
  if (problem) return res.status(503).json({ error: problem });
  if (!config.appPassword) return res.json({ ok: true });
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const a = attempts.get(ip) || { count: 0, until: 0 };
  if (a.until > now) return res.status(429).json({ error: 'Too many attempts. Wait a few minutes and try again.' });
  const ok = crypto.timingSafeEqual(hash(req.body?.password ?? ''), hash(config.appPassword));
  if (!ok) {
    a.count += 1;
    if (a.count >= 8) { a.count = 0; a.until = now + 10 * 60 * 1000; }
    attempts.set(ip, a);
    return res.status(401).json({ error: 'Incorrect password.' });
  }
  attempts.delete(ip);
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(now / 1000) + MAX_AGE_S })).toString('base64url');
  res.set('Set-Cookie', `${COOKIE}=${payload}.${sign(payload)}; ${cookieAttrs(req, MAX_AGE_S)}`);
  return res.json({ ok: true });
}

export function logout(req, res) {
  res.set('Set-Cookie', `${COOKIE}=; ${cookieAttrs(req, 0)}`);
  res.json({ ok: true });
}

/** Express middleware for /api: lets health and auth endpoints through, guards the rest. */
export function requireAuth(req, res, next) {
  if (req.path === '/health' || req.path.startsWith('/auth/')) return next();
  if (isAuthenticated(req)) return next();
  const problem = authStatusProblem();
  return res.status(problem ? 503 : 401).json({ error: problem || 'Please sign in.', code: 'LOGIN_REQUIRED' });
}
