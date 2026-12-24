-- Rollback de 12_proposta_mensagens_bloqueio_reserva.sql: remove só a chave business_facts.audience.invalid_name_message.
-- PROPOSTA, NÃO APLICADA: só faz sentido depois da 12 e exige a mesma autorização.
-- Trava: só age sobre o audience exato que a 12 deixou (md5). Se alguém o editou depois, aborta sem gravar.
begin;

do $desfaz$
begin
  update public.tenant_settings s
  set settings = s.settings #- '{business_facts,audience,invalid_name_message}',
    updated_at = now()
  where s.tenant_id = '563a93cd-a5c1-4412-a65f-be2e2d41bb88'::uuid
    and exists (select 1 from public.tenants t where t.id = s.tenant_id and t.slug = 'clinica_nubia_oficial')
    and md5((s.settings #> '{business_facts,audience}')::text) = '8bfd838892e0220d37b6786ba124bd38';
  if not found then
    raise exception 'NB_BRONZE_MENSAGENS_BLOQUEIO_ROLLBACK: business_facts.audience não está como a proposta 12 deixou; nada foi gravado';
  end if;
end
$desfaz$;

commit;
