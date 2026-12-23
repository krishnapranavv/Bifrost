import { executionStore } from './executions/jobs.js';
import { tokenResolver } from './auth/tokens.js';
import { sessionStore } from './store/sessions.js';
import { Pool } from 'pg';
import { pino } from 'pino';
import { createApp } from './app.js';
import { readConfig } from './config.js';

const log = pino({ redact: ['password', 'database.password', 'headers.authorization'] });
const config = readConfig(process.env);
const pool = new Pool(config.database);
// Never log raw driver errors or connection settings.
pool.on('error', () => log.warn('Idle database connection lost'));

const app = createApp(async () => {
  await pool.query('SELECT 1');
}, sessionStore(pool), tokenResolver(process.env.BIFROST_TOKENS), executionStore(pool), pool);
const server = app.listen(config.port, () => {
  log.info({ port: config.port }, 'API listening');
});

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  log.info('Stopping API');
  const deadline = setTimeout(() => process.exit(1), 8000);
  deadline.unref();
  server.close(async () => {
    try {
      await pool.end();
      log.info('Shutdown complete');
    } catch {
      log.error('Pool shutdown failed');
      process.exitCode = 1;
    }
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
