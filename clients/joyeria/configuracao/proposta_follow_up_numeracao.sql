-- PROPOSTA, NÃO APLICADA. JOYERÍA: o follow-up de 3 horas deixa de oferecer ajuda com numeração.
-- Rollback: proposta_follow_up_numeracao_rollback.sql.
--
-- Motivo: o prompt no ar só permite falar de numeração depois que a pessoa diz que quer comprar um modelo, e o objetivo do
-- passo de 3h mandava oferecer isso a quem só parou de responder. Os outros dois passos não mudam.
-- Proteção: só altera a política de WhatsApp da JOYERÍA e só se os passos no ar forem os conferidos em 24/12/2026.
begin;

do $$
declare affected integer;
begin
  update public.follow_up_policies
  set steps = jsonb_set(steps, '{0,objective}',
      to_jsonb('Perguntar com leveza se ficou alguma dúvida sobre as alianças e oferecer ajuda com o modelo, sem repetir a mensagem anterior.'::text)),
    updated_at = now()
  where id = 'f69a9870-adce-43fd-8f11-1139c0231cdb' and tenant_id = '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74'
    and channel_type = 'whatsapp' and steps->0->>'key' = '3h'
    and md5(steps::text) = 'd113e1e39f3b1ad8ab08ae793c64e82e';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'JOYERIA_POLITICA_DIFERENTE_DO_ESPERADO'; end if;
end $$;

commit;
