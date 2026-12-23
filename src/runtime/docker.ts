import { ceilings, parsePolicy, type Limits } from '../policy/fixture.js';
import Docker from 'dockerode';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { finished } from 'node:stream/promises';

export function localDocker() {
  const desktop = join(homedir(), '.docker/run/docker.sock');
  const socketPath = existsSync(desktop) ? desktop : '/var/run/docker.sock';
  return new Docker({ socketPath });
}

// Continue draining after the limit so a full pipe cannot block the child.
export class Capture extends Writable {
  private readonly bytes: Buffer;
  constructor(limit: number = ceilings.outputBytes) {
    super();
    this.bytes = Buffer.alloc(limit);
  }
  private used = 0;
  truncated = false;

  override _write(chunk: Buffer, _: BufferEncoding, done: () => void) {
    const copied = chunk.copy(this.bytes, this.used);
    this.used += copied;
    if (copied < chunk.length) this.truncated = true;
    done();
  }

  text() {
    return this.bytes.toString('utf8', 0, this.used);
  }
}

function missing(error: unknown) {
  return error instanceof Error && 'statusCode' in error && error.statusCode === 404;
}

export async function removeFixture(container: Docker.Container) {
  const info = await container.inspect().catch(error => {
    if (!missing(error)) throw error;
  });
  if (!info) return;
  if (!info.Config.Labels?.['bifrost.fixture']) throw new Error('Unmanaged container');
  if (info.State.Running) {
    // Force removal below also handles a failed stop or a concurrent exit.
    try {
      await container.stop({ t: 2 });
    } catch (error) {
      if (missing(error)) return;
    }
  }
  try {
    await container.remove({ force: true, v: true });
    await container.inspect();
  } catch (error) {
    if (missing(error)) return;
    throw error;
  }
  throw new Error('Fixture removal could not be confirmed');
}

export class IsolationUnavailable extends Error {
  constructor() {
    super('Required sandbox isolation unavailable');
  }
}

export async function requireRunsc(docker = localDocker()) {
  const info = await docker.info();
  if (info.OSType !== 'linux' || !info.Runtimes?.runsc) throw new IsolationUnavailable();
}

export class ExecutionTimeout extends Error {
  constructor() { super('Fixture execution deadline exceeded'); }
}

const scratch = 'ro,nosuid,nodev,noexec,size=1m';
const shmBytes = 1024 * 1024;

export function verifySandbox(info: Docker.ContainerInspectInfo, limits: Limits, inputPath?: string) {
  const host = info.HostConfig;
  const mount = info.Mounts[0];
  if (inputPath ? info.Mounts.length !== 1 || mount.Type !== 'bind' ||
      mount.Source !== inputPath || mount.Destination !== '/sales.csv' || mount.RW !== false
    : info.Mounts.length !== 0) throw new IsolationUnavailable();
  const memory = limits.memoryMiB * 1024 * 1024;
  if (info.Config.User !== '10001:10001' || host.Privileged !== false ||
      host.Runtime !== 'runsc' || host.NetworkMode !== 'none' ||
      !host.ReadonlyRootfs || host.Tmpfs?.['/tmp'] !== scratch ||
      Object.keys(host.Tmpfs).length !== 1 || host.ShmSize !== shmBytes ||
      host.CapAdd?.length || !host.CapDrop?.includes('ALL') ||
      !host.SecurityOpt?.includes('no-new-privileges') ||
      host.PidsLimit !== limits.processes || host.Memory !== memory ||
      host.MemorySwap !== memory || host.NanoCpus !== limits.cpuMillis * 1_000_000) {
    throw new IsolationUnavailable();
  }
}

export async function runFixture(docker = localDocker(), limits: Limits = ceilings,
  timeoutMs = 30_000, input?: Buffer) {
  if (!input) return execute(docker, limits, timeoutMs);
  // Stage only a private snapshot. Docker never sees the shared artifact store.
  const dir = await mkdtemp(join(tmpdir(), 'bifrost-input-'));
  try {
    const file = join(dir, 'sales.csv');
    await writeFile(file, input, { flag: 'wx', mode: 0o444 });
    return await execute(docker, limits, timeoutMs, file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function execute(docker: Docker, limits: Limits, timeoutMs: number, inputPath?: string) {
  const policy = parsePolicy({ default: 'deny', fixture: 'csv', limits });
  if (!policy || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new IsolationUnavailable();
  }
  limits = policy.limits;
  await requireRunsc(docker);
  const image = (await readFile('.bifrost/python-image-id', 'utf8')).trim();
  const current = await docker.getImage('bifrost-python:fixture').inspect();
  if (!/^sha256:[a-f0-9]{64}$/.test(image) || current.Id !== image) {
    throw new Error('Unapproved fixture image');
  }

  const container = await docker.createContainer({
    Image: image, User: '10001:10001', Tty: false,
    Labels: { 'bifrost.fixture': randomUUID() },
    Cmd: inputPath ? ['sales'] : [],
    HostConfig: {
      Mounts: inputPath ? [{ Type: 'bind', Source: inputPath, Target: '/sales.csv', ReadOnly: true }] : [],
      Tmpfs: { '/tmp': scratch }, ShmSize: shmBytes,
      Privileged: false, Runtime: 'runsc', NetworkMode: 'none', ReadonlyRootfs: true, CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges'], PidsLimit: limits.processes,
      Memory: limits.memoryMiB * 1024 * 1024, MemorySwap: limits.memoryMiB * 1024 * 1024,
      NanoCpus: limits.cpuMillis * 1_000_000,
      LogConfig: { Type: 'json-file', Config: { 'max-size': '1m', 'max-file': '1' } }
    }
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    verifySandbox(await container.inspect(), limits, inputPath);
    await container.start();
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ExecutionTimeout()), timeoutMs);
    });
    return await Promise.race([collect(), deadline]);
  } finally {
    clearTimeout(timer);
    await removeFixture(container);
  }

  async function collect() {
    const stdout = new Capture(limits.outputBytes);
    const stderr = new Capture(limits.outputBytes);
    const logs = await container.logs({ follow: true, stdout: true, stderr: true });
    docker.modem.demuxStream(logs, stdout, stderr);
    const [exit] = await Promise.all([container.wait(), finished(logs)]);
    if (exit.Error || !Number.isInteger(exit.StatusCode)) throw new Error('Missing fixture status');
    return {
      exitCode: exit.StatusCode as number, stdout: stdout.text(), stderr: stderr.text(),
      truncated: stdout.truncated || stderr.truncated
    };
  }
}
