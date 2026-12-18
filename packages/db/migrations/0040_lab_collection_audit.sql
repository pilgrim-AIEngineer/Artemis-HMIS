-- LAB-02: audit + touch triggers on the lab order and sample tables (AGENTS.md rule 5): who
-- collected or rejected a tube, and every move of a test to a redrawn tube, stay in audit_log.
-- Grants need no change (default privileges from 0001: no DELETE).
SELECT public.hmis_register_business_table('public.lab_order');
--> statement-breakpoint
SELECT public.hmis_register_business_table('public.lab_sample');
--> statement-breakpoint
SELECT public.hmis_register_business_table('public.lab_order_item');
