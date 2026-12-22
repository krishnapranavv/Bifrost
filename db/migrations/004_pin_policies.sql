-- Existing rows remain readable. Invalid historical policies fail validation
-- in the service and cannot authorize new work.
ALTER TABLE policies ADD CONSTRAINT policy_shape CHECK (
  name ~ '^[A-Za-z0-9_-]{1,64}$'
  AND definition @> '{"default":"deny"}'
  AND definition - ARRAY['default','fixture','limits'] = '{}'::jsonb
  AND (NOT definition ? 'fixture' OR definition @> '{"fixture":"csv"}')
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

CREATE FUNCTION protect_policy_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Policy versions are immutable' USING ERRCODE = '23514';
END
$$;

CREATE TRIGGER immutable_policies BEFORE UPDATE OR DELETE ON policies
FOR EACH ROW EXECUTE FUNCTION protect_policy_version();

CREATE TRIGGER pinned_session_policy BEFORE UPDATE ON sessions
FOR EACH ROW WHEN (OLD.policy_name IS DISTINCT FROM NEW.policy_name
                OR OLD.policy_version IS DISTINCT FROM NEW.policy_version)
EXECUTE FUNCTION protect_policy_version();
