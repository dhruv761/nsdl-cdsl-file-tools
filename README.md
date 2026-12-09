# NSDL & CDSL File Tools

A local-first web app for PreListo operations to **generate**, **validate/compare** and **share** NSDL and CDSL batch and response files from Excel workbooks or Google Sheets.

- **React** (Vite + TypeScript) frontend, **Node.js** (Express) backend.
- The file formats come only from the existing generator projects, which are copied **unmodified** into `server/vendor/`. The app does not reimplement any file-format logic. Tests check that its output is byte-identical to the original command-line tools.
- Optional **Google** integration: read input from Google Sheets and upload results into your Drive folders with shareable links. **OneDrive** loading is also available. Both run only on the backend, and generation and comparison work without them.

Response files are built from the **batch file** they answer: you only choose Success/Fail and error details per transaction (field mapping: [docs/RESPONSE_MAPPING.md](docs/RESPONSE_MAPPING.md)).

See [docs/FINDINGS.md](docs/FINDINGS.md) for the inspection report: what each generator supports, and where the generators and specifications disagree.

---

## 1. Prerequisites

- Node.js **20.6 or newer** (tested on Node 24) and npm.
- Windows, macOS or Linux. No database is needed.

## 2. Install and run locally

```powershell
npm install
npm run dev
```

- Web app: http://localhost:5173 (Vite dev server; it proxies `/api` to the backend)
- API: http://127.0.0.1:4000 (bound to loopback only)

Optional configuration: copy `server/.env.example` to `server/.env` and fill in what you need. Every setting is optional.

Other commands:

| Command | What it does |
|---|---|
| `npm test` | Backend tests (byte-equality with the original CLIs, API validation, comparison) and the client type check |
| `npm run build` then `npm start` | Single-port mode: the API serves the built UI at http://localhost:4000 (set `APP_BASE_URL=http://localhost:4000`) |
| `npm run sync:generators` | Re-copies the generator sources into `server/vendor/` (needs the `*_SOURCE_DIR` variables). Add `-- --check` to only report differences |
| `npm run templates` | Rebuilds the blank Excel templates in `server/templates/` from the source workbooks |

## 3. Using the app

| Area | What you can do |
|---|---|
| **NSDL** / **CDSL** | Pick the file type (batch/upload or response) and a transaction category. Pick a Google Sheet, upload an .xlsx, or (if configured) pick one from OneDrive, check the sheet summary, then **Generate and download**. Errors show the sheet, field, row and column where they can be identified. Fix the workbook and run again; the server does not need restarting. |
| **Compare** | Upload a system-generated file and a manually generated file. The existing `compare.js` runs and gives pass/fail, counts and the discrepancy table. Exact-byte checks (line endings, BOM, final newline) are shown separately. A Diffchecker-style side-by-side or unified diff follows, with a switch between **Exact** and **Line endings normalised (as the comparator does)**. Replace either file and compare again as often as needed. |
| **Drive uploads** | Pick group → depository → category from your existing Drive folders (pre-selected by name), choose or create the date folder, then upload local files or files generated in the app and copy the shareable link. |
| **History** | Recent generations, comparisons and uploads. Generated files can be downloaded again. Stored in `server/.data/`. |

### Supported generator workflows

| Depository | File type | Categories (sheet name) | Output name |
|---|---|---|---|
| NSDL | Batch upload | BO-to-BO 904 (`BO-to-BO`), IDT 925 (`IDT (NSDL to CDSL)`), Pledge Invocation 910 (`Pledge Invocation`), or all populated sheets | `bo-to-bo-<batch>.txt`, `idt-<batch>.txt`, `pledge-invocation-<batch>.txt` |
| NSDL | Response | BO-to-BO 904, IDT 925, Pledge Invocation 908, Pledge Closure 908 (sheets with the same names); optional test rejection | `<batch>.txt` |
| CDSL | Common Upload | BO-to-BO 05 (`BO-to-BO`), IDT 04 (`IDT (NSDL to CDSL)`), Pledge Invocation/Confiscation 07/C (`Pledge Invocation`), Un-pledge 07/U (`Pledge Release-Closure`), or all sheets | `18<BO ID>.<DDMMYYYY>.<serial>.txt` |
| CDSL | DPM6 response | BO-to-BO 05 (`BO-to-BO (05)`), IDT 04 (`IDT (04)`), Pledge Invocation 07/C (`Pledge Invocation (07-C)`) | `CDSL BO-BO.txt`, `CDSL IDT.txt`, `CDSL Pledge Confiscation.txt` |

The UI shows these as **not available**, with the reason:

- **NSDL Pledge Closure 911 batch**: in the specification, but not implemented by the generator.
- **CDSL 07/U response**: the generator's CLI has no output filename for it.

### Required Excel format

Every generator reads a sheet as a key/value grid:

- **Column A**: field label. Do not rename labels.
- **Columns B–C**: guidance only.
- **Column D onward**: one trade per column (D = trade 1, E = trade 2, …).
- Sheet names must match exactly.
- Enter IDs and dates as text so leading zeroes are kept.
- Date formats:
  - NSDL: `YYYYMMDD`, with file creation date/time as `YYYYMMDDHHMM`.
  - CDSL: `DDMMYYYY`.

Each generator page has a **Download blank template** link and a **Required workbook structure** panel. Both are built from `server/templates/`, so they always list the generator's real labels. The app never writes to your workbook.

When you choose one category for a batch generator, the app runs the original `generate.js` against that sheet only. It does this through a preload hook (`server/src/generators/sheet-filter-hook.cjs`) that hands the generator empty copies of the other sheets, in memory only. Errors on other sheets therefore cannot block your file. **All populated sheets** runs the generator exactly as its command line does.

## 4. OneDrive / Microsoft Graph setup (optional; skip if you use Google)

The app uses the delegated **authorization-code flow with PKCE** through MSAL Node, so it can open private workbooks the signed-in user can access.

1. Microsoft Entra admin center → **App registrations → New registration**.
   - Supported account types: your organisation only, or include personal accounts if needed.
   - Redirect URI: platform **Web**, `http://localhost:5173/api/onedrive/callback`. For single-port mode use `http://localhost:4000/api/onedrive/callback`.
2. **Certificates & secrets** → new client secret. Copy the *value*.
3. **API permissions** → Microsoft Graph → *Delegated*: `User.Read`, `Files.Read.All` and `offline_access`. Grant admin consent if your tenant requires it. `Files.Read` alone is enough if you only open your own files, not shared links.
4. In `server/.env`, set `MS_CLIENT_ID`, `MS_CLIENT_SECRET` and `MS_TENANT_ID` (`organizations`, `common` or your tenant ID). Optionally set `MS_REDIRECT_URI` and `SESSION_SECRET`.

How it behaves:

- **Sign in** from the workbook panel, then either paste a OneDrive/SharePoint link or browse *My files* / *Shared with me* / search.
- Links are resolved with Graph `/shares/{id}/driveItem`. A sharing link is never downloaded directly.
- The workbook's metadata and content are fetched again **every time you generate**, so you always get the latest version. The file name and last-modified date are shown.
- If a link cannot be resolved, or you lack permission, you get a clear message and can upload the file manually instead.
- Tokens stay in the server's in-memory MSAL cache. The browser only has an http-only session cookie. Download URLs and tokens are never sent to the browser or logged.
- After a server restart, sign in again.

## 5. Google setup: Sheets input and Drive uploads (recommended)

One Google connection does both jobs:

- **Input:** read a **Google Sheet** (or an `.xlsx` stored in Drive) at generation time. Drive exports it as `.xlsx` and the unmodified generators read it exactly like an Excel workbook.
- **Output:** upload files into your **existing** Drive folder tree and return a shareable link.

The app reads the real sub-folders under `GOOGLE_DRIVE_ROOT_FOLDER_ID` (file group → depository → category) and pre-selects the ones whose names match. The only folder it creates is the date folder you choose (format `GOOGLE_DRIVE_DATE_FORMAT`, default `DD-MM-YYYY`). It refuses any folder outside the root.

### Personal Google account (OAuth), step by step

1. Go to https://console.cloud.google.com, open the project picker → **New project** → `PreListo File Tools` → **Create**.
2. **APIs & Services → Library → Google Drive API → Enable**. This one API covers reading Sheets (via export) and uploading.
3. Go to **Google Auth Platform** (OAuth consent screen) → **Get started**:
   - App name: `PreListo File Tools`; support email: yours.
   - **Audience: External** (personal accounts cannot pick Internal).
   - Contact email → **Create**.
4. Go to **Audience → Test users → Add users** and add the Gmail account that owns the sheet and the folders.
5. **Avoid the weekly expiry:** while the app is in *Testing*, Google revokes the connection every 7 days. Under **Audience**, click **Publish app** (status *In production*). Verification is not needed for your own use: Google shows an "unverified app" warning at sign-in, and the app is limited to 100 users.
6. Go to **Clients → Create client → Web application**:
   - **Authorized redirect URI:** `http://localhost:5173/api/gdrive/oauth/callback`. Add `http://localhost:4000/api/gdrive/oauth/callback` too if you use single-port mode.
   - Click **Create** and copy the **Client ID** and **Client secret** into `server\.env`. Never paste them into chats or commit them.
7. Fill in `server\.env`:
   ```
   GOOGLE_AUTH_MODE=oauth
   GOOGLE_OAUTH_CLIENT_ID=<Client ID>
   GOOGLE_OAUTH_CLIENT_SECRET=<Client secret>
   GOOGLE_DRIVE_ROOT_FOLDER_ID=<ID from https://drive.google.com/drive/folders/<ID>>
   GOOGLE_DRIVE_SHARE_MODE=none
   ```
8. Restart `npm run dev`, open **Drive uploads → Connect Google**, sign in, then:
   - On the "Google hasn't verified this app" screen: **Advanced → Go to PreListo File Tools (unsafe)**. It is your own app.
   - Click **Allow**.
   
   The refresh token is stored only in `server/.data/google-token.json`, which is git-ignored.

The app needs the full `drive` scope because it must read your existing sheets and folders. The narrower `drive.file` scope only sees files the app itself created.

### Using it

- **NSDL / CDSL page → Input workbook → Google Sheets:** paste the sheet link, or use **Choose from Drive**. Each run fetches the latest version and shows its last-modified time.
- The sheet must follow the same layout as the Excel templates: same tab names, labels in column A, trades from column D. In Google Sheets, set ID and date columns to **Format → Number → Plain text** so leading zeroes are kept.
- **Send to Drive / Drive uploads:** check the pre-selected folders, choose the date folder (new, existing, custom name, or none), then **Upload and get link**.

**Who can open the links** (`GOOGLE_DRIVE_SHARE_MODE`):

- `none` (default): people who already have access to your root folder. Share that folder once with your team in Drive.
- `users`: listed emails (`GOOGLE_DRIVE_SHARE_EMAILS`).
- `anyone`: public link. Avoid this for transaction files.

### Service account (alternative, Google Workspace only)

Use `GOOGLE_AUTH_MODE=service_account` with a JSON key in `GOOGLE_SERVICE_ACCOUNT_KEY_FILE`. The root folder must be in a **Shared Drive** where the service account is a Content manager, and the input sheets must be shared with the service account's email.

## 6. Security notes

- The API listens on `127.0.0.1` only.
- State-changing requests need a custom header (CSRF guard). Cookies are http-only and `SameSite=Lax`.
- Uploads are checked for extension, size, zip signature and readability before any generator runs. Comparison and Drive files must be text.
- Generators run as child processes with a minimal environment, so they never see Microsoft or Google secrets. Server paths are removed from their logs.
- User-facing errors never include stack traces. Unexpected errors are logged only to the server console.
- `.env`, keys, `server/.data/` and real workbooks are git-ignored. The committed templates are blank, and the test fixtures use dummy data.

## 7. Known limitations and troubleshooting

- Generator behaviour is preserved as-is, including the gaps listed in [docs/FINDINGS.md](docs/FINDINGS.md): fixed NSDL pledgee IDs, the CDSL filename placeholder BO ID, no 911 batch and no 07/U response filename.
- **"Sheet … missing"**: sheet names must match the template exactly, e.g. `IDT (NSDL to CDSL)` for batch files and `IDT (04)` for CDSL responses.
- **Leading zeroes lost**: format the cells as Text in Excel before entering IDs.
- **A browser upload fails after you edit the workbook**: browsers do not re-read a changed file. Choose it again with *Replace*.
- **OneDrive "permission" errors**: the item must be shared with the signed-in account, and the app registration needs `Files.Read.All` for shared items. Otherwise upload the file manually.
- **OneDrive asks you to sign in again**: sign-ins are kept in memory and reset when the server restarts.
- **Port 4000 is busy**: set `API_PORT` in `server/.env`. The Vite proxy reads the same variable.
- `xlsx@0.18.5` is pinned to match the generators. It has known npm advisories (see findings).

## 8. Deploying to Vercel (auto-deploy from GitHub)

The repository is Vercel-ready:

- `vercel.json` builds the React app to `client/dist`.
- `api/index.js` serves the Express API as one Vercel Function; the vendored generators, templates and the preload hook are bundled through `includeFiles`.
- Every push to `main` deploys production. Other branches get preview deployments.

### What changes when hosted

- **Login required.** The app refuses to work until `APP_PASSWORD` and `SESSION_SECRET` are set. Everyone signs in with that team password, and sign-ins last 12 hours.
- **4 MB upload limit**, because Vercel caps request bodies at 4.5 MB. Google Sheets input has no such limit, since the server fetches the sheet itself.
- **History is temporary.** Each instance keeps its own `/tmp` history. Downloads and "Send to Drive" use the file bytes returned with each generation, so they don't depend on it.
- **Google connection comes from `GOOGLE_OAUTH_REFRESH_TOKEN`.** There is no disk to store it on.
- **OneDrive sign-in is local-only** (it needs a server-side session store).

### One-time setup

1. **Make the GitHub repository private** (Settings → General → Change visibility).
2. **Get the Google refresh token from your local install.** Connect Google locally once, then open `server/.data/google-token.json` and copy the `refresh_token` value. Keep it secret: never commit it or paste it into chats.
3. **Import the repo into Vercel:**
   - vercel.com → **Add New… → Project → Import Git Repository**. Install or authorise the Vercel GitHub app for `nsdl-cdsl-file-tools`.
   - Framework Preset: **Other**. Root Directory: `./`.
   - Leave Build / Output / Install unchanged; `vercel.json` sets them.
4. **Environment Variables** (Production):

   | Name | Value |
   |---|---|
   | `APP_PASSWORD` | the team password |
   | `SESSION_SECRET` | a long random string (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
   | `GOOGLE_AUTH_MODE` | `oauth` |
   | `GOOGLE_OAUTH_CLIENT_ID` | from Google Cloud |
   | `GOOGLE_OAUTH_CLIENT_SECRET` | from Google Cloud |
   | `GOOGLE_OAUTH_REFRESH_TOKEN` | from step 2 |
   | `GOOGLE_DRIVE_ROOT_FOLDER_ID` | your upload root folder ID |
   | `GOOGLE_DRIVE_SHARE_MODE` / `GOOGLE_DRIVE_SHARE_ROLE` | e.g. `anyone` / `reader` |

   `APP_BASE_URL` is optional: it defaults to the production `*.vercel.app` URL, or set your custom domain.
5. **Deploy.** Then open the URL, check that `/api/health` returns `{"ok":true}`, and sign in.
6. **Google on the hosted app:** there is no **Connect Google** button there; the connection comes only from `GOOGLE_OAUTH_REFRESH_TOKEN`. When it expires, click **Reconnect Google** on your local app, copy the new `refresh_token` from `server/.data/google-token.json` into the Vercel variable, and redeploy. Do not set `GOOGLE_OAUTH_REDIRECT_URI` or `APP_BASE_URL` on Vercel to a localhost address.

**Changing settings later:** after changing environment variables, redeploy (Deployments → ⋯ → Redeploy) for them to take effect.

## Project layout

```
api/index.js            Vercel Function entry (wraps the Express app)
vercel.json             Vercel build, function and rewrite settings
client/                 React app (Vite, TypeScript)
server/
  src/                  Express API, adapters, integrations
  vendor/               Unmodified copies of the four generator projects (source of truth)
  templates/            Blank input workbooks derived from the source workbooks
  scripts/              sync-generators, make-blank-templates
  test/                 node:test suites with synthetic fixtures
docs/FINDINGS.md        Inspection report, conflicts and gaps
```
