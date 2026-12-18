-- LAB-01: audit + touch triggers on the lab setup tables (AGENTS.md rule 5). A changed range keeps
-- its old limits in audit_log. Grants need no change (default privileges from 0001: no DELETE).
SELECT public.hmis_register_business_table('public.lab_parameter');
SELECT public.hmis_register_business_table('public.lab_reference_range');
SELECT public.hmis_register_business_table('public.lab_panel');
SELECT public.hmis_register_business_table('public.lab_panel_item');
