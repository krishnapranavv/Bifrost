import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Pool } from 'pg';
import { isSessionId } from '../api/validation.js';

export const inputLimit = 64 * 1024;
export const outputLimit = 1024;
export const maxReports = 4;
type DB = Pick<Pool, 'query'>;

async function location(ref: string) {
  if (!isSessionId(ref)) throw new Error('Invalid storage reference');
  const root = resolve('.bifrost/artifacts');
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (!(await lstat(root)).isDirectory()) throw new Error('Invalid artifact root');
  return join(root, ref);
}

const checksum = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export async function readArtifact(ref: string, digest: string, limit: number) {
  const file = await open(await location(ref), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new Error('Invalid artifact');
    const data = await file.readFile();
    if (checksum(data) !== digest) throw new Error('Artifact changed');
    return data;
  } finally {
    await file.close();
  }
}

export async function storeArtifact(db: DB, session: string, data: Buffer, execution?: string) {
  if (!data.length || data.length > (execution ? outputLimit : inputLimit)) throw new Error('Invalid size');
  const ref = randomUUID();
  const path = await location(ref);
  const file = await open(path, 'wx', 0o400);
  try {
    try {
      await file.writeFile(data);
    } finally {
      await file.close();
    }
    const row = await db.query(`INSERT INTO artifacts
      (session_id,logical_name,direction,size_bytes,checksum,storage_ref,execution_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id,size_bytes`,
      [session, execution ? execution + '.json' : 'sales.csv', execution ? 'output' : 'input',
        data.length, checksum(data), ref, execution]);
    return row.rows[0];
  } catch (error) {
    await unlink(path);
    throw error;
  }
}

export async function clearArtifacts(db: DB, session: string, owner: string) {
  const rows = await db.query(`SELECT a.storage_ref FROM artifacts a JOIN sessions s ON s.id=a.session_id
    WHERE s.id=$1 AND s.owner_id=$2 AND s.state='closed'`, [session, owner]);
  for (const row of rows.rows) {
    await unlink(await location(row.storage_ref)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  if (rows.rowCount) await db.query('DELETE FROM artifacts WHERE session_id=$1', [session]);
}
