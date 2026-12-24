-- I&C Salon: aberto em 25/12/2026 e 01/01/2027 (sextas), no horário normal de sexta, por pedido do João em 24/12/2026.
-- date_hours prevalece sobre holidays só nessas datas: os feriados dos outros anos continuam cadastrados, e domingo e
-- segunda seguem fechados. A coluna e settings.business_hours ficam iguais, como estavam.
-- Rollback: 32_aberto_natal_e_ano_novo_rollback.sql
do $$
declare
  v_tenant constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_antes constant text := '682524bd1b466c0e82d2395519418f0c';
  v_datas constant jsonb := '{"date_hours": {"2026-12-25": {"start": "09:00", "end": "18:00"}, "2027-01-01": {"start": "09:00", "end": "18:00"}}}';
  v_linhas integer;
begin
  update public.tenant_settings
     set business_hours = business_hours || v_datas,
         settings = jsonb_set(settings, '{business_hours}', (settings->'business_hours') || v_datas)
   where tenant_id = v_tenant
     and md5(business_hours::text) = v_antes
     and md5((settings->'business_hours')::text) = v_antes;
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'IC_SALON_HORARIO_MUDOU: confira business_hours antes de aplicar'; end if;
end $$;
