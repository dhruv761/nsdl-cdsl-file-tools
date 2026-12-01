import { createApp } from './app.js';
import { config } from './config.js';
import * as onedrive from './integrations/onedrive.js';
import * as gdrive from './integrations/gdrive.js';

const app = createApp();
app.listen(config.port, config.host, () => {
  console.log(`File tools API listening on http://${config.host}:${config.port}`);
  console.log(`  App URL (APP_BASE_URL): ${config.appBaseUrl}`);
  console.log(`  OneDrive: ${onedrive.isConfigured() ? 'configured' : 'not configured (manual upload only)'}`);
  const g = gdrive.status();
  console.log(`  Google: ${g.configured ? `connected (${g.authMode}) — Sheets input and Drive uploads enabled`
    : g.connected ? `connected (${g.authMode}) — Sheets input enabled; set GOOGLE_DRIVE_ROOT_FOLDER_ID for uploads`
      : g.needsConnect ? 'client configured — click "Connect Google" in the app once'
        : 'not configured'}`);
  if (config.sessionSecretIsEphemeral) console.log('  Note: SESSION_SECRET not set; sign-ins reset when the server restarts.');
});
