-- PROPOSTA, NÃO APLICADA. Desfaz unir_contatos_repetidos.sql a partir de audit_logs: reativa os cadastros e devolve as referências.
begin;
set local lock_timeout = '5s';
drop index public.contacts_whatsapp_handle_unique;

do $$
declare
  item record;
  ref record;
begin
  for item in
    select id, tenant_id, entity_id, payload from public.audit_logs
    where action = 'contact_duplicate_merged_20261224' for update
  loop
    update public.contacts set deleted_at = null where id = item.entity_id and tenant_id = item.tenant_id;
    if not found then raise exception 'CONTATO_UNIDO_AUSENTE: %', item.entity_id; end if;
    for ref in select key, value from jsonb_each(item.payload->'refs') loop
      -- Só volta o que ainda aponta para o cadastro que ficou.
      execute format('update public.%I set contact_id = $1 where contact_id = $2 and id in (select value::uuid from jsonb_array_elements_text($3))', ref.key)
        using item.entity_id, (item.payload->>'keeper')::uuid, ref.value;
    end loop;
    delete from public.audit_logs where id = item.id;
  end loop;
end $$;

commit;
