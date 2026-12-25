-- PROPOSTA, NÃO APLICADA. Desfaz arquivar_copias_antigas_de_prompt.sql: as cópias voltam de audit_logs para a configuração.
-- Aborta se o arquivo não tiver os quatro tenants ou se alguma das chaves já tiver sido recriada.
begin;

do $$
declare
  item record;
  v_total integer := 0;
begin
  for item in
    select id, tenant_id, payload from public.audit_logs
    where action = 'prompt_backups_archived_20261224' for update
  loop
    update public.tenant_settings set settings = settings || item.payload
    where tenant_id = item.tenant_id and not settings ?| array(select jsonb_object_keys(item.payload));
    if not found then raise exception 'COPIAS_DE_PROMPT_JA_EXISTEM: %', item.tenant_id; end if;
    delete from public.audit_logs where id = item.id;
    v_total := v_total + 1;
  end loop;
  if v_total <> 4 then raise exception 'ARQUIVO_DE_COPIAS_INCOMPLETO: %', v_total; end if;
end $$;

commit;
