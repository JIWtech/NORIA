-- Desfaz 25_tabela_vale_em_janeiro.sql: flyers voltam ao valor anterior (md5 328c98b72d5c5ccdd82cec333456ae78).
do $$
declare
  v_tenant constant uuid := 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
  v_flyers jsonb;
begin
  select jsonb_agg(case when f.item->>'id' = 'tabela_precos'
      then f.item || '{"title": "Tabela de Dezembro", "valid_until": "2026-12-31T23:59:59-03:00"}'::jsonb
      else f.item end order by f.ordem)
    into v_flyers
    from public.tenant_settings s, jsonb_array_elements(s.settings->'flyers') with ordinality as f(item, ordem)
   where s.tenant_id = v_tenant;
  if v_flyers is null or md5(v_flyers::text) <> '328c98b72d5c5ccdd82cec333456ae78' then
    raise exception 'ARTE_BRONZE_FLYERS_MUDARAM';
  end if;
  update public.tenant_settings set settings = jsonb_set(settings, '{flyers}', v_flyers) where tenant_id = v_tenant;
end $$;
