import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Client } from 'pg';

export async function migrate(client: Client, directory = 'db/migrations') {
  const names = (await readdir(directory)).filter(n => n.endsWith('.sql')).sort();
  if (!names.length) throw new Error('No migrations found');
  const files = await Promise.all(names.map(async (name, i) => {
    if (!/^\d{3}_[a-z0-9_]+\.sql$/.test(name) || Number(name.slice(0, 3)) !== i + 1) {
      throw new Error('Expected consecutive migrations starting at 001');
    }
    const sql = await readFile(join(directory, name), 'utf8');
    return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));

  await client.query('BEGIN');
  try {
    // Serialize simultaneous runners until this transaction ends.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('bifrost.migrations'))");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM schema_migrations ORDER BY name'
    );
    for (const [i, row] of rows.entries()) {
      if (row.name !== files[i]?.name || row.checksum !== files[i]?.checksum) {
        throw new Error('Migration history differs at ' + row.name);
      }
    }
    const pending = files.slice(rows.length);
    for (const file of pending) {
      // Only repository-owned SQL files are executed as statements.
      await client.query(file.sql);
      await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)',
        [file.name, file.checksum]);
    }
    await client.query('COMMIT');
    return pending.map(file => file.name);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
