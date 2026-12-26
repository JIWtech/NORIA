-- I&C Salon: abre na segunda, 28/12/2026, das 9h às 18h, e fecha em 30/12, 31/12 e 01/01/2027. Pedido do João em 26/12/2026,
-- depois de a equipe dizer a duas pessoas que o salão vai até 29/12. Substitui o que o 32 e o 33 diziam de 01/01/2027.
-- Horário (coluna e settings, iguais) e texto da IA mudam juntos, para um não contradizer o outro.
-- Rollback: 34_fim_de_ano_ate_29_12_rollback.sql
do $$
declare
  v_tenant constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_horario constant text := '88bdf805322621953ed35eca5be4ee54';
  v_prompt constant text := '2b00041c627ff527e479fee5926fea7e';
  v_datas constant jsonb := '{"2026-12-28": {"start": "09:00", "end": "18:00"}, "2026-12-30": {"closed": true}, "2026-12-31": {"closed": true}, "2027-01-01": {"closed": true}}';
  v_linhas integer;
begin
  update public.tenant_settings
     set business_hours = jsonb_set(business_hours, '{date_hours}', (business_hours->'date_hours') || v_datas),
         settings = jsonb_set(
           jsonb_set(settings, '{business_hours,date_hours}', (settings#>'{business_hours,date_hours}') || v_datas),
           '{system_prompt}', to_jsonb(replace(settings->>'system_prompt', '25/12/2026 e 01/01/2027 abrem normalmente.',
             'segunda, 28/12/2026, abre das 9h às 18h; 30/12/2026, 31/12/2026 e 01/01/2027, fechado.')))
   where tenant_id = v_tenant
     and md5(business_hours::text) = v_horario
     and md5((settings->'business_hours')::text) = v_horario
     and md5(settings->>'system_prompt') = v_prompt;
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'IC_SALON_FIM_DE_ANO_MUDOU: confira o horário e o prompt antes de aplicar'; end if;

  perform 1 from public.tenant_settings
   where tenant_id = v_tenant
     and md5(business_hours::text) = '1d54f9cc1e9134a49e95ff2b8a0a52e5'
     and md5((settings->'business_hours')::text) = '1d54f9cc1e9134a49e95ff2b8a0a52e5'
     and md5(settings->>'system_prompt') = '57a1d6808807f1f055ba6358d7f2e68f';
  if not found then raise exception 'IC_SALON_FIM_DE_ANO_DIVERGENTE'; end if;
end $$;
