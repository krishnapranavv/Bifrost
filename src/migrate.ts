import { Client } from 'pg';
import { readConfig } from './config.js';
import { migrate } from './store/migrations.js';

const client = new Client({ ...readConfig(process.env).database, query_timeout: 0, statement_timeout: 30000 });
try {
  await client.connect();
  const applied = await migrate(client);
  console.log(applied.length ? 'Applied ' + applied.join(', ') : 'Schema is current');
} catch (error) {
  console.error('Migration failed', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
} finally {
  await client.end();
}
