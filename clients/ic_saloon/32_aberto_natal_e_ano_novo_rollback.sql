-- Desfaz 32_aberto_natal_e_ano_novo.sql: os dois horários voltam ao valor anterior (md5 682524bd1b466c0e82d2395519418f0c).
do $$
declare
  v_tenant constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_antes constant text := '682524bd1b466c0e82d2395519418f0c';
  v_linhas integer;
begin
  update public.tenant_settings
     set business_hours = business_hours - 'date_hours',
         settings = settings #- '{business_hours,date_hours}'
   where tenant_id = v_tenant
     and md5((business_hours - 'date_hours')::text) = v_antes
     and md5(((settings->'business_hours') - 'date_hours')::text) = v_antes;
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'IC_SALON_HORARIO_MUDOU: confira business_hours antes de desfazer'; end if;
end $$;
