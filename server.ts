import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { getActiveModelName, resolveGeminiApiKey } from './server/ai';
import { createDatabase } from './server/db';
import { registerApiRoutes } from './server/routes';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), override: false });
dotenv.config({ override: false });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

export function createApiApp(dbPath?: string) {
  const db = createDatabase(dbPath);
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  registerApiRoutes(app, db);
  return { app, db };
}

export async function startServer() {
  const { app } = createApiApp();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  return app.listen(PORT, '0.0.0.0', () => {
    const hasKey = Boolean(resolveGeminiApiKey());
    console.log(
      `AI Interview Planner server listening on http://0.0.0.0:${PORT} (AI mode: ${hasKey ? `Gemini (${getActiveModelName()})` : 'local-fallback (set GEMINI_API_KEY in .env.local for live Gemini)'})`
    );
  });
}

const isEntryPoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isEntryPoint) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
