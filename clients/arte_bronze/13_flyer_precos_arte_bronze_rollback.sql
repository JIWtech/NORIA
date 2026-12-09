-- Rollback de 13_flyer_precos_arte_bronze.sql para Arte Bronze: tira shows_prices do flyer tabela_precos.
-- Com o motor do repositório publicado, a correção de preço não pedido volta a levar a tabela junto.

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
    raise exception 'ARTE_BRONZE_FLYER_PRECOS_ROLLBACK_PRECONDITION';
  end if;

  update public.tenant_settings
  set settings = jsonb_set(v_settings, '{flyers}', (
        select jsonb_agg(case when flyer->>'id' = 'tabela_precos' then flyer - 'shows_prices' else flyer end
          order by position)
        from jsonb_array_elements(v_flyers) with ordinality as item(flyer, position))),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
