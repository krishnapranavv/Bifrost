import { runFixture } from './docker.js';

export async function verifyIsolation() {
  if (process.platform !== 'linux') throw new Error('Linux worker required');
  // A distinct total proves the fixture read the staged file instead of its built-in data.
  const input = Buffer.from('item,amount\nbook,30\npen,7\n');
  const result = await runFixture(undefined, undefined, undefined, input);
  if (result.exitCode !== 0 || result.stderr || result.truncated ||
      result.stdout !== '{"total": 37}\n') {
    throw new Error('Unexpected sandbox probe result');
  }
}
