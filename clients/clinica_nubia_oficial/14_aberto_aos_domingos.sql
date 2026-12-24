-- NB Bronze: atende aos domingos (João, 24/12/2026; já há reservas para 27/12). A agenda oferecia 8h e 9h30 aos domingos,
-- mas business_hours dizia fechado. Domingo passa a 08:00-11:00: última vaga às 9h30, com sessão de 90 minutos.
-- O horário único (days/start/end) vira horário por dia (schedule), o mesmo formato dos salões. Segunda a sábado não mudam,
-- e 25 e 26/12 seguem fechados. Aplicar depois da 13.
-- Rollback: 14_aberto_aos_domingos_rollback.sql
do $$
declare
  v_tenant constant uuid := '563a93cd-a5c1-4412-a65f-be2e2d41bb88';
  v_linhas integer;
begin
  update public.tenant_settings
     set business_hours = (business_hours - 'days' - 'start' - 'end') || '{"schedule": {
       "segunda": {"start": "08:00", "end": "18:00"}, "terca": {"start": "08:00", "end": "18:00"},
       "quarta": {"start": "08:00", "end": "18:00"}, "quinta": {"start": "08:00", "end": "18:00"},
       "sexta": {"start": "08:00", "end": "18:00"}, "sabado": {"start": "08:00", "end": "18:00"},
       "domingo": {"start": "08:00", "end": "11:00"}}}'::jsonb
   where tenant_id = v_tenant
     and md5(business_hours::text) = '0aeefa1d7e4c63339683b6a659e80f0f';
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'NB_BRONZE_HORARIO_MUDOU'; end if;
end $$;
