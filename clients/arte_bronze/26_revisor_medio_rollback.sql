-- ARTE BRONZE: desfaz 26_revisor_medio.sql (o raciocínio do revisor volta para low).

begin;

update public.tenant_settings
set settings = settings || jsonb_build_object('review_thinking_level', 'low')
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  and settings->>'review_thinking_level' = 'medium';

commit;
