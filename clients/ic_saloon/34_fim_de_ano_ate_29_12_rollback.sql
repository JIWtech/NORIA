-- Desfaz 34_fim_de_ano_ate_29_12.sql: horário e texto da IA voltam ao que era (01/01/2027 aberto; 28/12, 30/12 e 31/12 pelo
-- dia da semana).
do $$
declare
  v_tenant constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_horario constant text := '1d54f9cc1e9134a49e95ff2b8a0a52e5';
  v_prompt constant text := '57a1d6808807f1f055ba6358d7f2e68f';
  v_novas constant text[] := array['2026-12-28', '2026-12-30', '2026-12-31'];
  v_antiga constant jsonb := '{"2027-01-01": {"start": "09:00", "end": "18:00"}}';
  v_linhas integer;
begin
  update public.tenant_settings
     set business_hours = jsonb_set(business_hours, '{date_hours}', ((business_hours->'date_hours') - v_novas) || v_antiga),
         settings = jsonb_set(
           jsonb_set(settings, '{business_hours,date_hours}', ((settings#>'{business_hours,date_hours}') - v_novas) || v_antiga),
           '{system_prompt}', to_jsonb(replace(settings->>'system_prompt',
             'segunda, 28/12/2026, abre das 9h às 18h; 30/12/2026, 31/12/2026 e 01/01/2027, fechado.',
             '25/12/2026 e 01/01/2027 abrem normalmente.')))
   where tenant_id = v_tenant
     and md5(business_hours::text) = v_horario
     and md5((settings->'business_hours')::text) = v_horario
     and md5(settings->>'system_prompt') = v_prompt;
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'IC_SALON_FIM_DE_ANO_MUDOU: confira o horário e o prompt antes de desfazer'; end if;

  perform 1 from public.tenant_settings
   where tenant_id = v_tenant
     and md5(business_hours::text) = '88bdf805322621953ed35eca5be4ee54'
     and md5((settings->'business_hours')::text) = '88bdf805322621953ed35eca5be4ee54'
     and md5(settings->>'system_prompt') = '2b00041c627ff527e479fee5926fea7e';
  if not found then raise exception 'IC_SALON_FIM_DE_ANO_DIVERGENTE'; end if;
end $$;
