-- Desfaz 35_volta_05_01.sql: 02/01/2027 volta a seguir o dia da semana (sábado, aberto) e o texto da IA volta ao do 34.
do $$
declare
  v_tenant constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_horario constant text := 'c0e1195b94bde9477523048d2785db19';
  v_prompt constant text := '8492435818be8b0bc6dc8b247d2cd2b0';
  v_linhas integer;
begin
  update public.tenant_settings
     set business_hours = business_hours #- '{date_hours,2027-01-02}',
         settings = jsonb_set(settings #- '{business_hours,date_hours,2027-01-02}',
           '{system_prompt}', to_jsonb(replace(settings->>'system_prompt',
             'fechado de 30/12/2026 a 04/01/2027, com volta na terça, 05/01/2027.',
             '30/12/2026, 31/12/2026 e 01/01/2027, fechado.')))
   where tenant_id = v_tenant
     and md5(business_hours::text) = v_horario
     and md5((settings->'business_hours')::text) = v_horario
     and md5(settings->>'system_prompt') = v_prompt;
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'IC_SALON_FIM_DE_ANO_MUDOU: confira o horário e o prompt antes de desfazer'; end if;

  perform 1 from public.tenant_settings
   where tenant_id = v_tenant
     and md5(business_hours::text) = '1d54f9cc1e9134a49e95ff2b8a0a52e5'
     and md5((settings->'business_hours')::text) = '1d54f9cc1e9134a49e95ff2b8a0a52e5'
     and md5(settings->>'system_prompt') = '57a1d6808807f1f055ba6358d7f2e68f';
  if not found then raise exception 'IC_SALON_FIM_DE_ANO_DIVERGENTE'; end if;
end $$;
