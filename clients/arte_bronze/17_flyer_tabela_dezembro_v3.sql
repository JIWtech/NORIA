-- ARTE BRONZE: flyer novo da Tabela de Dezembro (pedido do João, 12/12/2026: "faça exatamente como tá no novo flyer").
-- O flyer novo da Thaís tem os mesmos 13 valores e os mesmos horários extras (05:00, 06:00, 20:30, 21:00, 22:00) da v2, mas
-- não tem a Intensificação de máquina (R$ 20). Então:
--   1) o flyer tabela_precos passa a mandar a imagem nova, arte_bronze/flyers/tabela_dezembro_v3.jpg (enviada antes ao
--      Storage, com outro nome, para a v2 continuar lá para o rollback);
--   2) a Intensificação de máquina sai do catálogo (desativada, não apagada).
-- O prompt não muda: ele cita só a Intensificação, que continua no flyer. Não depende da 16.
-- Ordem: 1) enviar a imagem para product-catalog/arte_bronze/flyers/tabela_dezembro_v3.jpg (sem ela este arquivo recusa rodar);
-- 2) este arquivo. Rollback: 17_flyer_tabela_dezembro_v3_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_antiga constant text := 'arte_bronze/flyers/tabela_dezembro_v2.jpg';
  v_nova constant text := 'arte_bronze/flyers/tabela_dezembro_v3.jpg';
  v_flyers jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') not in ('arte_bronze_recepcao_v3_pos_black', 'arte_bronze_recepcao_v3_1_tom_thais')
     or v_settings ? 'arte_bronze_v32_rollback'
     or (select count(*) from jsonb_array_elements(v_settings->'flyers') as item(flyer)
         where flyer->>'id' = 'tabela_precos' and flyer->>'storage_path' = v_antiga) <> 1
     or not exists (select 1 from public.tenant_service_catalog
                    where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and external_id = 'intensificacao_maquina' and active) then
    raise exception 'ARTE_BRONZE_V32_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'product-catalog' and name = v_nova) then
    raise exception 'ARTE_BRONZE_V32_IMAGEM_AUSENTE: %', v_nova;
  end if;

  select jsonb_agg(case when flyer->>'id' = 'tabela_precos'
      then flyer || jsonb_build_object('storage_path', v_nova) else flyer end order by ordem)
  into v_flyers
  from jsonb_array_elements(v_settings->'flyers') with ordinality as item(flyer, ordem);

  update public.tenant_settings
  set settings = v_settings || jsonb_build_object(
        'flyers', v_flyers,
        'arte_bronze_v32_rollback', jsonb_build_object('flyers', v_settings->'flyers')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog
set active = false, updated_at = now()
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and external_id = 'intensificacao_maquina';

notify pgrst, 'reload schema';

commit;
