-- PROPOSTA, NÃO APLICADA. JOYERÍA: horário de atendimento na coluna tenant_settings.business_hours.
-- Rollback: proposta_horario_rollback.sql.
--
-- Motivo: a coluna está vazia ({}), então o motor trata o horário como não configurado, embora o prompt no ar já informe
-- segunda a sexta, das 9h às 17h. O valor abaixo é esse mesmo horário, no formato já usado pela Gênesis e lido pelo motor,
-- pelo painel e pelo relatório financeiro.
-- O prompt continua dizendo o horário: hoje o motor passa ao modelo da JOYERÍA só "aberto ou fechado", sem os dias e horas.
-- Proteção: só altera a JOYERÍA e só se a coluna ainda estiver vazia e o prompt for o conferido em 24/12/2026.
begin;

do $$
declare affected integer;
begin
  update public.tenant_settings s
  set business_hours = '{
    "start": "09:00", "end": "17:00",
    "days": ["segunda", "terca", "quarta", "quinta", "sexta"],
    "saturday": {"closed": true}, "sunday": {"closed": true},
    "schedule": {
      "segunda": {"start": "09:00", "end": "17:00"}, "terca": {"start": "09:00", "end": "17:00"},
      "quarta": {"start": "09:00", "end": "17:00"}, "quinta": {"start": "09:00", "end": "17:00"},
      "sexta": {"start": "09:00", "end": "17:00"}, "sabado": {"closed": true}, "domingo": {"closed": true}
    },
    "timezone": "America/Sao_Paulo"
  }'::jsonb, updated_at = now()
  from public.tenants t
  where t.id = s.tenant_id and t.slug = 'joyeria' and s.tenant_id = '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74'
    and md5(s.business_hours::text) = '99914b932bd37a50b983c5e7c90ae93b'
    and md5(s.settings->>'system_prompt') = '1cdb0d4d6d26958c93f02a249fbbae2b';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'JOYERIA_HORARIO_DIFERENTE_DO_ESPERADO'; end if;
end $$;

commit;
