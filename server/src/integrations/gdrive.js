// Google integration: reads input workbooks from Google Sheets (or .xlsx files in
// Drive) and uploads generated/response files into the existing folder tree under
// GOOGLE_DRIVE_ROOT_FOLDER_ID.
//
// Auth modes (GOOGLE_AUTH_MODE):
//   oauth           – an OAuth "Web application" client. The owner connects once from
//                     the app; the refresh token is kept server-side (env or
//                     DATA_DIR/google-token.json). Works with personal Google accounts.
//   service_account – a service-account JSON key (Workspace + Shared Drive).
// Credentials and tokens never leave the server. Files are NOT shared publicly unless
// GOOGLE_DRIVE_SHARE_MODE=anyone is explicitly configured.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { drive as driveApi } from '@googleapis/drive';
import { GoogleAuth, OAuth2Client } from 'google-auth-library';
import { config, SERVER_ROOT } from '../config.js';
import { AppError, badRequest, notConfigured } from '../lib/errors.js';
import { safeFileName } from '../lib/sanitize.js';
import { validateWorkbook } from '../lib/workbook.js';

const g = config.google;
const SCOPE = 'https://www.googleapis.com/auth/drive';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
const tokenFile = () => path.join(config.dataDir, 'google-token.json');

// Set when Google rejects the token we hold, so the UI offers "Reconnect" instead of
// claiming to be connected (an env token cannot be deleted, only replaced).
let tokenRejected = false;

function fileRefreshToken() {
  try { return JSON.parse(fs.readFileSync(tokenFile(), 'utf8')).refresh_token || ''; } catch { return ''; }
}
// A token saved by "Connect Google" wins over GOOGLE_OAUTH_REFRESH_TOKEN, so reconnecting
// in the app fixes an expired env token without editing .env.
function storedRefreshToken() {
  if (tokenRejected) return '';
  return fileRefreshToken() || g.oauthRefreshToken;
}

/** Problems that prevent talking to Google at all (independent of the upload folder). */
function authProblems() {
  const problems = [];
  if (!g.authMode) problems.push('GOOGLE_AUTH_MODE is not set (oauth or service_account).');
  else if (!['service_account', 'oauth'].includes(g.authMode)) problems.push('GOOGLE_AUTH_MODE must be oauth or service_account.');
  if (g.authMode === 'service_account') {
    if (!g.serviceAccountKeyFile) problems.push('GOOGLE_SERVICE_ACCOUNT_KEY_FILE is not set.');
    else if (!fs.existsSync(path.resolve(SERVER_ROOT, g.serviceAccountKeyFile))) problems.push('The service-account key file was not found.');
  }
  if (g.authMode === 'oauth' && !(g.oauthClientId && g.oauthClientSecret)) problems.push('GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET are not set.');
  return problems;
}

export function status() {
  const problems = authProblems();
  const clientReady = g.authMode === 'oauth' && Boolean(g.oauthClientId && g.oauthClientSecret);
  // Hosted (Vercel): the sign-in round trip can hit different instances and there is no
  // persistent disk for the token, so "Connect Google" is not offered there. The token must
  // come from GOOGLE_OAUTH_REFRESH_TOKEN, obtained by connecting on the local app.
  const canConnect = clientReady && !config.isHosted;
  const needsConnect = canConnect && !storedRefreshToken();
  if (clientReady && config.isHosted && !storedRefreshToken()) {
    problems.push(tokenRejected
      ? 'Google rejected the saved connection (GOOGLE_OAUTH_REFRESH_TOKEN has expired or was revoked).'
      : 'GOOGLE_OAUTH_REFRESH_TOKEN is not set.');
    problems.push('On the hosted app: click "Reconnect Google" on your local app, copy refresh_token from server/.data/google-token.json into the Vercel environment variable GOOGLE_OAUTH_REFRESH_TOKEN, then redeploy.');
  }
  const connected = problems.length === 0 && !needsConnect;
  if (!g.rootFolderId) problems.push('GOOGLE_DRIVE_ROOT_FOLDER_ID is not set.');
  return {
    connected, // can read Google Sheets
    configured: connected && Boolean(g.rootFolderId), // can upload
    authMode: g.authMode || null,
    needsConnect,
    canConnect,
    // A token from GOOGLE_OAUTH_REFRESH_TOKEN (e.g. on Vercel) cannot be disconnected from the UI.
    canDisconnect: g.authMode === 'oauth' && Boolean(fileRefreshToken()) && connected,
    tokenExpired: tokenRejected,
    problems,
    sharing: describeSharing(),
  };
}

function describeSharing() {
  switch (g.shareMode) {
    case 'anyone': return `Anyone with the link can ${g.shareRole === 'commenter' ? 'comment' : 'view'} (public link).`;
    case 'domain': return g.shareDomain ? `Anyone at ${g.shareDomain} with the link can view.` : 'Domain sharing is selected but GOOGLE_DRIVE_SHARE_DOMAIN is empty.';
    case 'users': return g.shareEmails.length ? `Shared with ${g.shareEmails.length} configured address(es).` : 'User sharing is selected but GOOGLE_DRIVE_SHARE_EMAILS is empty.';
    default: return 'Not shared automatically: the link opens for people who already have access to the Drive folder.';
  }
}

const oauthClient = () => new OAuth2Client(g.oauthClientId, g.oauthClientSecret, g.oauthRedirectUri);

let cachedDrive;
let testDrive = null;
/** Tests inject a fake Drive client here; never used in normal operation. */
export function __setDriveClientForTests(fake) { testDrive = fake; folderParents.clear(); }

function api() {
  if (testDrive) return testDrive;
  const s = status();
  if (!s.connected) {
    throw notConfigured(s.needsConnect
      ? 'Google is not connected yet. Open Drive uploads and click "Connect Google".'
      : `Google is not configured: ${authProblems().join(' ')} See README → Google.`);
  }
  if (cachedDrive) return cachedDrive;
  let auth;
  if (g.authMode === 'service_account') {
    auth = new GoogleAuth({
      keyFile: path.resolve(SERVER_ROOT, g.serviceAccountKeyFile),
      scopes: [SCOPE],
      clientOptions: g.impersonateUser ? { subject: g.impersonateUser } : undefined,
    });
  } else {
    auth = oauthClient();
    auth.setCredentials({ refresh_token: storedRefreshToken() });
  }
  cachedDrive = driveApi({ version: 'v3', auth });
  return cachedDrive;
}

/** Map Google errors to safe, actionable messages (and drop an expired OAuth token). */
async function googleError(err, what) {
  if (err?.expose) return err;
  const code = err?.code || err?.response?.status;
  const msg = String(err?.message || '');
  if (/invalid_grant|invalid_rapt|Token has been expired or revoked/i.test(msg) || code === 401) {
    if (g.authMode === 'oauth') {
      await fsp.rm(tokenFile(), { force: true }).catch(() => {});
      tokenRejected = true;
    }
    cachedDrive = null;
    return new AppError(401, 'The Google connection has expired or was revoked. Click "Connect Google" on the Drive uploads page and sign in again.', { code: 'GOOGLE_RECONNECT' });
  }
  if (code === 404) return new AppError(404, `${what}: not found, or the connected Google account cannot open it. Check that it is shared with that account.`);
  if (code === 403) return new AppError(403, `${what}: Google refused access (permission or quota). Make sure the connected account can open/edit it.`);
  console.error(`[google] ${what} failed:`, msg);
  return new AppError(502, `${what}: Google returned an error. Try again; check the server console if it persists.`);
}

// ---- OAuth connect (oauth mode only) ----------------------------------------------
export function connectUrl(session, returnTo = '/drive') {
  if (config.isHosted) throw notConfigured('Connecting Google is done on the local app. On the hosted app, set GOOGLE_OAUTH_REFRESH_TOKEN in the project settings and redeploy.');
  if (!status().canConnect) throw notConfigured('Google OAuth is not configured (GOOGLE_AUTH_MODE=oauth with client ID and secret).');
  const state = crypto.randomBytes(16).toString('hex');
  session.googleState = state;
  session.googleReturnTo = returnTo;
  return oauthClient().generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: [SCOPE], state });
}

export async function handleConnectCallback(session, query) {
  const expected = session.googleState;
  delete session.googleState;
  if (query.error) throw badRequest(`Google sign-in was not completed: ${String(query.error).slice(0, 200)}`);
  if (!expected || query.state !== expected) throw badRequest('Google sign-in state did not match. Start again.');
  const { tokens } = await oauthClient().getToken(String(query.code || ''));
  if (!tokens.refresh_token) throw badRequest('Google did not return a refresh token. Remove "PreListo File Tools" from your Google Account → Security → Third-party access, then connect again.');
  // Hosted instances have no persistent disk: the token only survives via the env variable.
  if (config.isHosted) console.warn('[gdrive] Connected on a hosted instance; set GOOGLE_OAUTH_REFRESH_TOKEN in the project settings so the connection persists.');
  await fsp.mkdir(config.dataDir, { recursive: true });
  await fsp.writeFile(tokenFile(), JSON.stringify({ refresh_token: tokens.refresh_token }), { mode: 0o600 });
  tokenRejected = false;
  cachedDrive = null;
  folderParents.clear();
}

export async function disconnect() {
  if (!fileRefreshToken()) throw badRequest('This Google connection comes from GOOGLE_OAUTH_REFRESH_TOKEN. Remove it from the environment settings instead.');
  await fsp.rm(tokenFile(), { force: true });
  cachedDrive = null;
  folderParents.clear();
}

// ---- Google Sheets / Drive workbooks as generator input ---------------------------
const FILE_FIELDS = 'id,name,mimeType,modifiedTime,size,trashed';

/** Extract a file ID from a Google Sheets / Drive URL (or accept a bare ID). */
export function parseFileId(link) {
  const s = String(link || '').trim();
  if (ID_RE.test(s) && !s.includes('/')) return s;
  let u;
  try { u = new URL(s); } catch { throw badRequest('Paste a Google Sheets link (https://docs.google.com/spreadsheets/d/…).'); }
  if (u.protocol !== 'https:' || !/^(docs|drive)\.google\.com$/i.test(u.hostname)) {
    throw badRequest('Only docs.google.com/spreadsheets and drive.google.com links are supported.');
  }
  const m = /\/(?:spreadsheets\/d|file\/d|d)\/([A-Za-z0-9_-]{10,})/.exec(u.pathname);
  const id = m?.[1] || u.searchParams.get('id');
  if (!id || !ID_RE.test(id)) throw badRequest('Could not find a file ID in that link.');
  return id;
}

function toSheetItem(f) {
  return {
    id: f.id,
    name: f.name,
    kind: f.mimeType === SHEET_MIME ? 'google-sheet' : 'xlsx',
    lastModified: f.modifiedTime || null,
    size: f.size ? Number(f.size) : null,
  };
}

function assertWorkbookMime(f) {
  if (f.mimeType === FOLDER_MIME) throw badRequest('That link points to a folder. Link to the Google Sheet itself.');
  if (f.mimeType !== SHEET_MIME && f.mimeType !== XLSX_MIME) throw badRequest(`"${f.name}" is not a Google Sheet or .xlsx workbook.`);
  if (f.trashed) throw badRequest(`"${f.name}" is in the Drive trash.`);
}

export async function resolveSheet(link) {
  const fileId = parseFileId(link);
  try {
    const { data } = await api().files.get({ fileId, fields: FILE_FIELDS, supportsAllDrives: true });
    assertWorkbookMime(data);
    return toSheetItem(data);
  } catch (err) { throw await googleError(err, 'Google Sheet'); }
}

export async function listSheets(q) {
  const term = String(q || '').trim().slice(0, 100).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const filter = [`(mimeType = '${SHEET_MIME}' or mimeType = '${XLSX_MIME}')`, 'trashed = false'];
  if (term) filter.push(`name contains '${term}'`);
  try {
    const { data } = await api().files.list({
      q: filter.join(' and '), orderBy: 'modifiedTime desc', pageSize: 50,
      fields: `files(${FILE_FIELDS})`, supportsAllDrives: true, includeItemsFromAllDrives: true,
    });
    return { items: (data.files || []).map(toSheetItem) };
  } catch (err) { throw await googleError(err, 'Listing Google Sheets'); }
}

/**
 * Fetch the latest version at generation time. Google Sheets are exported as .xlsx
 * (Drive's own conversion), so the unmodified generators read them exactly like an
 * Excel workbook. Returns {buffer, name, lastModified}.
 */
export async function downloadWorkbook(fileId) {
  if (!ID_RE.test(String(fileId || ''))) throw badRequest('Choose a Google Sheet first.');
  const drive = api();
  let meta;
  try { meta = (await drive.files.get({ fileId, fields: FILE_FIELDS, supportsAllDrives: true })).data; }
  catch (err) { throw await googleError(err, 'Google Sheet'); }
  assertWorkbookMime(meta);
  if (meta.size && Number(meta.size) > config.maxWorkbookBytes) throw badRequest(`"${meta.name}" is larger than ${config.maxWorkbookBytes / 1048576} MB.`);
  let res;
  try {
    res = meta.mimeType === SHEET_MIME
      ? await drive.files.export({ fileId, mimeType: XLSX_MIME }, { responseType: 'arraybuffer' })
      : await drive.files.get({ fileId, alt: 'media', supportsAllDrives: true }, { responseType: 'arraybuffer' });
  } catch (err) {
    if (/exportSizeLimitExceeded|too large to be exported/i.test(String(err?.message))) throw badRequest(`"${meta.name}" is too large for Google to export as .xlsx.`);
    throw await googleError(err, 'Downloading the Google Sheet');
  }
  const buffer = Buffer.from(res.data);
  const name = /\.xlsx$/i.test(meta.name) ? meta.name : `${meta.name}.xlsx`;
  validateWorkbook(buffer, name);
  return { buffer, name: meta.name, lastModified: meta.modifiedTime || null, size: buffer.length, kind: toSheetItem(meta).kind };
}

// ---- Upload folders (the existing tree under the root folder) ----------------------
const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const folderParents = new Map(); // folderId → parent ids (cache for the root check)

/** True when folderId is the root folder or somewhere below it. */
async function isUnderRoot(folderId, depth = 0) {
  if (folderId === g.rootFolderId) return true;
  if (depth > 12) return false;
  let parents = folderParents.get(folderId);
  if (!parents) {
    let data;
    try {
      ({ data } = await api().files.get({ fileId: folderId, fields: 'id,mimeType,parents,trashed', supportsAllDrives: true }));
    } catch (err) {
      // A parent the account cannot see (e.g. above a shared folder) is simply "not the root".
      if ([403, 404].includes(err?.code || err?.response?.status)) return false;
      throw err;
    }
    if (data.mimeType !== FOLDER_MIME || data.trashed) return false;
    parents = data.parents || [];
    folderParents.set(folderId, parents);
  }
  for (const p of parents) if (await isUnderRoot(p, depth + 1)) return true;
  return false;
}

function requireUploadConfig() {
  const s = status();
  if (!s.configured) {
    throw notConfigured(s.needsConnect
      ? 'Google is not connected yet. Click "Connect Google" on this page.'
      : `Google Drive uploads are not configured: ${s.problems.join(' ')}`);
  }
}

/** Child folders of the root (no parentId) or of a folder under the root. */
export async function listFolders(parentId) {
  requireUploadConfig();
  const parent = parentId || g.rootFolderId;
  if (!ID_RE.test(parent)) throw badRequest('Invalid folder.');
  try {
    if (!(await isUnderRoot(parent))) throw badRequest('That folder is outside the configured upload folder.');
    const { data } = await api().files.list({
      q: `'${q(parent)}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
      orderBy: 'name', pageSize: 200, fields: 'files(id,name)', supportsAllDrives: true, includeItemsFromAllDrives: true,
    });
    for (const f of data.files || []) folderParents.set(f.id, [parent]);
    return { parentId: parent, isRoot: parent === g.rootFolderId, folders: (data.files || []).map((f) => ({ id: f.id, name: f.name })) };
  } catch (err) { throw await googleError(err, 'Listing Drive folders'); }
}

async function findOrCreateFolder(parentId, name) {
  const drive = api();
  const found = await drive.files.list({
    q: `'${q(parentId)}' in parents and name = '${q(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
    fields: 'files(id,name)', supportsAllDrives: true, includeItemsFromAllDrives: true, pageSize: 1,
  });
  const existing = found.data.files?.[0];
  if (existing) return { id: existing.id, created: false };
  const created = await drive.files.create({ requestBody: { name, mimeType: FOLDER_MIME, parents: [parentId] }, fields: 'id', supportsAllDrives: true });
  folderParents.set(created.data.id, [parentId]);
  return { id: created.data.id, created: true };
}

async function applySharing(fileId) {
  const drive = api();
  const role = ['reader', 'commenter'].includes(g.shareRole) ? g.shareRole : 'reader';
  const perms = [];
  if (g.shareMode === 'anyone') perms.push({ type: 'anyone', role });
  if (g.shareMode === 'domain' && g.shareDomain) perms.push({ type: 'domain', role, domain: g.shareDomain });
  if (g.shareMode === 'users') for (const email of g.shareEmails) perms.push({ type: 'user', role, emailAddress: email });
  for (const requestBody of perms) {
    await drive.permissions.create({ fileId, requestBody, supportsAllDrives: true, sendNotificationEmail: requestBody.type === 'user' ? g.sendNotificationEmail : undefined });
  }
  return perms.length;
}

export function validFolderName(name) {
  const s = String(name || '').trim();
  if (!s || s.length > 120 || /[\\/]/.test(s) || /[\u0000-\u001f]/.test(s)) throw badRequest('Folder names must be 1–120 characters with no slashes.');
  return s;
}

/**
 * Upload files ([{name, content}]) into folderId (must be under the root), optionally
 * inside a new/existing sub-folder `newFolderName` (e.g. today's date folder).
 * conflict: 'keep-both' (default) or 'replace' (update the existing file's content).
 */
export async function uploadFiles({ files, folderId, newFolderName, folderPath = [], conflict = 'keep-both' }) {
  requireUploadConfig();
  if (!ID_RE.test(String(folderId || ''))) throw badRequest('Choose the Drive folder to upload into.');
  const drive = api();
  try {
    if (!(await isUnderRoot(folderId))) throw badRequest('That folder is outside the configured upload folder.');
    let target = folderId;
    const labels = [...folderPath];
    let createdFolder = false;
    if (newFolderName) {
      const name = validFolderName(newFolderName);
      const res = await findOrCreateFolder(folderId, name);
      target = res.id;
      createdFolder = res.created;
      labels.push(name);
    }
    const results = [];
    for (const f of files) {
      const name = safeFileName(f.name);
      const media = { mimeType: 'text/plain', body: Readable.from(f.content) };
      let existingId = null;
      if (conflict === 'replace') {
        const found = await drive.files.list({ q: `'${q(target)}' in parents and name = '${q(name)}' and trashed = false`, fields: 'files(id)', supportsAllDrives: true, includeItemsFromAllDrives: true, pageSize: 1 });
        existingId = found.data.files?.[0]?.id || null;
      }
      const res = existingId
        ? await drive.files.update({ fileId: existingId, media, fields: 'id,name,webViewLink', supportsAllDrives: true })
        : await drive.files.create({ requestBody: { name, parents: [target] }, media, fields: 'id,name,webViewLink', supportsAllDrives: true });
      const shared = await applySharing(res.data.id);
      results.push({ name: res.data.name, id: res.data.id, link: res.data.webViewLink, replaced: Boolean(existingId), sharedWith: shared });
    }
    const { data: folder } = await drive.files.get({ fileId: target, fields: 'id,webViewLink', supportsAllDrives: true });
    return { folderPath: labels.join(' / '), folderLink: folder.webViewLink || null, createdFolder, files: results, sharing: describeSharing() };
  } catch (err) { throw await googleError(err, 'Uploading to Google Drive'); }
}
