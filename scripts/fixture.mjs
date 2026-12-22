import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const tag = 'bifrost-python:fixture';
const allowlist = '.bifrost/python-image-id';
const docker = (...args) => execFileSync('docker', args, {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']
}).trim();

function main() {
  const command = process.argv[2];
  if (process.argv.length !== 3 || !['build', 'run'].includes(command)) {
    throw new Error('Expected build or run without additional arguments');
  }
  if (command === 'build') {
    mkdirSync('.bifrost', { recursive: true });
    docker('build', '--network=none', '--iidfile', '.bifrost/build-id',
      '--tag', tag, 'images/python');
    const built = readFileSync('.bifrost/build-id', 'utf8').trim();
    if (!/^sha256:[a-f0-9]{64}$/.test(built)) throw new Error('Invalid build ID');
    const id = docker('image', 'inspect', '--format', '{{.Id}}', built);
    writeFileSync(allowlist, id + '\n');
    console.log('Approved local fixture', id);
    return;
  }

  const approved = readFileSync(allowlist, 'utf8').trim();
  const current = docker('image', 'inspect', '--format', '{{.Id}}', tag);
  if (!/^sha256:[a-f0-9]{64}$/.test(approved) || current !== approved) {
    throw new Error('Unapproved fixture image');
  }
  // Use the verified immutable ID even if the tag changes after inspection.
  const output = docker('run', '--rm', '--pull=never', '--network=none',
    '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--pids-limit=32', '--memory=128m', '--cpus=0.5', approved);
  if (output !== '{"total": 15}') throw new Error('Unexpected fixture output');
  console.log(output);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
