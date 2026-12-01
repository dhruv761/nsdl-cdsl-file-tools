// In-memory fake of the Google Drive v3 client used by tests (no network).
import assert from 'node:assert/strict';

export const FOLDER = 'application/vnd.google-apps.folder';
export const SHEET = 'application/vnd.google-apps.spreadsheet';

export function fakeDrive(sheetBuffer) {
  let n = 0;
  const files = new Map([
    ['ROOT000000001', { id: 'ROOT000000001', name: 'Batch files', mimeType: FOLDER, parents: ['MYDRIVE00001'] }],
    ['FOLDERMG0001', { id: 'FOLDERMG0001', name: 'Manual generated files', mimeType: FOLDER, parents: ['ROOT000000001'] }],
    ['FOLDERMR0001', { id: 'FOLDERMR0001', name: 'Manual response files', mimeType: FOLDER, parents: ['ROOT000000001'] }],
    ['FOLDERNSDL01', { id: 'FOLDERNSDL01', name: 'NSDL', mimeType: FOLDER, parents: ['FOLDERMG0001'] }],
    ['FOLDERIDT001', { id: 'FOLDERIDT001', name: 'IDT', mimeType: FOLDER, parents: ['FOLDERNSDL01'] }],
    ['OUTSIDE00001', { id: 'OUTSIDE00001', name: 'Private', mimeType: FOLDER, parents: ['MYDRIVE00001'] }],
    ['SHEET0000001', { id: 'SHEET0000001', name: 'NSDL Ops Input', mimeType: SHEET, modifiedTime: '2026-11-30T10:00:00Z', parents: ['MYDRIVE00001'] }],
  ]);
  const uploads = [];
  const notFound = () => Object.assign(new Error('File not found'), { code: 404 });
  const parseQ = (q) => ({
    parent: /'([^']+)' in parents/.exec(q)?.[1],
    name: /name = '((?:\\'|[^'])*)'/.exec(q)?.[1]?.replace(/\\'/g, "'"),
    folderOnly: q.includes(`mimeType = '${FOLDER}'`),
    sheets: q.includes(SHEET),
  });
  const readStream = async (s) => { const chunks = []; for await (const c of s) chunks.push(Buffer.from(c)); return Buffer.concat(chunks); };
  const drive = {
    failWith: null,
    uploads,
    files: {
      async get({ fileId, alt }) {
        if (drive.failWith) throw drive.failWith;
        const f = files.get(fileId);
        if (!f) throw notFound();
        if (alt === 'media') return { data: f.content };
        return { data: { ...f, webViewLink: `https://drive.google.com/drive/folders/${f.id}` } };
      },
      async list({ q }) {
        const p = parseQ(q);
        let out = [...files.values()].filter((f) => !f.trashed);
        if (p.parent) out = out.filter((f) => f.parents?.includes(p.parent));
        if (p.folderOnly) out = out.filter((f) => f.mimeType === FOLDER);
        if (p.name !== undefined) out = out.filter((f) => f.name === p.name);
        if (p.sheets) out = out.filter((f) => f.mimeType === SHEET);
        return { data: { files: out } };
      },
      async export({ fileId, mimeType }) {
        assert.equal(mimeType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        if (!files.has(fileId)) throw notFound();
        return { data: sheetBuffer.buffer.slice(sheetBuffer.byteOffset, sheetBuffer.byteOffset + sheetBuffer.length) };
      },
      async create({ requestBody, media }) {
        const id = `NEW${String(++n).padStart(9, '0')}`;
        const content = media ? await readStream(media.body) : undefined;
        files.set(id, { id, ...requestBody, content });
        if (media) uploads.push({ id, name: requestBody.name, parent: requestBody.parents[0], content });
        return { data: { id, name: requestBody.name, webViewLink: `https://drive.google.com/file/d/${id}/view` } };
      },
      async update({ fileId, media }) {
        const f = files.get(fileId);
        f.content = await readStream(media.body);
        uploads.push({ id: fileId, name: f.name, parent: f.parents[0], content: f.content, replaced: true });
        return { data: { id: fileId, name: f.name, webViewLink: `https://drive.google.com/file/d/${fileId}/view` } };
      },
    },
    permissions: { async create() { throw new Error('sharing must not be applied when GOOGLE_DRIVE_SHARE_MODE=none'); } },
    files_: files,
  };
  return drive;
}

