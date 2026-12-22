import { once } from 'node:events';
import { expect } from 'vitest';
import { Pool, type ClientConfig } from 'pg';
import { createApp } from '../src/app.js';
import { tokenResolver } from '../src/auth/tokens.js';
import { sessionStore } from '../src/store/sessions.js';

// Run against the disposable database after the migrations have been applied.
export async function checkSessionFlow(config: ClientConfig) {
  const pool = new Pool(config);
  const owner = 'a'.repeat(64);
  const other = 'b'.repeat(64);
  const app = createApp(async () => {}, sessionStore(pool),
    tokenResolver('alice:' + owner + ',bob:' + other));
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Missing port');
    const base = 'http://127.0.0.1:' + addr.port + '/v1/sessions';
    const request = (method: string, suffix = '', token = owner, body?: object) =>
      fetch(base + suffix, {
        method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: body && JSON.stringify(body)
      });
    const create = (version: number) => request('POST', '', owner, { policy: 'csv', version });
    expect((await create(2)).status).toBe(404);
    const created = await create(1);
    expect(created.status).toBe(201);
    const session = await created.json();
    expect(session).toMatchObject({ state: 'requested', policy_name: 'csv', policy_version: 1 });
    const url = '/' + session.id;
    expect(created.headers.get('location')).toBe('/v1/sessions' + url);
    expect((await request('DELETE', url, other)).status).toBe(404);
    expect((await request('DELETE', '/bad')).status).toBe(400);
    expect(await (await request('GET', url)).json()).toEqual(session);
    expect((await request('POST', url + '/executions')).status).toBe(404);

    const concurrent = await Promise.all([request('DELETE', url), request('DELETE', url)]);
    expect(concurrent.map(r => r.status)).toEqual([204, 204]);
    expect((await request('DELETE', url)).status).toBe(204);
    expect(await (await request('GET', url)).json()).toMatchObject({ state: 'closed' });

    const active = await (await create(1)).json();
    await pool.query("UPDATE sessions SET state = 'ready', runtime_id = 'fixture' WHERE id = $1", [active.id]);
    expect((await request('DELETE', '/' + active.id)).status).toBe(409);
    expect(await (await request('GET', '/' + active.id)).json()).toMatchObject({ state: 'ready' });
  } finally {
    await server[Symbol.asyncDispose]();
    await pool.end();
  }
}
