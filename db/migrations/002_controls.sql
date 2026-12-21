CREATE TABLE reservations (
  session_id uuid PRIMARY KEY REFERENCES sessions(id),
  cpu_millis integer NOT NULL CHECK (cpu_millis > 0),
  memory_mib integer NOT NULL CHECK (memory_mib > 0),
  storage_mib integer NOT NULL CHECK (storage_mib > 0),
  acquired_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz CHECK (released_at >= acquired_at)
);

CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id),
  requester_id text NOT NULL,
  reviewer_id text,
  action_digest text NOT NULL,
  policy_version integer NOT NULL CHECK (policy_version > 0),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN
    ('pending','approved','rejected','consumed','expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  decided_at timestamptz,
  consumed_at timestamptz
);
CREATE INDEX approvals_session ON approvals(session_id, state);

CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_id text NOT NULL,
  session_id uuid REFERENCES sessions(id),
  execution_id uuid,
  request_id text NOT NULL,
  operation text NOT NULL,
  policy_version integer,
  decision text NOT NULL,
  reason text,
  CHECK (execution_id IS NULL OR session_id IS NOT NULL),
  FOREIGN KEY (session_id, execution_id) REFERENCES executions(session_id, id)
);
CREATE INDEX audit_history ON audit_events(session_id, id);
