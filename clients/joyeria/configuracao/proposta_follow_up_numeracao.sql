-- PROPOSTA, NÃO APLICADA. JOYERÍA: os objetivos do follow-up deixam de pedir o que o prompt proíbe ou o que a IA não tem.
-- Rollback: proposta_follow_up_numeracao_rollback.sql.
--
-- Motivo, por passo:
--   3h e 15d: citavam numeração, que o prompt no ar só permite depois que a pessoa diz que quer comprar um modelo.
--   24h: mandava oferecer "as opções mais escolhidas pelos casais". O follow-up não recebe o catálogo, não há dado de mais
--        vendidos e o prompt proíbe presumir que a pessoa é um casal ou vai casar.
-- Proteção: só altera a política de WhatsApp da JOYERÍA e só se os passos no ar forem os conferidos em 24/12/2026.
begin;

do $$
declare affected integer;
begin
  update public.follow_up_policies
  set steps = jsonb_set(jsonb_set(jsonb_set(steps,
      '{0,objective}', to_jsonb('Perguntar com leveza se ficou alguma dúvida sobre as alianças e oferecer ajuda com o modelo, sem repetir a mensagem anterior.'::text)),
      '{1,objective}', to_jsonb('Retomar o interesse lembrando o que a pessoa buscava e se oferecer para continuar ajudando na escolha, sem pressão.'::text)),
      '{2,objective}', to_jsonb('Última retomada: lembrar que o atendimento é personalizado e que a loja continua à disposição, de forma acolhedora e sem pressão.'::text)),
    updated_at = now()
  where id = 'f69a9870-adce-43fd-8f11-1139c0231cdb' and tenant_id = '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74'
    and channel_type = 'whatsapp' and steps->0->>'key' = '3h'
    and md5(steps::text) = 'd113e1e39f3b1ad8ab08ae793c64e82e';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'JOYERIA_POLITICA_DIFERENTE_DO_ESPERADO'; end if;
end $$;

commit;
