import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..');
export const VENDOR_DIR = path.join(SERVER_ROOT, 'vendor');
export const TEMPLATES_DIR = path.join(SERVER_ROOT, 'templates');

const env = process.env;
const int = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);
const list = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// Running as a Vercel function (or another host): no persistent disk, a 4.5 MB request
// body limit, many instances, and the app is reachable from the internet.
const isHosted = Boolean(env.VERCEL || env.VERCEL_ENV || env.VERCEL_URL || env.VERCEL_REGION || env.HOSTED === 'true');
const vercelUrl = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '';

export const config = {
  isHosted,
  // API_PORT (not PORT) so dev tooling that sets PORT for the web client cannot collide.
  port: int(env.API_PORT, 4000),
  // Bind to loopback by default: this is a local tool and must not be reachable from the LAN.
  host: env.HOST || '127.0.0.1',
  appBaseUrl: (env.APP_BASE_URL || vercelUrl || 'http://localhost:5173').replace(/\/$/, ''),
  // Hosted: only /tmp is writable and it is per-instance, so history is best-effort there.
  dataDir: isHosted ? path.join(os.tmpdir(), 'file-tools-data') : path.resolve(SERVER_ROOT, env.DATA_DIR || '.data'),
  appPassword: env.APP_PASSWORD || '',
  sessionSecret: env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  sessionSecretIsEphemeral: !env.SESSION_SECRET,
  maxWorkbookBytes: int(env.MAX_WORKBOOK_MB, isHosted ? 4 : 10) * 1024 * 1024,
  maxTextFileBytes: int(env.MAX_TEXT_FILE_MB, isHosted ? 4 : 5) * 1024 * 1024,
  generatorTimeoutMs: int(env.GENERATOR_TIMEOUT_MS, 30000),
  historyLimit: int(env.HISTORY_LIMIT, 100),

  microsoft: {
    clientId: env.MS_CLIENT_ID || '',
    clientSecret: env.MS_CLIENT_SECRET || '',
    tenantId: env.MS_TENANT_ID || 'common',
    redirectUri: env.MS_REDIRECT_URI || '',
    scopes: list(env.MS_GRAPH_SCOPES || 'User.Read,Files.Read.All'),
  },

  google: {
    authMode: (env.GOOGLE_AUTH_MODE || '').toLowerCase(), // 'service_account' | 'oauth' | ''
    serviceAccountKeyFile: env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE || '',
    impersonateUser: env.GOOGLE_IMPERSONATE_USER || '',
    oauthClientId: env.GOOGLE_OAUTH_CLIENT_ID || '',
    oauthClientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET || '',
    oauthRedirectUri: env.GOOGLE_OAUTH_REDIRECT_URI || '',
    oauthRefreshToken: env.GOOGLE_OAUTH_REFRESH_TOKEN || '',
    rootFolderId: env.GOOGLE_DRIVE_ROOT_FOLDER_ID || '',
    shareMode: (env.GOOGLE_DRIVE_SHARE_MODE || 'none').toLowerCase(), // none | users | domain | anyone
    shareRole: (env.GOOGLE_DRIVE_SHARE_ROLE || 'reader').toLowerCase(),
    shareDomain: env.GOOGLE_DRIVE_SHARE_DOMAIN || '',
    shareEmails: list(env.GOOGLE_DRIVE_SHARE_EMAILS),
    sendNotificationEmail: env.GOOGLE_DRIVE_SEND_NOTIFICATION === 'true',
    dateFolderFormat: env.GOOGLE_DRIVE_DATE_FORMAT || 'DD-MM-YYYY',
  },
};

config.microsoft.redirectUri ||= `${config.appBaseUrl}/api/onedrive/callback`;
config.google.oauthRedirectUri ||= `${config.appBaseUrl}/api/gdrive/oauth/callback`;
