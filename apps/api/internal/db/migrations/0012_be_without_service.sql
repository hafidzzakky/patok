-- A Backend claim may name no service: it covers every BE service of the env, for teams whose
-- BE services are not (all) registered in Patok. One holder per env is enforced in code.
ALTER TABLE claims DROP CONSTRAINT claims_service_scope;
ALTER TABLE claims ADD CONSTRAINT claims_service_scope CHECK (whole_env OR service_id IS NOT NULL OR lane IN ('fe', 'be'));
