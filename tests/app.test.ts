import { once } from 'node:events';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';

it('rejects missing or blank database passwords', () => {
  expect(() => readConfig({})).toThrow('POSTGRES_PASSWORD');
  expect(() => readConfig({ POSTGRES_PASSWORD: ' ' })).toThrow('POSTGRES_PASSWORD');
});

it('stays live through a database outage and becomes ready again', async () => {
  let online = true;
  const server = createApp(async () => {
    if (!online) throw new Error('private driver details');
  }, {
    read: async () => undefined,
    create: async () => undefined,
    close: async () => "missing" as const
  }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing port');
    const get = (path: string) => fetch('http://127.0.0.1:' + address.port + path);
    expect((await get('/readyz')).status).toBe(200);
    online = false;
    expect((await get('/healthz')).status).toBe(200);
    const response = await get('/readyz');
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
    online = true;
    expect((await get('/readyz')).status).toBe(200);
  } finally {
    await server[Symbol.asyncDispose]();
  }
});
