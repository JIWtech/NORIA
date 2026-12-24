-- NB Bronze: fechada em 25/12/2026 (sexta) e 26/12/2026 (sábado), por pedido do João em 24/12/2026.
-- Só a coluna business_hours muda. A mesma lista vale para o expediente que a IA informa (tenantBusinessHoursStatus) e para
-- as vagas e reservas (magia_schedule_day_starts devolve lista vazia, porque a unidade não tem holiday_starts).
-- Rollback: 13_fechado_25_e_26_dezembro_rollback.sql
do $$
declare
  v_tenant constant uuid := '563a93cd-a5c1-4412-a65f-be2e2d41bb88';
  v_linhas integer;
begin
  update public.tenant_settings
     set business_hours = business_hours
       || '{"holiday": {"closed": true}, "holiday_dates": ["2026-12-25", "2026-12-26"]}'::jsonb
   where tenant_id = v_tenant
     and md5(business_hours::text) = '3e9fcb56661a9b7996e2d1fd2526591c';
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'NB_BRONZE_HORARIO_MUDOU: confira a coluna business_hours antes de aplicar'; end if;
end $$;
