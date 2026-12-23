import { setTimeout as delay } from 'node:timers/promises';

const { BIFROST_TOKEN, PORT = '8080' } = process.env;
if (!BIFROST_TOKEN) throw new Error('Set BIFROST_TOKEN to one configured caller token');

async function request(method, path, body, expectedStatus) {
  const csv = typeof body === 'string';
  const response = await fetch('http://127.0.0.1:' + PORT + '/v1/' + path, {
    method, headers: { authorization: 'Bearer ' + BIFROST_TOKEN, 'content-type': csv ? 'text/csv' : 'application/json' },
    body: csv ? body : JSON.stringify(body)
  });
  if (expectedStatus ? response.status !== expectedStatus : !response.ok) throw new Error(method + ' ' + path + ' returned ' + response.status);
  if (response.status !== 204) return response.json();
}

const csv = 'item,amount\nbook,40\npen,2\n';
const denied = await request('POST', 'sessions', { policy: 'trusted-csv', version: 1 });
const deniedPath = 'sessions/' + denied.id;
try {
  await request('POST', deniedPath + '/artifacts', csv, 403);
  console.log('Upload denied by trusted-csv v1 (403)');
} finally {
  await request('DELETE', deniedPath);
}

const session = await request('POST', 'sessions', { policy: 'trusted-csv', version: 2 });
const path = 'sessions/' + session.id;
console.log('Session', session.id);
await request('POST', path + '/artifacts', csv);
const job = await request('POST', path + '/executions', { fixture: 'csv' });
console.log('Execution', job.id);
for (let i = 0; i < 140; i++) {
  const result = await request('GET', 'executions/' + job.id);
  if (['succeeded', 'failed', 'timed_out'].includes(result.state)) {
    console.log(result);
    if (result.state === 'succeeded') {
      const report = await request('GET', path + '/artifacts/' + result.artifact_id);
      console.log('Downloaded report', report);
      if (report.total !== 42) throw new Error('Unexpected total');
    }
    await request('DELETE', path);
    console.log('Session closed');
    process.exitCode = result.state === 'succeeded' ? 0 : 1;
    break;
  }
  if (i === 139) throw new Error('Still pending. Check the worker and poll the execution ID.');
  await delay(500);
}
