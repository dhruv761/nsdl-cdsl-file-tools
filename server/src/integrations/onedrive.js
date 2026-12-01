// Microsoft Graph / OneDrive integration (delegated, authorization-code flow + PKCE).
// Tokens live only in the server's in-memory MSAL cache; the browser holds an opaque
// session cookie. Download URLs returned by Graph are never sent to the browser or logged.
import crypto from 'node:crypto';
import { ConfidentialClientApplication, CryptoProvider } from '@azure/msal-node';
import { config } from '../config.js';
import { AppError, badRequest, notConfigured } from '../lib/errors.js';
import { validateWorkbook } from '../lib/workbook.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const ms = config.microsoft;
const scopes = [...new Set([...ms.scopes, 'offline_access'])];

export const isConfigured = () => Boolean(ms.clientId && ms.clientSecret);

let cca;
function client() {
  if (!isConfigured()) throw notConfigured('OneDrive is not configured. Set MS_CLIENT_ID, MS_CLIENT_SECRET and MS_TENANT_ID in server/.env (see README), or upload the workbook manually.');
  cca ||= new ConfidentialClientApplication({
    auth: { clientId: ms.clientId, clientSecret: ms.clientSecret, authority: `https://login.microsoftonline.com/${ms.tenantId}` },
    system: { loggerOptions: { piiLoggingEnabled: false, logLevel: 0, loggerCallback: () => {} } },
  });
  return cca;
}
const pkce = new CryptoProvider();

export function status(session) {
  const acct = session?.msAccount;
  return {
    configured: isConfigured(),
    signedIn: Boolean(acct),
    account: acct ? { name: acct.name, username: acct.username } : null,
  };
}

export async function loginUrl(session) {
  const { verifier, challenge } = await pkce.generatePkceCodes();
  const state = crypto.randomBytes(16).toString('hex');
  session.msAuth = { state, verifier };
  return client().getAuthCodeUrl({ scopes, redirectUri: ms.redirectUri, state, codeChallenge: challenge, codeChallengeMethod: 'S256', prompt: 'select_account' });
}

export async function handleCallback(session, query) {
  const pending = session.msAuth;
  delete session.msAuth;
  if (query.error) throw badRequest(`Microsoft sign-in was not completed: ${String(query.error_description || query.error).slice(0, 200)}`);
  if (!pending || !query.state || query.state !== pending.state) throw badRequest('Microsoft sign-in state did not match. Start the sign-in again.');
  const result = await client().acquireTokenByCode({ code: String(query.code || ''), scopes, redirectUri: ms.redirectUri, codeVerifier: pending.verifier });
  session.msAccount = { homeAccountId: result.account.homeAccountId, name: result.account.name, username: result.account.username };
}

export async function logout(session) {
  const id = session?.msAccount?.homeAccountId;
  delete session.msAccount;
  if (id && cca) {
    const cache = cca.getTokenCache();
    const account = await cache.getAccountByHomeId(id);
    if (account) await cache.removeAccount(account);
  }
}

async function accessToken(session) {
  client(); // throws a clear "not configured" error before asking the user to sign in
  const id = session?.msAccount?.homeAccountId;
  if (!id) throw new AppError(401, 'Sign in to OneDrive first.', { code: 'ONEDRIVE_SIGNIN' });
  const account = await client().getTokenCache().getAccountByHomeId(id);
  if (!account) { delete session.msAccount; throw new AppError(401, 'Your OneDrive session expired (the server may have restarted). Sign in again.', { code: 'ONEDRIVE_SIGNIN' }); }
  try {
    return (await client().acquireTokenSilent({ account, scopes })).accessToken;
  } catch {
    delete session.msAccount;
    throw new AppError(401, 'Your OneDrive session expired. Sign in again.', { code: 'ONEDRIVE_SIGNIN' });
  }
}

async function graph(session, pathAndQuery, { raw = false, headers = {} } = {}) {
  const token = await accessToken(session);
  const res = await fetch(`${GRAPH}${pathAndQuery}`, { headers: { Authorization: `Bearer ${token}`, ...headers }, redirect: 'follow' });
  if (!res.ok) {
    if (res.status === 401) throw new AppError(401, 'OneDrive rejected the sign-in. Sign in again.', { code: 'ONEDRIVE_SIGNIN' });
    if (res.status === 403) throw new AppError(403, 'Your Microsoft account does not have permission to open this item, or the app lacks the Files.Read.All permission. Ask the owner to share it with you, or upload the workbook manually.');
    if (res.status === 404) throw new AppError(404, 'The OneDrive item was not found. It may have been moved, deleted, or the link may not be shared with your account.');
    throw new AppError(502, `OneDrive returned an error (HTTP ${res.status}). Try again or upload the workbook manually.`);
  }
  return raw ? res : res.json();
}

const ITEM_FIELDS = 'id,name,size,file,folder,lastModifiedDateTime,parentReference,remoteItem,webUrl';

function toItem(it) {
  const remote = it.remoteItem; // items in "Shared with me" point at another drive
  const src = remote || it;
  return {
    id: src.id,
    driveId: src.parentReference?.driveId || it.parentReference?.driveId,
    name: it.name,
    isFolder: Boolean(src.folder),
    isWorkbook: !src.folder && /\.xlsx$/i.test(it.name),
    size: src.size ?? it.size ?? null,
    lastModified: src.lastModifiedDateTime || it.lastModifiedDateTime || null,
  };
}

/** List folders and .xlsx files. location: 'root' | 'shared' | {driveId,itemId}. */
export async function browse(session, { driveId, itemId, view } = {}) {
  let url;
  if (view === 'shared') url = `/me/drive/sharedWithMe?$select=${ITEM_FIELDS}`;
  else if (driveId && itemId) url = `/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}/children?$select=${ITEM_FIELDS}&$top=200`;
  else url = `/me/drive/root/children?$select=${ITEM_FIELDS}&$top=200`;
  const data = await graph(session, url);
  const items = (data.value || []).map(toItem).filter((i) => i.isFolder || i.isWorkbook);
  items.sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name));
  return { items };
}

export async function search(session, q) {
  const term = String(q || '').replace(/'/g, "''").slice(0, 100);
  if (!term) return { items: [] };
  const data = await graph(session, `/me/drive/root/search(q='${encodeURIComponent(term)}')?$select=${ITEM_FIELDS}&$top=50`);
  return { items: (data.value || []).map(toItem).filter((i) => i.isWorkbook) };
}

const ALLOWED_LINK_HOSTS = [/(^|\.)onedrive\.live\.com$/i, /^1drv\.ms$/i, /\.sharepoint\.com$/i, /^onedrive\.cloud\.microsoft$/i];

/** Resolve a OneDrive/SharePoint sharing or browser link to a drive item via /shares. */
export async function resolveLink(session, link) {
  let u;
  try { u = new URL(String(link || '').trim()); } catch { throw badRequest('Paste a full OneDrive or SharePoint link starting with https://'); }
  if (u.protocol !== 'https:' || !ALLOWED_LINK_HOSTS.some((re) => re.test(u.hostname))) {
    throw badRequest('Only OneDrive (onedrive.live.com, 1drv.ms) and SharePoint (*.sharepoint.com) links are supported.');
  }
  const shareId = `u!${Buffer.from(u.href, 'utf8').toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-')}`;
  let item;
  try {
    item = await graph(session, `/shares/${shareId}/driveItem?$select=${ITEM_FIELDS}`, { headers: { Prefer: 'redeemSharingLinkIfNecessary' } });
  } catch (err) {
    if (err.status === 401) throw err;
    throw new AppError(err.status || 400, `This link could not be opened through Microsoft Graph: ${err.message} Choose the file with "Browse OneDrive" instead, or upload it manually.`);
  }
  const resolved = toItem(item);
  if (resolved.isFolder) throw badRequest('The link points to a folder. Link to the .xlsx workbook itself, or browse to it.');
  if (!resolved.isWorkbook) throw badRequest(`"${resolved.name}" is not an .xlsx workbook.`);
  return resolved;
}

/** Fetch the latest metadata + content at generation time. Returns {buffer, name, lastModified}. */
export async function downloadWorkbook(session, { driveId, itemId }) {
  if (!driveId || !itemId || !/^[\w!.-]+$/.test(driveId) || !/^[\w!.-]+$/.test(itemId)) throw badRequest('Choose a OneDrive workbook first.');
  const base = `/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}`;
  const meta = toItem(await graph(session, `${base}?$select=${ITEM_FIELDS}`));
  if (!meta.isWorkbook) throw badRequest(`"${meta.name}" is not an .xlsx workbook.`);
  if (meta.size && meta.size > config.maxWorkbookBytes) throw badRequest(`"${meta.name}" is larger than ${config.maxWorkbookBytes / 1048576} MB.`);
  const res = await graph(session, `${base}/content`, { raw: true });
  const buffer = Buffer.from(await res.arrayBuffer());
  validateWorkbook(buffer, meta.name);
  return { buffer, name: meta.name, lastModified: meta.lastModified, size: buffer.length };
}
