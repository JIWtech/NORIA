-- Rollback de 15_proposta_regra_em_um_lugar.sql: devolve policies e group_booking.policy como estavam em 24/12/2026.
-- PROPOSTA, NÃO APLICADA: só faz sentido depois da 15 e exige a mesma autorização.
-- Trava: só age sobre os valores exatos que a 15 deixou (md5). Se alguém os editou depois, aborta sem gravar.
begin;

do $desfaz$
begin
  update public.tenant_settings s
  set settings = jsonb_set(jsonb_set(s.settings,
      '{business_facts,policies}', jsonb_set(s.settings #> '{business_facts,policies}', '{4}',
        to_jsonb('Agendamento confirmado mediante pagamento antecipado de 50%, sujeito a verificacao humana do sinal.'::text))
        || jsonb_build_array('Atendimento exclusivo para o público feminino (não atendemos homens).'::text)),
      '{business_facts,group_booking,policy}',
        to_jsonb('Cliente e amiga podem agendar juntas quando as duas fizerem procedimento: cada uma tem o seu agendamento, o seu horário e o seu sinal de 50%, e o agendamento é feito uma pessoa por vez.'::text)),
    updated_at = now()
  where s.tenant_id = '563a93cd-a5c1-4412-a65f-be2e2d41bb88'::uuid
    and exists (select 1 from public.tenants t where t.id = s.tenant_id and t.slug = 'clinica_nubia_oficial')
    and md5((s.settings #> '{business_facts,policies}')::text) = '0dc3319c126d0ee10757429ed220a513'
    and md5((s.settings #> '{business_facts,group_booking}')::text) = '537078391d7b298d7eb41d9d6e43e781';
  if not found then
    raise exception 'NB_BRONZE_REGRA_UNICA_ROLLBACK: policies ou group_booking não estão como a proposta 15 deixou; nada foi gravado';
  end if;
end
$desfaz$;

commit;
