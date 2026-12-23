import type { Pool } from 'pg';
import { artifactRoutes } from './artifacts/routes.js';
import type { executionStore } from './executions/jobs.js';
import express from 'express';

import type { SessionStore } from './store/sessions.js';
import { isSessionId, validateFixture, validateSessionBody } from './api/validation.js';
import { tokenResolver } from './auth/tokens.js';

export function createApp(
  checkDatabase: () => Promise<void>,
  sessions: SessionStore,
  resolveOwner = tokenResolver(),
  jobs?: ReturnType<typeof executionStore>,
  pool?: Pool
) {
  const app = express();
  app.disable('x-powered-by');
  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/readyz', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await checkDatabase();
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  app.use('/v1', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const owner = resolveOwner(req.get('authorization'));
    if (!owner) {
      res.set('WWW-Authenticate', 'Bearer');
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    res.locals.owner = owner;
    next();
  });

  app.use('/v1/sessions', (req, res, next) => {
    if (Object.keys(req.query).length) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    next();
  });

  if (pool) app.use('/v1/sessions', artifactRoutes(pool));

  app.post('/v1/sessions', validateSessionBody, async (_req, res) => {
    try {
      const session = await sessions.create(res.locals.owner, res.locals.input);
      if (!session) {
        res.status(404).json({ error: 'policy_not_found' });
        return;
      }
      res.location('/v1/sessions/' + session.id).status(201).json(session);
    } catch {
      res.status(503).json({ error: 'database_unavailable' });
    }
  });

  app.delete('/v1/sessions/:id', async (req, res) => {
    if (!isSessionId(req.params.id)) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    try {
      const outcome = await sessions.close(req.params.id, res.locals.owner);
      if (outcome === 'missing') res.status(404).json({ error: 'session_not_found' });
      else if (outcome === 'conflict') res.status(409).json({ error: 'invalid_transition' });
      else res.status(204).end();
    } catch {
      res.status(503).json({ error: 'database_unavailable' });
    }
  });

  app.get('/v1/sessions/:id', async (req, res) => {
    if (!isSessionId(req.params.id)) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    try {
      const session = await sessions.read(req.params.id, res.locals.owner);
      if (!session) {
        res.status(404).json({ error: 'session_not_found' });
        return;
      }
      res.json(session);
    } catch {
      res.status(503).json({ error: 'database_unavailable' });
    }
  });
  app.post('/v1/sessions/:id/executions', validateFixture, async (req, res) => {
    if (!isSessionId(String(req.params.id))) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    try {
      if (!jobs) throw new Error('Missing execution store');
      const { status, body } = await jobs.submit(String(req.params.id), res.locals.owner);
      if (status === 202) res.location('/v1/executions/' + body.id);
      res.status(status).json(body);
    } catch {
      res.status(503).json({ error: 'database_unavailable' });
    }
  });

  app.get('/v1/executions/:id', async (req, res) => {
    if (!isSessionId(req.params.id) || Object.keys(req.query).length) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    try {
      if (!jobs) throw new Error('Missing execution store');
      const job = await jobs.read(req.params.id, res.locals.owner);
      if (!job) res.status(404).json({ error: 'execution_not_found' });
      else res.json(job);
    } catch {
      res.status(503).json({ error: 'database_unavailable' });
    }
  });
  return app;
}
