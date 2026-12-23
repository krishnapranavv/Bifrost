import express from 'express';
import type { Pool } from 'pg';
import { parsePolicy } from '../policy/fixture.js';
import { isSessionId } from '../api/validation.js';
import { inputLimit, outputLimit, readArtifact, storeArtifact } from './files.js';

export function artifactRoutes(pool: Pool) {
  const router = express.Router();
  const raw = express.raw({ type: 'text/csv', limit: inputLimit, inflate: false });
  router.post('/:id/artifacts', (req, res, next) => {
    if (!isSessionId(req.params.id) || (req.get('X-Artifact-Name') ?? 'sales.csv') !== 'sales.csv') {
      res.status(400).json({ error: 'invalid_artifact' });
      return;
    }
    if (!req.is('text/csv')) {
      res.status(415).json({ error: 'csv_required' });
      return;
    }
    raw(req, res, (err?: { status: number }) => {
      if (err) res.status(err.status === 413 ? 413 : 400).json({ error: 'invalid_upload' });
      else next();
    });
  }, async (req, res) => {
    const data = req.body;
    if (!Buffer.isBuffer(data) || !data.length || data.includes(0) || !data.toString().startsWith('item,amount\n') &&
        !data.toString().startsWith('item,amount\r\n')) {
      res.status(400).json({ error: 'invalid_csv' });
      return;
    }
    const client = await pool.connect().catch(() => null);
    if (!client) { res.sendStatus(503); return; }
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(`SELECT p.definition, s.state, s.active_execution_id, s.expires_at > now() AS valid
        FROM sessions s JOIN policies p ON (s.policy_name,s.policy_version)=(p.name,p.version)
        WHERE s.id=$1 AND s.owner_id=$2 FOR UPDATE OF s`, [req.params.id, res.locals.owner]);
      const session = rows[0];
      if (!session) res.status(404).json({ error: 'session_not_found' });
      else if (!parsePolicy(session.definition)?.artifacts) res.status(403).json({ error: 'upload_denied' });
      else if (!session.valid || session.state !== 'requested' || session.active_execution_id) {
        res.status(409).json({ error: 'session_unavailable' });
      } else {
        const stored = await storeArtifact(client, String(req.params.id), data);
        await client.query('COMMIT');
        res.status(201).json(stored);
        return;
      }
      await client.query('ROLLBACK');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error instanceof Error && 'code' in error && error.code === '23505') {
        res.status(409).json({ error: 'input_exists' });
      } else if (!res.headersSent) res.status(503).json({ error: 'storage_unavailable' });
    } finally {
      client.release();
    }
  });

  router.get('/:id/artifacts/:artifact', async (req, res) => {
    const { id, artifact } = req.params;
    if (!isSessionId(id) || !isSessionId(artifact)) {
      res.status(400).json({ error: 'invalid_id' });
      return;
    }
    try {
      const { rows } = await pool.query(`SELECT a.storage_ref,a.checksum,p.definition FROM artifacts a
        JOIN sessions s ON a.session_id=s.id JOIN policies p ON (p.name,p.version)=(s.policy_name,s.policy_version)
        JOIN executions e ON e.id=a.execution_id
        WHERE s.id=$1 AND s.owner_id=$2 AND a.id=$3 AND a.direction='output'
          AND s.state='requested' AND s.expires_at>now() AND e.state='succeeded'`,
        [id, res.locals.owner, artifact]);
      const file = rows[0];
      if (!file || !parsePolicy(file.definition)?.artifacts) {
        res.status(404).json({ error: 'artifact_not_found' });
        return;
      }
      res.attachment('summary.json').send(await readArtifact(file.storage_ref, file.checksum, outputLimit));
    } catch {
      res.status(503).json({ error: 'storage_unavailable' });
    }
  });
  return router;
}
