import express, { type RequestHandler } from 'express';

export function isSessionId(id: string) {
  return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
}

export function sessionInput(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const fields = Object.keys(value);
  if (fields.length !== 2 || !fields.includes('policy') || !fields.includes('version')) return;
  const { policy, version } = value as Record<string, unknown>;
  if (typeof policy !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(policy)) return;
  if (typeof version !== 'number' || !Number.isInteger(version) ||
      version < 1 || version > 2147483647) return;
  return { policy, version };
}

const parse = express.json({ limit: '8kb', inflate: false });
function validateBody(check: (value: unknown) => unknown, code: string): RequestHandler {
  return (req, res, next) => {
    if (!req.is('application/json')) {
      res.status(415).json({ error: 'json_required' });
      return;
    }
    parse(req, res, (error?: { status?: number }) => {
      if (error) {
        const status = error.status === 413 || error.status === 415 ? error.status : 400;
        res.status(status).json({ error: status === 413 ? 'body_too_large' : 'invalid_json' });
        return;
      }
      const input = check(req.body);
      if (!input) {
        res.status(400).json({ error: code });
        return;
      }
      res.locals.input = input;
      next();
    });
  };
}

export const validateSessionBody = validateBody(sessionInput, 'invalid_session');
export const validateFixture = validateBody(value => {
  if (value && typeof value === 'object' && Object.keys(value).length === 1 &&
      'fixture' in value && value.fixture === 'csv') return value;
}, 'invalid_fixture');
