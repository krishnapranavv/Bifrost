import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const tag = 'bifrost-python:fixture';
const allowlist = '.bifrost/python-image-id';
const docker = (...args) => execFileSync('docker', args, {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']
}).trim();

async function main() {
  const command = process.argv[2];
  if (process.argv.length !== 3 || !['build', 'run'].includes(command)) {
    throw new Error('Expected build or run without additional arguments');
  }
  if (command === 'build') {
    mkdirSync('.bifrost/artifacts', { recursive: true, mode: 0o700 });
    docker('build', '--network=none', '--iidfile', '.bifrost/build-id',
      '--tag', tag, 'images/python');
    const built = readFileSync('.bifrost/build-id', 'utf8').trim();
    if (!/^sha256:[a-f0-9]{64}$/.test(built)) throw new Error('Invalid build ID');
    const id = docker('image', 'inspect', '--format', '{{.Id}}', built);
    writeFileSync(allowlist, id + '\n');
    console.log('Approved local fixture', id);
    return;
  }

  const { runFixture } = await import('../dist/src/runtime/docker.js');
  const result = await runFixture();
  if (result.exitCode !== 0 || result.truncated || result.stderr ||
      result.stdout.trim() !== '{"total": 15}') {
    throw new Error('Unexpected fixture result: ' + JSON.stringify(result));
  }
  process.stdout.write(result.stdout);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
