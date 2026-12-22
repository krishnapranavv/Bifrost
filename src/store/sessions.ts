import type { Pool } from 'pg';

export function sessionReader(db: Pick<Pool, 'query'>) {
  return async (id: string, owner: string) => {
    const result = await db.query(
      `SELECT id, state, policy_name, policy_version, created_at, expires_at
       FROM sessions WHERE id = $1 AND owner_id = $2`,
      [id, owner]
    );
    return result.rows[0];
  };
}
