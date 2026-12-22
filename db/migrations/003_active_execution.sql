-- The session row serializes submission and close. The reference must
-- point to an execution in this same session.
ALTER TABLE sessions ADD COLUMN active_execution_id uuid,
  ADD FOREIGN KEY (id, active_execution_id) REFERENCES executions(session_id, id);

INSERT INTO policies (name, version, definition)
VALUES ('trusted-csv', 1, '{"fixture":"csv","default":"deny"}')
ON CONFLICT DO NOTHING;
