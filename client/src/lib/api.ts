// Thin client for the local backend. Every mutating call carries the custom header the
// server requires (CSRF guard). No credentials or tokens are ever handled here.

export type Depository = 'NSDL' | 'CDSL';
export type OperationId = 'batch' | 'response';

export interface Category { id: string; label: string; code: string; sheet: string | null; unavailable: string | null }
export interface Operation { label: string; description: string; template: string; supportsTestRejection: boolean; allowAll: boolean; categories: Category[] }
export interface CatalogResponse {
  catalog: Record<Depository, { label: string; operations: Record<OperationId, Operation> }>;
  hosted: boolean;
  limits: { workbookMb: number; textFileMb: number };
  onedrive: OneDriveStatus;
  gdrive: GDriveStatus;
  driveDateFormat: string;
}
export interface OneDriveStatus { configured: boolean; signedIn: boolean; account: { name: string; username: string } | null }
export interface GDriveStatus { connected: boolean; configured: boolean; canDisconnect: boolean; tokenExpired?: boolean; authMode: string | null; needsConnect: boolean; canConnect: boolean; problems: string[]; sharing: string }
export interface SheetItem { id: string; name: string; kind: 'google-sheet' | 'xlsx'; lastModified: string | null; size: number | null }
export interface FolderList { parentId: string; isRoot: boolean; folders: { id: string; name: string }[] }
export interface DriveItem { id: string; driveId: string; name: string; isFolder: boolean; isWorkbook: boolean; size: number | null; lastModified: string | null }

export interface LogLine { level: 'info' | 'success' | 'skip' | 'warning' | 'error'; stream: string; text: string }
export interface ErrorLocation { sheet: string; field: string | null; row: number | null; column: string | null; cell: string | null; columnCertain: boolean }
export interface GenError { message: string; sheet?: string; location: ErrorLocation | null; transaction?: number | null; field?: string | null }
export interface GeneratedFile { name: string; originalName: string; folder: string; size: number; url: string; preview: string; contentBase64: string }
export interface SourceInfo { kind: 'upload' | 'onedrive' | 'gsheets' | 'batch-file'; name: string; size?: number; lastModified?: string | null }
export interface GenerateResponse { id: string; status: 'success' | 'partial' | 'failed'; source: SourceInfo; files: GeneratedFile[]; logs: LogLine[]; errors: GenError[]; warnings: { message: string; location: ErrorLocation | null }[] }
export interface InspectResponse { source: SourceInfo; sheetNames: string[]; sheets: { name: string; present: boolean; populatedColumns: string[] }[]; response: { transactions?: number; error?: string } | null }

export interface CompareRow { record: number | null; field: string; position: number | null; expected: string; actual: string; expectedLength: string | null; actualLength: string | null; issue: string }
export interface ByteFacts { bytes: number; bom: boolean; lineEndings: string; finalNewline: boolean; nonAscii: boolean }
export interface CompareResponse {
  comparator: { id: string; label: string; note: string };
  status: 'pass' | 'fail' | 'error';
  error: string | null;
  counts: { expectedRecords: number; actualRecords: number; recordsWithDifferences: number; lengthMismatches: number; characterMismatches: number };
  rows: CompareRow[];
  reportText: string;
  exact: { identical: boolean; system: ByteFacts; manual: ByteFacts };
  files: { system: { name: string; text: string }; manual: { name: string; text: string } };
  orderFree: OrderFreeResult | { unsupported: true } | null;
}
export interface OrderFreeResult {
  status: 'pass' | 'fail'; kind: string; masked: string | null; moved: number;
  fixed: { label: string; systemLine?: number; manualLine?: number | null; system: string; manual?: string; equal: boolean; diffs: { position: number; expected: string; actual: string }[] }[];
  pairs: { system: number; manual: number; identical: boolean; moved: boolean; diffs: { position: number; expected: string; actual: string }[] }[];
  unmatchedSystem: number[]; unmatchedManual: number[]; alignedManualText: string; reportText: string;
}
export interface HistoryItem {
  id: string; at: string; type: 'generate' | 'compare' | 'drive-upload'; status: string; title: string;
  depository?: Depository; operation?: string; category?: string; source?: SourceInfo;
  files?: { name: string; originalName?: string; folder?: string; size: number }[]; links?: { name: string; link: string }[]; errorCount?: number;
}
export interface UploadResult { folderPath: string; folderLink: string | null; createdFolder: boolean; files: { name: string; id: string; link: string; replaced: boolean; sharedWith: number }[]; sharing: string }
export interface WorkbookHelp { [key: string]: { template: string; sheets: { category: string; sheet: string; fields: { label: string; row: number; help: string; requirement: string }[] }[] } }

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

async function handle<T>(res: Response): Promise<T> {
  let body: any = null;
  try { body = await res.json(); } catch { /* non-JSON */ }
  if (res.status === 401 && body?.code === 'LOGIN_REQUIRED') window.dispatchEvent(new Event('auth-required'));
  if (!res.ok) throw new ApiError(body?.error || `Request failed (HTTP ${res.status}).`, res.status, body?.code);
  return body as T;
}

const HEADERS = { 'X-Requested-With': 'file-tools' };

export const api = {
  get: <T>(url: string) => fetch(url, { credentials: 'same-origin' }).then((r) => handle<T>(r)),
  postJson: <T>(url: string, body: unknown) => fetch(url, {
    method: 'POST', credentials: 'same-origin', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then((r) => handle<T>(r)),
  postForm: <T>(url: string, form: FormData) => fetch(url, { method: 'POST', credentials: 'same-origin', headers: HEADERS, body: form }).then((r) => handle<T>(r)),
};

export const fmtBytes = (n?: number | null) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const fmtDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

/** Trigger a browser download for a same-origin URL. */
export function download(url: string, name: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Download exact bytes (base64) under the given name, without asking the server again. */
export function downloadBytes(base64: string, name: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/plain' }));
  download(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function bytesToFile(base64: string, name: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type: 'text/plain' });
}

// ---- Response from a batch file --------------------------------------------------------
export interface FieldSpec { key: string; label: string; help: string; value?: string; pattern?: string; max?: number }
export interface BatchInfo {
  depository: Depository;
  detected: { category: string; label: string };
  matchesCategory: boolean;
  header: Record<string, string | number>;
  format: {
    kind: 'nsdl-instruction' | 'nsdl-pledge' | 'cdsl';
    error: { message: { label: string; help: string; max: number } | null; code: { label: string; help: string; max: number } | null };
    fileFields: FieldSpec[];
    rowFields: FieldSpec[];
  };
  transactions: { n: number; summary: Record<string, string>; defaults: Record<string, string> }[];
}
export interface Decision { outcome: 'S' | 'F'; errorMessage: string; errorCode: string; values: Record<string, string> }
