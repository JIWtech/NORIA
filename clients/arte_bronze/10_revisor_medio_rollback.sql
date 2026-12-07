-- ARTE BRONZE: desfaz 10_revisor_medio.sql (o revisor volta ao raciocínio padrão do modelo).

begin;

update public.tenant_settings
set settings = settings - 'review_thinking_level'
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  and settings->>'review_thinking_level' = 'medium';

commit;
