-- PROPOSTA, NÃO APLICADA. Desfazer: unir_contatos_repetidos_rollback.sql.
-- Lido em 24/12/2026: NB Bronze 42 grupos, I&C 6, Arte Bronze 4, com o mesmo identificador de WhatsApp no mesmo cliente.
-- Fica o cadastro mais antigo, que é o que o roteador e o painel já usam. Os outros recebem deleted_at (nada é apagado) e
-- o que apontava para eles passa a apontar para o que ficou. Cada mudança é registrada em audit_logs.
-- A Gênesis (wesley_automoveis) está parada e fica fora da união e do índice.
-- Aplicar DEPOIS de publicar o nó "Sincronizar Contato WhatsApp", que passa a reler o cadastro quando perde a corrida.
begin;
set local lock_timeout = '5s';
lock table public.contacts in share row exclusive mode;

do $$
declare
  c_genesis constant uuid := '74b57037-9349-4a9e-889c-b65fb63c983a';
  item record;
  t text;
  v_ids jsonb;
  v_refs jsonb;
begin
  if not exists (select 1 from public.tenants where id = c_genesis and slug = 'wesley_automoveis') then
    raise exception 'TENANT_PARADO_DIFERENTE_DO_ESPERADO';
  end if;
  for item in
    select id, tenant_id, keeper from (
      select id, tenant_id, first_value(id) over (
        partition by tenant_id, external_handle order by created_at, id) as keeper
      from public.contacts
      where source_channel = 'whatsapp' and external_handle is not null and deleted_at is null and tenant_id <> c_genesis
    ) as grupos where id <> keeper
  loop
    v_refs := '{}'::jsonb;
    foreach t in array array['appointments', 'broadcast_campaign_recipients', 'conversations', 'messages', 'opportunities'] loop
      execute format('with movidos as (update public.%I set contact_id = $1 where contact_id = $2 and tenant_id = $3 returning id)
        select coalesce(jsonb_agg(id), ''[]''::jsonb) from movidos', t) into v_ids using item.keeper, item.id, item.tenant_id;
      if v_ids <> '[]'::jsonb then v_refs := v_refs || jsonb_build_object(t, v_ids); end if;
    end loop;
    update public.contacts set deleted_at = now() where id = item.id;
    insert into public.audit_logs (tenant_id, action, entity_type, entity_id, payload)
    values (item.tenant_id, 'contact_duplicate_merged_20261224', 'contacts', item.id,
      jsonb_build_object('keeper', item.keeper, 'refs', v_refs));
  end loop;
end $$;

-- Impede que duas mensagens simultâneas voltem a criar o mesmo contato.
create unique index contacts_whatsapp_handle_unique on public.contacts (tenant_id, external_handle)
  where source_channel = 'whatsapp' and deleted_at is null and tenant_id <> '74b57037-9349-4a9e-889c-b65fb63c983a';

commit;
