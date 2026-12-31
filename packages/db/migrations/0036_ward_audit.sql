-- IPD-01: audit + touch triggers on the wards master (AGENTS.md rule 5). hmis_app gets SELECT,
-- INSERT and UPDATE but no DELETE from the default privileges set in 0001.
SELECT public.hmis_register_business_table('public.ward');
