-- PROPOSTA, NÃO APLICADA. Desfaz proposta_follow_up_numeracao.sql: voltam os objetivos anteriores dos três passos.
-- Aborta se a política tiver sido editada depois.
begin;

do $$
declare
  previous jsonb;
  affected integer;
begin
  select jsonb_set(jsonb_set(jsonb_set(steps,
      '{0,objective}', to_jsonb('Perguntar com leveza se ficou alguma dúvida sobre as alianças e oferecer ajuda com modelo e numeração, sem repetir a mensagem anterior.'::text)),
      '{1,objective}', to_jsonb('Retomar o interesse lembrando o que a pessoa buscava e oferecer as opções mais escolhidas pelos casais, sem pressão.'::text)),
      '{2,objective}', to_jsonb('Última retomada: lembrar que o atendimento é personalizado para modelo, numeração e prazo, de forma acolhedora e sem pressão.'::text))
  into previous from public.follow_up_policies
  where id = 'f69a9870-adce-43fd-8f11-1139c0231cdb' and tenant_id = '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74'
    and steps#>>'{0,objective}' = 'Perguntar com leveza se ficou alguma dúvida sobre as alianças e oferecer ajuda com o modelo, sem repetir a mensagem anterior.'
    and steps#>>'{1,objective}' = 'Retomar o interesse lembrando o que a pessoa buscava e se oferecer para continuar ajudando na escolha, sem pressão.'
    and steps#>>'{2,objective}' = 'Última retomada: lembrar que o atendimento é personalizado e que a loja continua à disposição, de forma acolhedora e sem pressão.'
  for update;
  if previous is null or md5(previous::text) <> 'd113e1e39f3b1ad8ab08ae793c64e82e' then
    raise exception 'JOYERIA_POLITICA_DIFERENTE_DO_ESPERADO';
  end if;
  update public.follow_up_policies set steps = previous, updated_at = now()
  where id = 'f69a9870-adce-43fd-8f11-1139c0231cdb' and tenant_id = '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'JOYERIA_POLITICA_DIFERENTE_DO_ESPERADO'; end if;
end $$;

commit;
