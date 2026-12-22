import { checkSessionFlow } from './session-flow.js';
import { sessionStore } from '../src/store/sessions.js';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { migrate } from '../src/store/migrations.js';

it.skipIf(process.env.TEST_POSTGRES !== '1')('checks migrations, session lifecycle and rollback', async () => {
  const password = randomUUID();
  const docker = (...args: string[]) => execFileSync('docker', args, {
    encoding: 'utf8', env: { ...process.env, POSTGRES_PASSWORD: password }
  }).trim();
  const dir = await mkdtemp(join(tmpdir(), 'bifrost-'));
  const id = docker('run', '--rm', '-d', '-e', 'POSTGRES_PASSWORD', '-p', '127.0.0.1::5432',
    '--health-cmd=pg_isready -h 127.0.0.1 -U postgres', '--health-interval=1s',
    '--health-retries=30', 'postgres:17-bookworm');
  try {
    await expect.poll(() => docker('inspect', '-f', '{{.State.Health.Status}}', id),
      { timeout: 35000, interval: 500 }).toBe('healthy');
    const port = Number(docker('port', id, '5432/tcp').split(':').at(-1));
    const config = { host: '127.0.0.1', port, user: 'postgres', database: 'postgres', password };
    const client = new Client(config);
    await client.connect();
    try {
      await cp('db/migrations', dir, { recursive: true });
      const applied = await migrate(client, dir);
      expect(applied).toContain('001_sessions.sql');
      expect(await migrate(client, dir)).toEqual([]);
      await client.query('INSERT INTO policies VALUES ($1, $2, $3)', ['csv', 1, { default: 'deny' }]);
      await checkSessionFlow(config);
      const insert = `INSERT INTO sessions (owner_id,policy_name,policy_version,expires_at)
        VALUES ($1,$2,$3,now()+interval '1 hour') RETURNING id`;
      await expect(client.query(insert, ['owner','csv',999])).rejects.toMatchObject({ code: '23503' });
      const session = (await client.query(insert, ['owner','csv',1])).rows[0];
      const { read } = sessionStore(client);
      expect(await read(session.id, "owner")).toMatchObject({ id: session.id });
      expect(await read(session.id, "other")).toBeUndefined();
      await expect(client.query('INSERT INTO reservations VALUES ($1,$2,$3,$4)',
        [session.id, -1, 256, 16])).rejects.toMatchObject({ code: '23514' });

      const next = String(applied.length + 1).padStart(3, '0');
      await writeFile(join(dir, next + '_fail.sql'), 'CREATE TABLE probe(id int); SELECT 1/0;');
      await expect(migrate(client, dir)).rejects.toMatchObject({ code: '22012' });
      const result = await client.query("SELECT to_regclass('probe') AS probe, count(*)::int AS total FROM schema_migrations");
      expect(result.rows[0]).toEqual({ probe: null, total: applied.length });
      await writeFile(join(dir, '001_sessions.sql'), 'SELECT 1');
      await expect(migrate(client, dir)).rejects.toThrow('Migration history differs');
    } finally {
      await client.end();
    }
  } finally {
    docker('rm', '-f', id);
    await rm(dir, { recursive: true });
  }
}, 90000);
