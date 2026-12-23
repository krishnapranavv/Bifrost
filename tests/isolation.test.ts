import { afterEach, expect, it, vi } from 'vitest';
import { runFixture } from '../src/runtime/docker.js';
import { verifyIsolation } from '../src/runtime/isolation.js';

vi.mock('../src/runtime/docker.js', () => ({ runFixture: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
});

it('requires complete, clean output from the staged CSV', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
  const ok = { stdout: '{"total": 37}\n', stderr: '', exitCode: 0, truncated: false };
  vi.mocked(runFixture).mockResolvedValueOnce(ok);
  await verifyIsolation();
  for (const change of [{ stdout: '{"total": 15}\n' }, { stderr: 'warning' },
    { exitCode: 1 }, { truncated: true }]) {
    vi.mocked(runFixture).mockResolvedValueOnce({ ...ok, ...change });
    await expect(verifyIsolation()).rejects.toThrow('Unexpected sandbox probe result');
  }
});
