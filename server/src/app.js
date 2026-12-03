import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import multer from 'multer';
import { config, TEMPLATES_DIR, SERVER_ROOT } from './config.js';
import { publicCatalog, findCategory, CATALOG } from './catalog.js';
import { AppError, asyncRoute, badRequest, errorHandler } from './lib/errors.js';
import { validateWorkbook, describeWorkbook, requireSheet, locateError, fieldLabels, labelForKeyInMessage } from './lib/workbook.js';
import { describeBatch, buildResponseWorkbook } from './responses/fromBatch.js';
import { safeFileName } from './lib/sanitize.js';
import * as history from './lib/history.js';
import { generate, previewResponse } from './generators/index.js';
import { compareFiles, validateTextFile } from './compare/index.js';
import * as onedrive from './integrations/onedrive.js';
import * as gdrive from './integrations/gdrive.js';
import { authStatusProblem, isAuthenticated, login, loginRequired, logout, requireAuth } from './lib/auth.js';

const workbookUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxWorkbookBytes, files: 1, fields: 20 } });
const textUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxTextFileBytes, files: 10, fields: 20 } });

// Google Sheets have no extension; they are exported as .xlsx before validation.
const xlsxName = (name) => (/\.xlsx$/i.test(name) ? name : `${name}.xlsx`);

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Hosted behind Vercel's proxy: trust its X-Forwarded-* so req.secure / req.ip are right.
  app.set('trust proxy', config.isHosted ? 1 : 'loopback');
  app.use(express.json({ limit: '100kb' }));
  app.use(session({
    name: 'filetools.sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.appBaseUrl.startsWith('https://'), maxAge: 8 * 3600 * 1000 },
  }));
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    next();
  });

  // Basic CSRF protection: state-changing API calls must carry a custom header, which a
  // cross-site form or image request cannot add without a CORS preflight (never granted).
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.get('X-Requested-With') !== 'file-tools') {
      return res.status(403).json({ error: 'Request rejected (missing client header).' });
    }
    next();
  });

  const api = express.Router();

  api.get('/health', (req, res) => res.json({ ok: true }));

  // ---- Login (required when APP_PASSWORD is set, and always when hosted) -------------
  api.get('/auth/status', (req, res) => res.json({
    required: loginRequired(), authenticated: isAuthenticated(req), problem: authStatusProblem(),
  }));
  api.post('/auth/login', login);
  api.post('/auth/logout', logout);
  api.use(requireAuth);

  api.get('/catalog', (req, res) => {
    res.json({
      catalog: publicCatalog(),
      hosted: config.isHosted,
      limits: { workbookMb: config.maxWorkbookBytes / 1048576, textFileMb: config.maxTextFileBytes / 1048576 },
      onedrive: onedrive.status(req.session),
      gdrive: gdrive.status(),
      driveDateFormat: config.google.dateFolderFormat,
    });
  });

  // ---- Templates & workbook help ------------------------------------------------------
  const templateFiles = new Set(Object.values(CATALOG).flatMap((d) => Object.values(d.operations).map((o) => o.template)));
  api.get('/templates/:name', (req, res, next) => {
    const name = req.params.name;
    if (!templateFiles.has(name)) return next(new AppError(404, 'Template not found.'));
    res.download(path.join(TEMPLATES_DIR, name), name);
  });

  let helpCache;
  api.get('/help/workbooks', asyncRoute(async (req, res) => {
    if (!helpCache) {
      helpCache = {};
      for (const [depId, dep] of Object.entries(CATALOG)) {
        for (const [opId, op] of Object.entries(dep.operations)) {
          const file = path.join(TEMPLATES_DIR, op.template);
          const wb = fs.existsSync(file) ? validateWorkbook(fs.readFileSync(file), op.template) : null;
          helpCache[`${depId}.${opId}`] = {
            template: op.template,
            sheets: op.categories.filter((c) => c.sheet).map((c) => ({
              category: c.id, sheet: c.sheet,
              fields: wb && wb.Sheets[c.sheet] ? fieldLabels(wb, c.sheet) : [],
            })),
          };
        }
      }
    }
    res.json(helpCache);
  }));

  // ---- Workbook acquisition (manual upload or OneDrive) --------------------------------
  async function acquireWorkbook(req) {
    const source = req.body.source || (req.file ? 'upload' : '');
    if (source === 'gsheets') {
      const dl = await gdrive.downloadWorkbook(req.body.fileId);
      return { buffer: dl.buffer, source: { kind: 'gsheets', name: dl.name, lastModified: dl.lastModified, size: dl.size } };
    }
    if (source === 'onedrive') {
      const dl = await onedrive.downloadWorkbook(req.session, { driveId: req.body.driveId, itemId: req.body.itemId });
      return { buffer: dl.buffer, source: { kind: 'onedrive', name: dl.name, lastModified: dl.lastModified, size: dl.size } };
    }
    if (!req.file) throw badRequest('Choose a workbook to upload, or select one from OneDrive.');
    const name = safeFileName(req.file.originalname, 'workbook.xlsx');
    validateWorkbook(req.file.buffer, name, req.file.mimetype);
    return { buffer: req.file.buffer, source: { kind: 'upload', name, size: req.file.size, lastModified: req.body.lastModified || null } };
  }

  function readChoice(body) {
    const found = findCategory(body.depository, body.operation, body.category);
    if (!found) throw badRequest('Choose a depository, operation and transaction category.');
    return found;
  }

  api.post('/workbook/inspect', workbookUpload.single('workbook'), asyncRoute(async (req, res) => {
    const { op, category } = readChoice(req.body);
    const { buffer, source } = await acquireWorkbook(req);
    const wb = validateWorkbook(buffer, xlsxName(source.name));
    const sheets = category.sheet ? [category.sheet] : (op.generatorSheets || []);
    const info = describeWorkbook(wb, sheets);
    let response = null;
    if (req.body.operation === 'response' && category.sheet && wb.Sheets[category.sheet]) {
      response = await previewResponse({ ...req.body, workbookBuffer: buffer });
    }
    res.json({ source, ...info, response });
  }));

  api.post('/generate', workbookUpload.single('workbook'), asyncRoute(async (req, res) => {
    const { dep, op, category } = readChoice(req.body);
    if (category.unavailable) throw badRequest(category.unavailable);
    const { buffer, source } = await acquireWorkbook(req);
    const wb = validateWorkbook(buffer, xlsxName(source.name));
    if (category.sheet && !op.generatorSheets) requireSheet(wb, category.sheet);

    const result = await generate({ ...req.body, workbookBuffer: buffer });
    const errors = result.errors.map((e) => ({ ...e, location: locateError(e.message, wb, e.sheet || category.sheet) }));
    const warnings = result.logs.filter((l) => l.level === 'warning').map((l) => ({ message: l.text, location: locateError(l.text, wb, category.sheet) }));
    await sendResult(res, { body: req.body, dep, op, category, source, result, errors, warnings });
  }));

  // ---- Response file built from a batch file (no response workbook) -----------------
  function readBatchUpload(req) {
    const f = req.file;
    if (!f) throw badRequest('Choose the batch file the response is for.');
    const name = safeFileName(f.originalname, 'batch.txt');
    validateTextFile(f.buffer, name, config.maxTextFileBytes);
    return { buffer: f.buffer, name };
  }

  api.post('/response/inspect', textUpload.single('batch'), asyncRoute(async (req, res) => {
    const { buffer } = readBatchUpload(req);
    res.json(describeBatch({ depository: req.body.depository, category: req.body.category, buffer }));
  }));

  api.post('/response/generate', textUpload.single('batch'), asyncRoute(async (req, res) => {
    const { dep, op, category } = readChoice({ ...req.body, operation: 'response' });
    const { buffer, name } = readBatchUpload(req);
    let decisions; let fileValues;
    try { decisions = JSON.parse(req.body.decisions || '[]'); fileValues = JSON.parse(req.body.fileValues || '{}'); }
    catch { throw badRequest('Invalid response choices.'); }
    const { workbookBuffer } = buildResponseWorkbook({ depository: req.body.depository, category: category.id, buffer, decisions, fileValues });
    const result = await generate({ depository: req.body.depository, operation: 'response', category: category.id, workbookBuffer });
    // Generator messages say "trade N"; here that is transaction N of the batch file.
    const errors = result.errors.map((e) => {
      const m = /(?:trade|transaction) (\d+)/i.exec(e.message);
      const label = labelForKeyInMessage(e.message);
      return { message: e.message, location: null, transaction: m ? Number(m[1]) : null, field: label };
    });
    const source = { kind: 'batch-file', name, size: buffer.length };
    await sendResult(res, { body: { ...req.body, operation: 'response' }, dep, op, category, source, result, errors, warnings: [] });
  }));

  async function sendResult(res, { body, dep, op, category, source, result, errors, warnings }) {
    // Two sheets can yield the SAME generator file name (e.g. CDSL BO-BO and IDT with the
    // same Business Date and running serial; the CLI only separates them by sub-folder).
    // Names are kept exactly as generated; flag the clash instead of renaming.
    const byName = new Map();
    for (const f of result.files) byName.set(f.name, [...(byName.get(f.name) || []), f.folder || '(root)']);
    for (const [name, folders] of byName) {
      if (folders.length > 1) {
        warnings.push({
          message: `${folders.length} files have the same name "${name}" (generator sub-folders: ${folders.join(', ')}). ` +
            'They will overwrite each other in one folder. For CDSL, give each sheet its own "File Extension / Running Serial" (the serial must be unique per upload file).',
          location: null,
        });
      }
    }
    const id = history.newId();
    const stored = result.files.length ? await history.saveRunFiles(id, result.files) : [];
    const status = result.ok ? 'success' : result.partial ? 'partial' : 'failed';
    await history.addEntry({
      id, type: 'generate', status,
      depository: body.depository, operation: body.operation, category: category.id,
      title: `${dep.label} ${op.label} · ${category.label}`,
      source, files: stored, errorCount: errors.length,
    });
    res.json({
      id, status, source,
      files: stored.map((f, i) => ({
        ...f,
        url: `/api/runs/${id}/files/${encodeURIComponent(f.name)}`,
        preview: result.files[i].content.toString('utf8').slice(0, 200000),
        // Exact bytes, so the browser can download / send to Drive without the server's
        // history (which is per-instance and temporary on Vercel).
        contentBase64: result.files[i].content.toString('base64'),
      })),
      logs: result.logs, errors, warnings,
    });
  }

  api.get('/runs/:id/files/:name', asyncRoute(async (req, res) => {
    const buf = await history.readRunFile(req.params.id, req.params.name);
    if (!buf) throw new AppError(404, 'File not found. It may have been removed from history.');
    // Download under the generator's own file name, not the internal storage name.
    const meta = (await history.getEntry(req.params.id))?.files?.find((f) => f.name === req.params.name);
    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.attachment(safeFileName(meta?.originalName || req.params.name));
    res.send(buf);
  }));

  api.get('/history', asyncRoute(async (req, res) => {
    res.json({ items: await history.listEntries(Math.min(Number(req.query.limit) || 50, 200)) });
  }));

  // ---- Comparison ---------------------------------------------------------------------
  api.post('/compare', textUpload.fields([{ name: 'system', maxCount: 1 }, { name: 'manual', maxCount: 1 }]), asyncRoute(async (req, res) => {
    const sys = req.files?.system?.[0];
    const man = req.files?.manual?.[0];
    if (!sys || !man) throw badRequest('Upload both the system-generated and the manually generated file.');
    const system = { name: safeFileName(sys.originalname, 'system.txt'), content: sys.buffer };
    const manual = { name: safeFileName(man.originalname, 'manual.txt'), content: man.buffer };
    validateTextFile(system.content, system.name, config.maxTextFileBytes);
    validateTextFile(manual.content, manual.name, config.maxTextFileBytes);
    const result = await compareFiles({ system, manual, depository: req.body.depository, fileKind: req.body.fileKind, ignoreOrder: req.body.ignoreOrder === 'true' });
    await history.addEntry({
      id: history.newId(), type: 'compare', status: result.orderFree?.status || result.status,
      depository: req.body.depository, operation: req.body.fileKind,
      title: `Compare ${system.name} ↔ ${manual.name}`,
      summary: result.counts,
    });
    res.json(result);
  }));

  // ---- OneDrive -----------------------------------------------------------------------
  api.get('/onedrive/status', (req, res) => res.json(onedrive.status(req.session)));
  api.get('/onedrive/login', asyncRoute(async (req, res) => {
    req.session.returnTo = typeof req.query.returnTo === 'string' && req.query.returnTo.startsWith('/') && !req.query.returnTo.startsWith('//') ? req.query.returnTo : '/';
    res.redirect(await onedrive.loginUrl(req.session));
  }));
  api.get('/onedrive/callback', async (req, res) => {
    const back = req.session.returnTo || '/';
    delete req.session.returnTo;
    try {
      await onedrive.handleCallback(req.session, req.query);
      res.redirect(`${config.appBaseUrl}${back}${back.includes('?') ? '&' : '?'}onedrive=connected`);
    } catch (err) {
      console.error('[onedrive] sign-in failed:', err?.errorCode || err?.message);
      const msg = err?.expose ? err.message : 'Microsoft sign-in failed.';
      res.redirect(`${config.appBaseUrl}${back}${back.includes('?') ? '&' : '?'}onedrive_error=${encodeURIComponent(msg)}`);
    }
  });
  api.post('/onedrive/logout', asyncRoute(async (req, res) => { await onedrive.logout(req.session); res.json({ ok: true }); }));
  api.get('/onedrive/browse', asyncRoute(async (req, res) => {
    res.json(await onedrive.browse(req.session, { driveId: req.query.driveId, itemId: req.query.itemId, view: req.query.view }));
  }));
  api.get('/onedrive/search', asyncRoute(async (req, res) => res.json(await onedrive.search(req.session, req.query.q))));
  api.post('/onedrive/resolve', asyncRoute(async (req, res) => res.json(await onedrive.resolveLink(req.session, req.body?.link))));

  // ---- Google Drive -------------------------------------------------------------------
  const localPath = (p) => (typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') ? p : '/drive');
  api.get('/gdrive/status', (req, res) => res.json(gdrive.status()));
  api.get('/gdrive/oauth/start', asyncRoute(async (req, res) => res.redirect(gdrive.connectUrl(req.session, localPath(req.query.returnTo)))));
  api.get('/gdrive/oauth/callback', async (req, res) => {
    const back = localPath(req.session.googleReturnTo);
    delete req.session.googleReturnTo;
    const sep = back.includes('?') ? '&' : '?';
    try {
      await gdrive.handleConnectCallback(req.session, req.query);
      res.redirect(`${config.appBaseUrl}${back}${sep}gdrive=connected`);
    } catch (err) {
      console.error('[gdrive] connect failed:', err?.message);
      res.redirect(`${config.appBaseUrl}${back}${sep}gdrive_error=${encodeURIComponent(err?.expose ? err.message : 'Google sign-in failed.')}`);
    }
  });
  api.post('/gdrive/disconnect', asyncRoute(async (req, res) => { await gdrive.disconnect(); res.json({ ok: true }); }));
  api.get('/gsheets/list', asyncRoute(async (req, res) => res.json(await gdrive.listSheets(req.query.q))));
  api.post('/gsheets/resolve', asyncRoute(async (req, res) => res.json(await gdrive.resolveSheet(req.body?.link))));
  api.get('/gdrive/folders', asyncRoute(async (req, res) => res.json(await gdrive.listFolders(typeof req.query.parentId === 'string' ? req.query.parentId : ''))));

  api.post('/gdrive/upload', textUpload.array('files', 10), asyncRoute(async (req, res) => {
    const files = [];
    for (const f of req.files || []) {
      const name = safeFileName(f.originalname);
      validateTextFile(f.buffer, name, config.maxTextFileBytes);
      files.push({ name, content: f.buffer });
    }
    let runFiles = [];
    try { runFiles = JSON.parse(req.body.runFiles || '[]'); } catch { throw badRequest('Invalid file selection.'); }
    for (const rf of Array.isArray(runFiles) ? runFiles.slice(0, 10) : []) {
      const buf = await history.readRunFile(String(rf.runId), String(rf.name));
      if (!buf) throw badRequest(`"${rf.name}" is no longer available in history.`);
      const meta = (await history.getEntry(String(rf.runId)))?.files?.find((f) => f.name === rf.name);
      files.push({ name: safeFileName(meta?.originalName || rf.name), content: buf });
    }
    if (!files.length) throw badRequest('Choose at least one file to upload.');
    let folderPath = [];
    try { folderPath = JSON.parse(req.body.folderPath || '[]').map(String).slice(0, 10); } catch { folderPath = []; }
    const result = await gdrive.uploadFiles({
      files, folderId: req.body.folderId, newFolderName: req.body.newFolderName || '', folderPath,
      conflict: req.body.conflict === 'replace' ? 'replace' : 'keep-both',
    });
    await history.addEntry({
      id: history.newId(), type: 'drive-upload', status: 'success',
      depository: req.body.depository, category: req.body.category,
      title: `Uploaded ${result.files.length} file(s) to ${result.folderPath}`,
      links: result.files.map((f) => ({ name: f.name, link: f.link })),
    });
    res.json(result);
  }));

  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // Serve the built React app when present (single-port local "production" mode).
  const dist = path.resolve(SERVER_ROOT, '..', 'client', 'dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false }));
    app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
