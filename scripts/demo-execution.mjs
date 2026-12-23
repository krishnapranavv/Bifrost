import { setTimeout as delay } from 'node:timers/promises';

const { BIFROST_TOKEN, PORT = '8080' } = process.env;
if (!BIFROST_TOKEN) throw new Error('Set BIFROST_TOKEN to one configured caller token');

async function request(method, path, body) {
  const response = await fetch('http://127.0.0.1:' + PORT + '/v1/' + path, {
    method, headers: { authorization: 'Bearer ' + BIFROST_TOKEN, 'content-type': 'application/json' },
    body: body && JSON.stringify(body)
  });
  if (!response.ok) throw new Error(method + ' ' + path + ' returned ' + response.status);
  if (response.status !== 204) return response.json();
}

const session = await request('POST', 'sessions', { policy: 'trusted-csv', version: 1 });
const path = 'sessions/' + session.id;
console.log('Session', session.id);
const job = await request('POST', path + '/executions', { fixture: 'csv' });
console.log('Execution', job.id);
for (let i = 0; i < 140; i++) {
  const result = await request('GET', 'executions/' + job.id);
  if (['succeeded', 'failed', 'timed_out'].includes(result.state)) {
    console.log(result);
    await request('DELETE', path);
    console.log('Session closed');
    process.exitCode = result.state === 'succeeded' ? 0 : 1;
    break;
  }
  if (i === 139) throw new Error('Still pending. Check the worker and poll the execution ID.');
  await delay(500);
}
