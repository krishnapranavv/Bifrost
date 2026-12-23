import { checkArtifacts } from './artifact-flow.js';
import { ExecutionTimeout } from '../src/runtime/docker.js';
import { executionStore, runNext } from '../src/executions/jobs.js';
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
    tokenResolver('alice:' + owner + ',bob:' + other), executionStore(pool), pool);
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Missing port');
    const base = 'http://127.0.0.1:' + addr.port + '/v1/sessions';
    await checkArtifacts(pool, base, owner, other);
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
    const fixture = { fixture: 'csv' };
    expect((await request('POST', url + '/executions', owner, fixture)).status).toBe(403);

    const trusted = await (await request('POST', '', owner,
      { policy: 'trusted-csv', version: 1 })).json();
    const path = '/' + trusted.id;
    const submit = (token = owner, body: object = fixture) =>
      request('POST', path + '/executions', token, body);
    expect((await submit(other)).status).toBe(404);
    expect((await submit(owner, { ...fixture, code: 'ignored' })).status).toBe(400);
    expect((await submit(owner, { fixture: 'other' })).status).toBe(400);
    const submissions = await Promise.all([submit(), submit()]);
    expect(submissions.map(r => r.status).sort()).toEqual([202, 409]);
    const accepted = submissions.find(r => r.status === 202)!;
    const queued = await accepted.json();
    expect(queued.state).toBe('queued');
    expect(accepted.headers.get('location')).toBe('/v1/executions/' + queued.id);
    const get = (id: string, token = owner) => fetch(
      'http://127.0.0.1:' + addr.port + '/v1/executions/' + id,
      { headers: { authorization: 'Bearer ' + token } });
    expect((await get(queued.id, other)).status).toBe(404);
    expect((await request('DELETE', path)).status).toBe(409);
    expect(await runNext(pool)).toBe(true);
    expect(await (await get(queued.id)).json()).toMatchObject({
      state: 'succeeded', exit_code: 0, stdout: '{"total": 15}\n', truncated: false
    });
    const second = await (await submit()).json();
    let observed;
    await runNext(pool, async () => {
      observed = (await (await get(second.id)).json()).state;
      throw new Error('private runtime details');
    });
    expect(observed).toBe('running');
    const failed = await (await get(second.id)).json();
    expect(failed).toMatchObject({ state: 'failed', error_code: 'runtime_error' });
    expect(JSON.stringify(failed)).not.toContain('private runtime details');
    const slow = await (await submit()).json();
    await runNext(pool, async () => { throw new ExecutionTimeout(); });
    expect(await (await get(slow.id)).json()).toMatchObject({
      state: 'timed_out', error_code: 'execution_timeout'
    });
    expect(await runNext(pool)).toBe(false);
    expect((await request('DELETE', path)).status).toBe(204);
    expect((await submit()).status).toBe(409);
    expect((await (await get(queued.id)).json()).state).toBe('succeeded');

    // A new version cannot silently change a session's permissions.
    const version2 = { default: 'deny', fixture: 'csv', limits: { outputBytes: 5 } };
    await pool.query('INSERT INTO policies VALUES ($1, $2, $3)', ['csv', 2, version2]);
    await expect(pool.query("UPDATE policies SET definition = '{}' WHERE name = 'csv' AND version = 1"))
      .rejects.toMatchObject({ code: '23514' });
    await expect(pool.query('UPDATE sessions SET policy_version = 2 WHERE id = $1', [session.id]))
      .rejects.toMatchObject({ code: '23514' });
    expect((await request('POST', url + '/executions', owner, fixture)).status).toBe(403);
    const limited = await (await create(2)).json();
    const limitedJob = await (await request('POST', '/' + limited.id + '/executions', owner, fixture)).json();
    await runNext(pool);
    expect(await (await get(limitedJob.id)).json()).toMatchObject({
      state: 'succeeded', truncated: true, stdout: '{"tot'
    });

    // A denied job injected into the queue must never reach Docker.
    const injected = await pool.query(`INSERT INTO executions (session_id,deadline)
      VALUES ($1,now()+interval '1 minute') RETURNING id`, [session.id]);
    const injectedId = injected.rows[0].id;
    await pool.query('UPDATE sessions SET active_execution_id = $1 WHERE id = $2', [injectedId, session.id]);
    let dispatched = false;
    await runNext(pool, async () => { dispatched = true; throw new Error('unexpected dispatch'); });
    expect(dispatched).toBe(false);
    expect(await (await get(injectedId)).json()).toMatchObject({ state: 'failed', error_code: 'policy_denied' });
    for (const invalid of [{}, { default: 'allow' }, { ...version2, limits: { processes: 33 } },
      { ...version2, limits: { processes: '1' } }, { ...version2, limits: { memoryMiB: 1.5 } }]) {
      await expect(pool.query('INSERT INTO policies VALUES ($1,$2,$3)', ['bad', 1, invalid]))
        .rejects.toMatchObject({ code: '23514' });
    }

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
