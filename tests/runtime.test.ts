import { expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';
import { Capture, ExecutionTimeout, verifySandbox, IsolationUnavailable, localDocker, removeFixture, runFixture } from '../src/runtime/docker.js';

it('drains excess output while retaining only the first 64 KiB', () => {
  const output = new Capture();
  output.write(Buffer.alloc(65535, 97));
  expect(output.truncated).toBe(false);
  output.write('bc');
  output.write('discarded');
  expect(output.text()).toBe('a'.repeat(65535) + 'b');
  expect(output.truncated).toBe(true);
});

const dockerTest = it.skipIf(process.env.TEST_RUNTIME !== '1');

dockerTest('runs the fixture and confirms repeated cleanup is harmless', async () => {
  const docker = localDocker();
  const containers = vi.spyOn(docker, 'getContainer');
  expect(await runFixture(docker)).toEqual({
    exitCode: 0, stdout: '{"total": 15}\n', stderr: '', truncated: false
  });
  const container = containers.mock.results[0].value;
  await expect(container.inspect()).rejects.toMatchObject({ statusCode: 404 });
  await removeFixture(container);
}, 30000);

dockerTest('removes a real container if startup fails', async () => {
  const docker = localDocker();
  const get = docker.getContainer.bind(docker);
  const containers = vi.spyOn(docker, 'getContainer').mockImplementation(id => {
    const container = get(id);
    vi.spyOn(container, 'start').mockRejectedValue(new Error('simulated start failure'));
    return container;
  });
  await expect(runFixture(docker)).rejects.toThrow('simulated start failure');
  await expect(containers.mock.results[0].value.inspect()).rejects.toMatchObject({ statusCode: 404 });
}, 30000);

dockerTest('separates stderr and preserves nonzero exit status', async () => {
  const docker = localDocker();
  const get = docker.getContainer.bind(docker);
  vi.spyOn(docker, 'getContainer').mockImplementation(id => {
    const container = get(id);
    // Simulate Docker multiplexed output without running a different workload.
    const frame = Buffer.from([2, 0, 0, 0, 0, 0, 0, 4]);
    vi.spyOn(container, 'logs').mockResolvedValue(Readable.from([frame, Buffer.from('oops')]));
    vi.spyOn(container, 'wait').mockResolvedValue({ StatusCode: 3 });
    return container;
  });
  expect(await runFixture(docker)).toEqual({
    exitCode: 3, stdout: '', stderr: 'oops', truncated: false
  });
}, 30000);

it('rejects a Linux daemon without runsc before creating a container', async () => {
  const docker = localDocker();
  vi.spyOn(docker, 'info').mockResolvedValue({ OSType: 'linux', Runtimes: { runc: {} } });
  const create = vi.spyOn(docker, 'createContainer');
  await expect(runFixture(docker)).rejects.toThrow(IsolationUnavailable);
  expect(create).not.toHaveBeenCalled();
});

dockerTest('refuses a mismatched runtime before start and removes the container', async () => {
  const docker = localDocker();
  const get = docker.getContainer.bind(docker);
  const containers = vi.spyOn(docker, 'getContainer').mockImplementation(id => {
    const container = get(id);
    const inspect = container.inspect.bind(container);
    vi.spyOn(container, 'inspect').mockImplementationOnce(async () => {
      const info = await inspect();
      info.HostConfig.Runtime = 'runc';
      return info;
    });
    vi.spyOn(container, 'start');
    return container;
  });
  await expect(runFixture(docker)).rejects.toThrow(IsolationUnavailable);
  const container = containers.mock.results[0].value;
  expect(container.start).not.toHaveBeenCalled();
  await expect(container.inspect()).rejects.toMatchObject({ statusCode: 404 });
});

it('rejects excessive limits before asking Docker for a container', async () => {
  const docker = localDocker();
  const info = vi.spyOn(docker, 'info');
  const limits = { cpuMillis: 501, memoryMiB: 128, processes: 32, outputBytes: 65536 };
  await expect(runFixture(docker, limits)).rejects.toThrow(IsolationUnavailable);
  await expect(runFixture(docker, undefined, 30001)).rejects.toThrow(IsolationUnavailable);
  expect(info).not.toHaveBeenCalled();
});

dockerTest('checks kernel budgets and removes a timed-out workload', async () => {
  const { readFile } = await import('node:fs/promises');
  const docker = localDocker();
  const create = docker.createContainer.bind(docker);
  const limits = { cpuMillis: 400, memoryMiB: 112, processes: 28, outputBytes: 512 };
  let verified = false;
  let id = '';
  // Only this test substitutes a finite sleep for the approved entrypoint.
  vi.spyOn(docker, 'createContainer').mockImplementation(async options => {
    const container = await create({ ...options, Entrypoint: ['/bin/sleep', '8'] });
    id = container.id;
    const start = container.start.bind(container);
    vi.spyOn(container, 'start').mockImplementation(async () => {
      const started = await start();
      const info = await container.inspect();
      verifySandbox(info, limits);
      const path = (await readFile('/proc/' + info.State.Pid + '/cgroup', 'utf8'))
        .split('\n').find(line => line.startsWith('0::'))?.slice(3);
      if (!path?.includes(id)) throw new Error('Expected the fixture cgroup on the Linux host');
      const read = async (name: string) =>
        (await readFile('/sys/fs/cgroup' + path + '/' + name, 'utf8')).trim();
      const [quota, period] = (await read('cpu.max')).split(' ').map(Number);
      expect(quota / period).toBeCloseTo(0.4);
      expect(Number(await read('memory.max'))).toBe(112 * 1024 * 1024);
      expect(await read('memory.swap.max')).toBe('0');
      expect(await read('pids.max')).toBe('28');
      verified = true;
      return started;
    });
    return container;
  });
  await expect(runFixture(docker, limits, 250)).rejects.toThrow(ExecutionTimeout);
  expect(verified).toBe(true);
  await expect(docker.getContainer(id).inspect()).rejects.toMatchObject({ statusCode: 404 });
}, 30000);
