import { expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';
import { Capture, IsolationUnavailable, localDocker, removeFixture, runFixture } from '../src/runtime/docker.js';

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
