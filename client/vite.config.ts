import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The backend runs on :4000 during development; all /api calls are proxied so the
// browser only ever talks to one origin and never sees backend credentials.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': { target: `http://127.0.0.1:${process.env.API_PORT || 4000}`, changeOrigin: false } },
  },
});
