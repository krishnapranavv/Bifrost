import { parsePolicy, type Limits } from '../policy/fixture.js';
import type { Pool } from 'pg';
import { ExecutionTimeout, IsolationUnavailable, runFixture } from '../runtime/docker.js';

export function executionStore(pool: Pool) {
  async function submit(session: string, owner: string) {
    const lookup = await pool.query(`
      SELECT p.definition FROM sessions s JOIN policies p
        ON (p.name, p.version) = (s.policy_name, s.policy_version)
      WHERE s.id = $1 AND s.owner_id = $2`, [session, owner]);
    if (!lookup.rowCount) return { status: 404, body: { error: 'session_not_found' } };
    if (!parsePolicy(lookup.rows[0].definition)?.allowsCsv) {
      return { status: 403, body: { error: 'fixture_denied' } };
    }
    // One statement reserves the session and queues the job, or does neither.
    const result = await pool.query(`
      WITH reserved AS (
        UPDATE sessions s SET active_execution_id = gen_random_uuid()
        WHERE s.id = $1 AND s.owner_id = $2 AND s.state = 'requested'
          AND s.active_execution_id IS NULL AND s.expires_at > now()
          AND s.runtime_id IS NULL AND s.cleanup_status = 'none'
        RETURNING s.id, s.active_execution_id, s.expires_at
      )
      INSERT INTO executions (id, session_id, deadline)
      SELECT active_execution_id, id, least(expires_at, now() + interval '1 minute')
      FROM reserved RETURNING id, state`, [session, owner]);
    if (result.rowCount) return { status: 202, body: result.rows[0] };
    return { status: 409, body: { error: 'session_unavailable' } };
  }

  async function read(id: string, owner: string) {
    const result = await pool.query(`
      SELECT e.id, e.session_id, e.state, e.exit_code, e.stdout, e.stderr,
             e.truncated, e.error_code, e.queued_at, e.started_at, e.finished_at
      FROM executions e JOIN sessions s ON s.id = e.session_id
      WHERE e.id = $1 AND s.owner_id = $2`, [id, owner]);
    return result.rows[0];
  }
  return { submit, read };
}

type Runner = (limits: Limits) => ReturnType<typeof runFixture>;

export async function runNext(pool: Pool, run: Runner = limits => runFixture(undefined, limits)) {
  const claimed = await pool.query(`
    WITH candidate AS (
      SELECT e.id, p.definition, s.state AS session_state, s.expires_at
      FROM executions e JOIN sessions s ON s.active_execution_id = e.id
      LEFT JOIN policies p ON (p.name, p.version) = (s.policy_name, s.policy_version)
      WHERE e.state = 'queued' ORDER BY e.queued_at, e.id
      FOR UPDATE OF e SKIP LOCKED LIMIT 1
    )
    UPDATE executions e SET state = 'running', started_at = now()
    FROM candidate c WHERE e.id = c.id
    RETURNING e.id, e.deadline > now() AND c.expires_at > now() AS valid,
              c.definition, c.session_state`);
  const job = claimed.rows[0];
  if (!job) return false;

  const policy = parsePolicy(job.definition);
  let result;
  let error = null;
  if (!job.valid) error = 'queue_expired';
  else if (!policy?.allowsCsv || job.session_state !== 'requested') error = 'policy_denied';
  else {
    try {
      result = await run(policy.limits);
      if (result.exitCode !== 0) error = 'fixture_failed';
    } catch (cause) {
      if (cause instanceof ExecutionTimeout) error = 'execution_timeout';
      else error = cause instanceof IsolationUnavailable ? 'isolation_unavailable' : 'runtime_error';
    }
  }
  const state = error === 'execution_timeout' ? 'timed_out' : error ? 'failed' : 'succeeded';
  await pool.query(`
    WITH finished AS (
      UPDATE executions SET state = $2, finished_at = now(), exit_code = $3,
        stdout = $4, stderr = $5, truncated = $6, error_code = $7
      WHERE id = $1 AND state = 'running' RETURNING id, session_id
    )
    UPDATE sessions s SET active_execution_id = NULL FROM finished f
    WHERE s.id = f.session_id AND s.active_execution_id = f.id`,
    [job.id, state, result?.exitCode,
      result?.stdout, result?.stderr, result?.truncated ?? false, error]);
  return true;
}
