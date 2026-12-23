import { clearArtifacts } from '../artifacts/files.js';
import { parsePolicy } from '../policy/fixture.js';
import type { Pool } from 'pg';

type Input = { policy: string; version: number };
type Session = {
  id: string;
  state: string;
  policy_name: string;
  policy_version: number;
  created_at: Date;
  expires_at: Date;
};

const columns = 'id, state, policy_name, policy_version, created_at, expires_at';

export function sessionStore(db: Pick<Pool, 'query'>) {
  async function read(id: string, owner: string): Promise<Session | undefined> {
    const result = await db.query<Session>(
      `SELECT ${columns} FROM sessions WHERE id = $1 AND owner_id = $2`, [id, owner]
    );
    return result.rows[0];
  }

  async function create(owner: string, input: Input): Promise<Session | undefined> {
    const policy = await db.query('SELECT definition FROM policies WHERE name = $1 AND version = $2',
      [input.policy, input.version]);
    if (!parsePolicy(policy.rows[0]?.definition)) return;
    const result = await db.query<Session>(
      `INSERT INTO sessions (owner_id, policy_name, policy_version, expires_at)
       SELECT $1, name, version, now() + interval '1 hour'
       FROM policies WHERE name = $2 AND version = $3
       RETURNING ${columns}`,
      [owner, input.policy, input.version]
    );
    return result.rows[0];
  }

  async function close(id: string, owner: string) {
    // Only a session without a runtime can close without a cleanup step.
    const result = await db.query(
      `UPDATE sessions SET state = 'closed'
       WHERE id = $1 AND owner_id = $2 AND state = 'requested'
         AND active_execution_id IS NULL AND runtime_id IS NULL AND cleanup_status = 'none'`, [id, owner]
    );
    if (!result.rowCount) {
      const current = await read(id, owner);
      if (!current) return 'missing';
      if (current.state !== 'closed') return 'conflict';
    }
    await clearArtifacts(db, id, owner);
    return 'closed';
  }

  return { create, read, close };
}

export type SessionStore = ReturnType<typeof sessionStore>;
