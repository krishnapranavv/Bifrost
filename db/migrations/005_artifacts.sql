ALTER TABLE policies DROP CONSTRAINT policy_shape;
-- Existing rows remain readable. Invalid historical policies fail validation
-- in the service and cannot authorize new work.
ALTER TABLE policies ADD CONSTRAINT policy_shape CHECK (
  name ~ '^[A-Za-z0-9_-]{1,64}$'
  AND definition @> '{"default":"deny"}'
  AND definition - ARRAY['default','fixture','limits','artifacts'] = '{}'::jsonb
  AND (NOT definition ? 'fixture' OR definition @> '{"fixture":"csv"}')
  AND (NOT definition ? 'artifacts' OR definition @> '{"fixture":"csv","artifacts":"sales-summary"}')
  AND (NOT definition ? 'limits' OR (
    jsonb_typeof(definition->'limits') = 'object'
    AND (definition->'limits') - ARRAY['cpuMillis','memoryMiB','processes','outputBytes'] = '{}'::jsonb
    AND COALESCE(definition #> '{limits,cpuMillis}', '0'::jsonb) <= '500'::jsonb
    AND COALESCE(definition #> '{limits,memoryMiB}', '0'::jsonb) <= '128'::jsonb
    AND COALESCE(definition #> '{limits,processes}', '0'::jsonb) <= '32'::jsonb
    AND COALESCE(definition #> '{limits,outputBytes}', '0'::jsonb) <= '65536'::jsonb
    AND NOT jsonb_path_exists(definition, '$.limits.* ? (@.type() != "number" || @ <= 0 || @ != @.floor())')
  ))
) NOT VALID;


ALTER TABLE artifacts ADD COLUMN execution_id uuid,
  ADD FOREIGN KEY (session_id, execution_id) REFERENCES executions(session_id, id);
CREATE UNIQUE INDEX one_output_per_job ON artifacts(execution_id);
INSERT INTO policies(name,version,definition)
VALUES ('trusted-csv',2,'{"default":"deny","fixture":"csv","artifacts":"sales-summary"}');
