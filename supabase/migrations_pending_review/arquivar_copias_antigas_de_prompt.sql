-- PROPOSTA, NÃO APLICADA. Tira de tenant_settings.settings as cópias antigas de prompt e guarda em audit_logs.
-- Rollback: arquivar_copias_antigas_de_prompt_rollback.sql.
--
-- Motivo: toda leitura da configuração (motor, roteador e painel) traz também essas cópias, que nenhum código lê. Em 24/12/2026
-- elas eram 89% da configuração da Arte Bronze, 88% da I&C e 81% do Rharo.
-- Fica na configuração só a cópia mais recente de cada tenant (prompt_rollback). Um rollback mais antigo exige antes o rollback
-- deste arquivo. ic_salon_modelo_rollback guarda o modelo da IA, não prompt, e também fica. Lista conferida no banco em 25/12/2026.
-- Não muda prompt, regra, horário nem preço. Sem mudança de schema.
begin;

do $$
declare
  item record;
  v_settings jsonb;
begin
  for item in
    select * from (values
      ('a2defb01-44f8-4eb4-ac28-2b420c995a4c'::uuid, array[
        'arte_bronze_v25_rollback', 'arte_bronze_v26_rollback', 'arte_bronze_v27_rollback', 'arte_bronze_v28_rollback',
        'arte_bronze_v3_rollback', 'arte_bronze_v31_rollback', 'arte_bronze_v32_rollback', 'arte_bronze_v321_rollback',
        'arte_bronze_v33_rollback', 'arte_bronze_v34_rollback', 'arte_bronze_v35_rollback', 'arte_bronze_v36_rollback',
        'arte_bronze_v37_rollback', 'arte_bronze_v38_rollback', 'arte_bronze_v39_rollback', 'arte_bronze_v392_rollback',
        'arte_bronze_vaga_rollback']),
      ('76aff8a0-0466-42b9-a80d-db186ff3d8bd'::uuid, array[
        'salon_v17_rollback', 'salon_v19_rollback', 'salon_v21_rollback', 'salon_v22_rollback', 'system_prompt_v11_backup',
        'system_prompt_v12_backup', 'system_prompt_v13_backup', 'system_prompt_v14_backup', 'system_prompt_v15_backup',
        'system_prompt_v16_backup', 'system_prompt_v18_backup', 'system_prompt_v19_backup', 'system_prompt_v21_backup']),
      ('b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3'::uuid, array[
        'rharo_v20_rollback', 'rharo_v23_rollback', 'rharo_v24_rollback', 'rharo_v25_rollback', 'rharo_v26_rollback',
        'rharo_v27_rollback', 'system_prompt_v18_backup', 'system_prompt_v19_backup', 'system_prompt_v20_backup',
        'system_prompt_v23_backup', 'system_prompt_v24_backup', 'system_prompt_v25_backup', 'system_prompt_v26_backup']),
      ('1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74'::uuid, array['system_prompt_v2_backup'])
    ) as v(tenant_id, chaves)
  loop
    select settings into v_settings from public.tenant_settings where tenant_id = item.tenant_id for update;
    if v_settings is null or not v_settings ?& item.chaves then
      raise exception 'COPIAS_DE_PROMPT_DIFERENTES_DO_ESPERADO: %', item.tenant_id;
    end if;
    insert into public.audit_logs (tenant_id, action, entity_type, payload)
    select item.tenant_id, 'prompt_backups_archived_20261224', 'tenant_settings', jsonb_object_agg(chave, v_settings->chave)
    from unnest(item.chaves) as chave;
    update public.tenant_settings set settings = settings - item.chaves where tenant_id = item.tenant_id;
  end loop;
end $$;

commit;
