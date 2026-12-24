-- PROPOSTA, NÃO APLICADA. Desfaz proposta_horario.sql: volta a coluna business_hours da JOYERÍA para vazia ({}).
-- Aborta se o horário no ar não for exatamente o que a proposta gravou.
begin;

do $$
declare affected integer;
begin
  update public.tenant_settings s
  set business_hours = '{}'::jsonb, updated_at = now()
  from public.tenants t
  where t.id = s.tenant_id and t.slug = 'joyeria' and s.tenant_id = '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74'
    and s.business_hours = '{
    "start": "09:00", "end": "17:00",
    "days": ["segunda", "terca", "quarta", "quinta", "sexta"],
    "saturday": {"closed": true}, "sunday": {"closed": true},
    "schedule": {
      "segunda": {"start": "09:00", "end": "17:00"}, "terca": {"start": "09:00", "end": "17:00"},
      "quarta": {"start": "09:00", "end": "17:00"}, "quinta": {"start": "09:00", "end": "17:00"},
      "sexta": {"start": "09:00", "end": "17:00"}, "sabado": {"closed": true}, "domingo": {"closed": true}
    },
    "timezone": "America/Sao_Paulo"
  }'::jsonb;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'JOYERIA_HORARIO_DIFERENTE_DO_ESPERADO'; end if;
end $$;

commit;
