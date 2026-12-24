-- Desfaz 14_aberto_aos_domingos.sql: a coluna volta ao valor da 13 (md5 0aeefa1d7e4c63339683b6a659e80f0f).
-- Para desfazer também o fechamento de 25 e 26/12, rode este antes do 13_fechado_25_e_26_dezembro_rollback.sql.
do $$
declare
  v_tenant constant uuid := '563a93cd-a5c1-4412-a65f-be2e2d41bb88';
  v_antigo constant jsonb := '{"days": ["segunda", "terca", "quarta", "quinta", "sexta", "sabado"], "start": "08:00", "end": "18:00"}';
  v_linhas integer;
begin
  update public.tenant_settings
     set business_hours = (business_hours - 'schedule') || v_antigo
   where tenant_id = v_tenant
     and md5(((business_hours - 'schedule') || v_antigo)::text) = '0aeefa1d7e4c63339683b6a659e80f0f';
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'NB_BRONZE_HORARIO_MUDOU'; end if;
end $$;
