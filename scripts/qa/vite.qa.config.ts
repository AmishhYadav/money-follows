// Dev server for visual QA (`npm run qa:serve`). Same app, but Supabase is replaced
// by the mock in mock.mjs, and HMR is off so edits never reload a page mid-screenshot
// (each new page still gets the latest code).
import { defineConfig, mergeConfig } from 'vite';
import base from '../../vite.config.ts';

process.env.VITE_SUPABASE_URL = 'http://localhost:5199/__mock';
process.env.VITE_SUPABASE_KEY = 'sb_publishable_qa_mock';

export default mergeConfig(
  base,
  defineConfig({
    server: { port: 5199, strictPort: true, host: 'localhost', hmr: false },
    cacheDir: 'node_modules/.vite-qa',
  }),
);
