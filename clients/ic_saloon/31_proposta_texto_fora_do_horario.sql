-- Proposta do I&C Salon: texto de dia ou horário fechado (24/12/2026).
-- PROPOSTA, NÃO APLICADA. Aplicar só com autorização explícita.
-- closed_day_template também responde a horário fora do expediente, mas dizia só que o salão não abre no dia.
-- Só age sobre o texto conferido em 24/12/2026 (MD5) e só neste tenant. Reaplicar não muda nada.
-- Rollback: 31_proposta_texto_fora_do_horario_rollback.sql.
begin;

do $migration$
declare
  v_id constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_text constant text := 'Nesse dia ou horário o salão não atende. Qual outro dia ou horário fica bom para você?';
  v_row public.tenant_settings%rowtype;
begin
  select s.* into v_row
  from public.tenant_settings s
  join public.tenants t on t.id = s.tenant_id and t.slug = 'ic_salon'
  where s.tenant_id = v_id
  for update of s;

  if not found then
    raise exception 'IC_SALON_TEXTO_FECHADO_TENANT_NOT_FOUND';
  end if;
  if v_row.settings->'appointment_request'->>'closed_day_template' = v_text then
    return;
  end if;
  if md5(v_row.settings->'appointment_request'->>'closed_day_template') is distinct from 'c403ced9d1c221278817f45fee9582aa' then
    raise exception 'IC_SALON_TEXTO_FECHADO_PRECONDITION_FAILED';
  end if;

  update public.tenant_settings
  set settings = jsonb_set(v_row.settings, '{appointment_request,closed_day_template}', to_jsonb(v_text)),
      updated_at = now()
  where tenant_id = v_id;
end
$migration$;

commit;
