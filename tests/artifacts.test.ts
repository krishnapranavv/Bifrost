import { randomUUID } from 'node:crypto';
import { mkdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { readArtifact } from '../src/artifacts/files.js';
import { parsePolicy } from '../src/policy/fixture.js';

it('rejects paths, symlinks and changed contents', async () => {
  await expect(readArtifact('../file', '', 10)).rejects.toThrow('Invalid storage reference');
  await mkdir('.bifrost/artifacts', { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const file = '.bifrost/artifacts/' + id;
  const link = randomUUID();
  await writeFile(file, 'test', { flag: 'wx' });
  try {
    await symlink(id, '.bifrost/artifacts/' + link);
    try {
      await expect(readArtifact(link, '', 10)).rejects.toMatchObject({ code: 'ELOOP' });
      await expect(readArtifact(id, '', 10)).rejects.toThrow('Artifact changed');
    } finally {
      await unlink('.bifrost/artifacts/' + link);
    }
  } finally {
    await unlink(file);
  }
});

it('requires an explicit artifact permission and the fixed CSV action', () => {
  expect(parsePolicy({ default: 'deny', artifacts: 'sales-summary' })).toBeUndefined();
  expect(parsePolicy({ default: 'deny', fixture: 'csv', artifacts: '*' })).toBeUndefined();
  expect(parsePolicy({ default: 'deny', fixture: 'csv' })?.artifacts).toBeFalsy();
});
