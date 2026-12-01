// Vercel Function entry point. vercel.json rewrites every /api/* request here; the
// Express app keeps the original path, so the same routes serve local and hosted use.
// The React build (client/dist) is served by Vercel as static files.
import { createApp } from '../server/src/app.js';

export default createApp();
