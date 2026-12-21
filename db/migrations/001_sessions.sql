CREATE TABLE policies (
  name text NOT NULL CHECK (btrim(name) <> ''),
  version integer NOT NULL CHECK (version > 0),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (name, version)
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id text NOT NULL CHECK (btrim(owner_id) <> ''),
  policy_name text NOT NULL,
  policy_version integer NOT NULL,
  runtime_id text UNIQUE,
  state text NOT NULL DEFAULT 'requested' CHECK (state IN
    ('requested','queued','provisioning','ready','closing','closed','failed')),
  cleanup_status text NOT NULL DEFAULT 'none' CHECK (cleanup_status IN ('none','pending','removed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  FOREIGN KEY (policy_name, policy_version) REFERENCES policies(name, version)
);
CREATE INDEX sessions_owner ON sessions(owner_id, created_at);
CREATE INDEX sessions_expiry ON sessions(expires_at) WHERE state <> 'closed';

CREATE TABLE executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN
    ('queued','running','succeeded','failed','cancelled','timed_out')),
  queued_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  deadline timestamptz NOT NULL CHECK (deadline > queued_at),
  finished_at timestamptz,
  exit_code integer,
  stdout text,
  stderr text,
  truncated boolean NOT NULL DEFAULT false,
  error_code text,
  UNIQUE (session_id, id)
);
CREATE INDEX execution_queue ON executions(queued_at) WHERE state = 'queued';

CREATE TABLE artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id),
  logical_name text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('input','output')),
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  checksum text NOT NULL,
  storage_ref text NOT NULL UNIQUE,
  UNIQUE (session_id, direction, logical_name)
);
