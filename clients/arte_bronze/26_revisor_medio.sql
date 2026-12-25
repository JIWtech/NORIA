-- ARTE BRONZE: raciocínio do revisor volta de low para medium (settings.review_thinking_level). O modelo segue o 3.5 Flash-Lite.
-- Autorizado pelo João em 25/12/2026. O low entrou depois de 18/12 sem registro. No teste de 18/12, com este modelo, o low
-- barrou 8 de 13 rascunhos errados e o medium barrou 13 (docs/operations/custo_gemini_por_tenant_2026-12-18.md). Só este tenant.
-- Rollback: 26_revisor_medio_rollback.sql.

begin;

update public.tenant_settings
set settings = settings || jsonb_build_object('review_thinking_level', 'medium')
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  and settings->>'review_model' = 'gemini-3.5-flash-lite'
  and settings->>'review_thinking_level' = 'low';

do $$
begin
  if not exists (select 1 from public.tenant_settings where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
                 and settings->>'review_model' = 'gemini-3.5-flash-lite'
                 and settings->>'review_thinking_level' = 'medium') then
    raise exception 'ARTE_BRONZE_REVISOR_MEDIO_PRECONDITION';
  end if;
end $$;

commit;
