import 'dotenv/config';
import app from './app.js';
import { runMigrations } from './migrate.js';
import { resolveJwtSecret } from './middleware/auth.js';

const PORT = Number(process.env.PORT) || 4000;

async function startServer() {
  try {
    // Validate JWT_SECRET configuration before binding ports (refuses to start in production if missing/default)
    resolveJwtSecret();

    await runMigrations();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[server] Listening on http://0.0.0.0:${PORT}`);
    });
  } catch (err) {
    console.error('[server] Failed to start:', err);
    process.exit(1);
  }
}

if (process.env.NODE_ENV !== 'test') {
  startServer();
}

export default app;