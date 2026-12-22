import express from 'express';

import { isSessionId } from './api/validation.js';
import { tokenResolver } from './auth/tokens.js';

export function createApp(
  checkDatabase: () => Promise<void>,
  readSession: (id: string, owner: string) => Promise<unknown>,
  resolveOwner = tokenResolver()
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

  app.get('/v1/sessions/:id', async (req, res) => {
    if (!isSessionId(req.params.id) || Object.keys(req.query).length) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    try {
      const session = await readSession(req.params.id, res.locals.owner);
      if (!session) {
        res.status(404).json({ error: 'session_not_found' });
        return;
      }
      res.json(session);
    } catch {
      res.status(503).json({ error: 'database_unavailable' });
    }
  });
  return app;
}
