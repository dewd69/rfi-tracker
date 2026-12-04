import 'dotenv/config';
import app from './app.js';
import { runMigrations } from './migrate.js';

const PORT = Number(process.env.PORT) || 4000;

async function startServer() {
  try {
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