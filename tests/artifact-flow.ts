import { expect } from 'vitest';
import type { Pool } from 'pg';
import { runNext } from '../src/executions/jobs.js';
import { access } from 'node:fs/promises';

export async function checkArtifacts(pool: Pool, base: string, owner: string, other: string) {
  const send = (path: string, token = owner, body?: object, method = body ? 'POST' : 'GET') =>
    fetch(base + path, { method, headers: { authorization: 'Bearer ' + token,
      'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const create = async (version = 2) => {
    const response = await send('', owner, { policy: 'trusted-csv', version });
    expect(response.status).toBe(201);
    return '/' + (await response.json()).id;
  };
  const first = await create();
  const second = await create();
  const denied = await create(1);
  const csv = 'item,amount\nbook,40\npen,2\n';
  const upload = (path: string, token = owner, name = 'sales.csv', body = csv) =>
    fetch(base + path + '/artifacts', { method: 'POST', body, headers: {
      authorization: 'Bearer ' + token, 'content-type': 'text/csv', 'X-Artifact-Name': name
    } });
  const submit = () => send(first + '/executions', owner, { fixture: 'csv' });
  expect((await submit()).status).toBe(409);
  expect((await upload(denied)).status).toBe(403);
  expect((await upload(first, other)).status).toBe(404);
  expect((await upload(first, owner, '../sales.csv')).status).toBe(400);
  expect((await upload(first, owner, 'sales.csv', 'x'.repeat(65537))).status).toBe(413);
  const inputs = await Promise.all([upload(first), upload(first)]);
  expect(inputs.map(r => r.status).sort()).toEqual([201, 409]);
  const input = await inputs.find(r => r.status === 201)!.json();
  expect((await send(first + '/artifacts/' + input.id)).status).toBe(404);
  const job = await (await submit()).json();
  await runNext(pool);
  const result = await (await fetch(new URL('/v1/executions/' + job.id, base),
    { headers: { authorization: 'Bearer ' + owner } })).json();
  expect(result).toMatchObject({ state: 'succeeded', stdout: '{"total": 42}\n' });
  const path = '/artifacts/' + result.artifact_id;
  expect((await send(second + path)).status).toBe(404);
  expect((await send(first + path, other)).status).toBe(404);
  expect(await (await send(first + path)).json()).toEqual({ total: 42 });
  for (let n = 1; n < 4; n++) {
    expect((await submit()).status).toBe(202);
    await runNext(pool, async () => ({
      exitCode: 0, stdout: '{"total": 42}\n', stderr: '', truncated: false
    }));
  }
  expect((await submit()).status).toBe(409);
  const files = await pool.query('SELECT storage_ref FROM artifacts WHERE session_id=$1', [first.slice(1)]);
  expect(files.rows).toHaveLength(5);
  expect((await send(first, owner, undefined, 'DELETE')).status).toBe(204);
  expect((await send(first + path)).status).toBe(404);
  for (const row of files.rows) {
    await expect(access('.bifrost/artifacts/' + row.storage_ref)).rejects.toMatchObject({ code: 'ENOENT' });
  }
}
