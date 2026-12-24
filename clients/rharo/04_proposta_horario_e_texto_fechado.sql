-- Proposta do Rharo: horário da coluna e texto de dia ou horário fechado (24/12/2026).
-- PROPOSTA, NÃO APLICADA. Aplicar só com autorização explícita.
-- 1. O motor lê o horário da coluna business_hours, que ainda é a cópia do I&C Salon (terça a sábado, 9h às 18h, com
--    feriados fechados). O certo está em settings.business_hours e no prompt v27: terça a sexta, 9h às 19h; sábado, 8h às
--    15h; feriado, a equipe confirma. A coluna passa a ser igual a settings.business_hours.
-- 2. closed_day_template também responde a horário fora do expediente, mas dizia só que o salão não abre no dia.
-- Só age sobre o estado conferido em 24/12/2026 (MD5 dos três valores) e só neste tenant. Reaplicar não muda nada.
-- Rollback: 04_proposta_horario_e_texto_fechado_rollback.sql.
begin;

do $migration$
declare
  v_id constant uuid := 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
  v_hours_md5 constant text := '896d6118df48a4796170337ed0989d2e';
  v_text constant text := 'Nesse dia ou horário o salão não atende. Qual outro dia ou horário fica bom para você?';
  v_row public.tenant_settings%rowtype;
begin
  select s.* into v_row
  from public.tenant_settings s
  join public.tenants t on t.id = s.tenant_id and t.slug = 'rharo'
  where s.tenant_id = v_id
  for update of s;

  if not found then
    raise exception 'RHARO_HORARIO_TENANT_NOT_FOUND';
  end if;
  if md5(v_row.business_hours::text) = v_hours_md5
    and v_row.settings->'appointment_request'->>'closed_day_template' = v_text then
    return;
  end if;
  if md5(v_row.business_hours::text) is distinct from '682524bd1b466c0e82d2395519418f0c'
    or md5((v_row.settings->'business_hours')::text) is distinct from v_hours_md5
    or md5(v_row.settings->'appointment_request'->>'closed_day_template') is distinct from 'c403ced9d1c221278817f45fee9582aa' then
    raise exception 'RHARO_HORARIO_PRECONDITION_FAILED';
  end if;

  update public.tenant_settings
  set business_hours = v_row.settings->'business_hours',
      settings = jsonb_set(v_row.settings, '{appointment_request,closed_day_template}', to_jsonb(v_text)),
      updated_at = now()
  where tenant_id = v_id;
end
$migration$;

commit;
