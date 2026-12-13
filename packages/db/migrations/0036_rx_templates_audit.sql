-- OPD-08: audit + touch triggers on rx_template (AGENTS.md rule 5). A replaced template keeps its
-- old body in audit_log. Grants need no change (default privileges from 0001: no DELETE).
SELECT public.hmis_register_business_table('public.rx_template');
