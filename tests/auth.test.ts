import { once } from 'node:events';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { tokenResolver } from '../src/auth/tokens.js';

const alice = 'a'.repeat(64);
const bob = 'b'.repeat(64);
const resolve = tokenResolver('alice:' + alice + ',bob:' + bob);
const id = '00000000-0000-4000-8000-000000000001';

it('fails closed on absent, weak or ambiguous configuration', () => {
  expect(tokenResolver()('Bearer ' + alice)).toBeUndefined();
  expect(() => tokenResolver('alice:short')).toThrow();
  expect(() => tokenResolver('alice:' + alice + ',bob:' + alice)).toThrow();
  expect(() => tokenResolver('alice:' + alice + ',alice:' + bob)).toThrow();
});

async function withApi(run: (base: string) => Promise<void>) {
  const session = {
    id, state: 'requested', policy_name: 'csv-analysis', policy_version: 1,
    created_at: new Date(), expires_at: new Date(Date.now() + 3600000)
  };
  const app = createApp(async () => {}, {
    async read(key, owner) {
      if (key.endsWith('3')) throw new Error('private driver details');
      return key === id && owner === 'alice' ? session : undefined;
    },
    async create() { return session; },
    async close() { return 'missing' as const; }
  }, resolve);
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing port');
    await run('http://127.0.0.1:' + address.port + '/v1/sessions');
  } finally {
    await server[Symbol.asyncDispose]();
  }
}

it('authenticates before validating and hides other owners’ sessions', () => withApi(async base => {
  const get = (key: string, token: string) => fetch(base + '/' + key, {
    headers: { authorization: 'Bearer ' + token }
  });
  expect((await fetch(base + '/bad')).status).toBe(401);
  expect((await get(id, 'c'.repeat(64))).status).toBe(401);
  expect((await get('bad', alice)).status).toBe(400);
  expect((await get(id + '?owner=alice', bob)).status).toBe(400);
  expect(await (await get(id, alice)).json()).toMatchObject({ id });
  const hidden = await get(id, bob);
  const missing = await get(id.slice(0,-1) + '2', alice);
  expect(hidden.status).toBe(404);
  expect(missing.status).toBe(404);
  expect(await hidden.text()).toEqual(await missing.text());
  const failure = await get(id.slice(0,-1) + '3', alice);
  expect(failure.status).toBe(503);
  expect(await failure.json()).toEqual({ error: 'database_unavailable' });
}));

it('bounds JSON and accepts only a policy name and positive integer version', () => withApi(async base => {
  const post = (body: string, type = 'application/json') => fetch(base, {
    method: 'POST', body, headers: { authorization: 'Bearer ' + alice, 'content-type': type }
  });
  const valid = { policy: 'csv-analysis', version: 1 };
  expect((await post(JSON.stringify(valid))).status).toBe(201);
  expect((await post('{}', 'text/plain')).status).toBe(415);
  expect((await post('{')).status).toBe(400);
  expect((await post(' '.repeat(8193))).status).toBe(413);
  for (const invalid of [{}, [], { ...valid, owner_id: 'bob' }, { ...valid, policy: 'a'.repeat(65) },
    ...[0, -1, 1.5, '1', 2147483648].map(version => ({ ...valid, version }))]) {
    expect((await post(JSON.stringify(invalid))).status).toBe(400);
  }
}));
