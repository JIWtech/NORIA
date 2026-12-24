-- Arte Bronze: a tabela atual vale também em janeiro (João, 24/12/2026). A imagem e os preços do catálogo não mudam.
-- Só o flyer tabela_precos muda: valid_until vai para 31/01/2027 e o título deixa de citar dezembro.
-- Rollback: 25_tabela_vale_em_janeiro_rollback.sql
do $$
declare
  v_tenant constant uuid := 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
  v_linhas integer;
begin
  update public.tenant_settings s
     set settings = jsonb_set(s.settings, '{flyers}', (
       select jsonb_agg(case when f.item->>'id' = 'tabela_precos'
         then f.item || '{"title": "Tabela de preços", "valid_until": "2027-01-31T23:59:59-03:00"}'::jsonb
         else f.item end order by f.ordem)
       from jsonb_array_elements(s.settings->'flyers') with ordinality as f(item, ordem)))
   where s.tenant_id = v_tenant
     and md5((s.settings->'flyers')::text) = '328c98b72d5c5ccdd82cec333456ae78';
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'ARTE_BRONZE_FLYERS_MUDARAM'; end if;
end $$;
