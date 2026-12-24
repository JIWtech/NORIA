-- Desfaz 13_fechado_25_e_26_dezembro.sql: a coluna volta ao valor anterior (md5 3e9fcb56661a9b7996e2d1fd2526591c).
do $$
declare
  v_tenant constant uuid := '563a93cd-a5c1-4412-a65f-be2e2d41bb88';
  v_linhas integer;
begin
  update public.tenant_settings
     set business_hours = business_hours - 'holiday' - 'holiday_dates'
   where tenant_id = v_tenant
     and business_hours->'holiday_dates' = '["2026-12-25", "2026-12-26"]'::jsonb
     and md5((business_hours - 'holiday' - 'holiday_dates')::text) = '3e9fcb56661a9b7996e2d1fd2526591c';
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'NB_BRONZE_HORARIO_MUDOU: confira a coluna business_hours antes de desfazer'; end if;
end $$;
