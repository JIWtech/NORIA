-- APLICADA em 09/12/2026, 17:28 UTC. Arte Bronze: marca o flyer tabela_precos com shows_prices = true.
-- O revisor do motor de salão (n8n/sources/salon/conversation_adapter.cjs) não manda um flyer com preços junto da
-- correção de um preço que a cliente não pediu. O pacote publicado em 09/12 fazia isso pelo id 'tabela_precos' fixo no
-- código; no repositório o critério é este atributo. Aplique antes de publicar o motor do repositório.
-- Não muda prompt_revision (o 04 confere a revisão) e pode rodar mais de uma vez.
-- Rollback: 13_flyer_precos_arte_bronze_rollback.sql

begin;

do $$
declare
  v_settings jsonb;
  v_flyers jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  v_flyers := v_settings->'flyers';
  if v_flyers is null or jsonb_typeof(v_flyers) <> 'array'
     or (select count(*) from jsonb_array_elements(v_flyers) as item(flyer) where flyer->>'id' = 'tabela_precos') <> 1 then
    raise exception 'ARTE_BRONZE_FLYER_PRECOS_PRECONDITION';
  end if;

  update public.tenant_settings
  set settings = jsonb_set(v_settings, '{flyers}', (
        select jsonb_agg(case when flyer->>'id' = 'tabela_precos' then flyer || '{"shows_prices": true}'::jsonb else flyer end
          order by position)
        from jsonb_array_elements(v_flyers) with ordinality as item(flyer, position))),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
