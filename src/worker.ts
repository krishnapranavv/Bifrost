import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { pino } from 'pino';
import { parsePort, readConfig } from './config.js';
import { runNext } from './executions/jobs.js';

const log = pino();
const pool = new Pool({ ...readConfig(process.env).database, host: '127.0.0.1', port: parsePort(process.env.BIFROST_DB_PORT ?? '55432') });
pool.on('error', () => log.warn('Idle database connection lost'));
let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });

try {
  while (!stopping) {
    if (!await runNext(pool)) await delay(500);
  }
} finally {
  await pool.end();
}
