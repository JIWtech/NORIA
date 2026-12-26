-- I&C Salon: fecha também no sábado, 02/01/2027, e volta na terça, 05/01/2027. Resposta da equipe ao João em 26/12/2026:
-- segunda e terça (28 e 29/12) das 9h às 18h, 30 e 31/12 fechado, retorno em 05/01. Completa o 34 (03 e 04/01 já fecham
-- por serem domingo e segunda). Horário (coluna e settings, iguais) e texto da IA mudam juntos.
-- Rollback: 35_volta_05_01_rollback.sql
do $$
declare
  v_tenant constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_horario constant text := '1d54f9cc1e9134a49e95ff2b8a0a52e5';
  v_prompt constant text := '57a1d6808807f1f055ba6358d7f2e68f';
  v_datas constant jsonb := '{"2027-01-02": {"closed": true}}';
  v_linhas integer;
begin
  update public.tenant_settings
     set business_hours = jsonb_set(business_hours, '{date_hours}', (business_hours->'date_hours') || v_datas),
         settings = jsonb_set(
           jsonb_set(settings, '{business_hours,date_hours}', (settings#>'{business_hours,date_hours}') || v_datas),
           '{system_prompt}', to_jsonb(replace(settings->>'system_prompt', '30/12/2026, 31/12/2026 e 01/01/2027, fechado.',
             'fechado de 30/12/2026 a 04/01/2027, com volta na terça, 05/01/2027.')))
   where tenant_id = v_tenant
     and md5(business_hours::text) = v_horario
     and md5((settings->'business_hours')::text) = v_horario
     and md5(settings->>'system_prompt') = v_prompt;
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'IC_SALON_FIM_DE_ANO_MUDOU: confira o horário e o prompt antes de aplicar'; end if;

  perform 1 from public.tenant_settings
   where tenant_id = v_tenant
     and md5(business_hours::text) = 'c0e1195b94bde9477523048d2785db19'
     and md5((settings->'business_hours')::text) = 'c0e1195b94bde9477523048d2785db19'
     and md5(settings->>'system_prompt') = '8492435818be8b0bc6dc8b247d2cd2b0';
  if not found then raise exception 'IC_SALON_FIM_DE_ANO_DIVERGENTE'; end if;
end $$;
