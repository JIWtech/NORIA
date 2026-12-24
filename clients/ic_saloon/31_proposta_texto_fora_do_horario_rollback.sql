-- Reverte a proposta 31 do I&C Salon: devolve o closed_day_template de 24/12/2026, se o texto ainda é o que ela gravou.
begin;

do $rollback$
declare
  v_id constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_previous_text constant text := 'Nesse dia o salão não abre. Qual outro dia fica bom para você?';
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
  if v_row.settings->'appointment_request'->>'closed_day_template' = v_previous_text then
    return;
  end if;
  if v_row.settings->'appointment_request'->>'closed_day_template'
    is distinct from 'Nesse dia ou horário o salão não atende. Qual outro dia ou horário fica bom para você?' then
    raise exception 'IC_SALON_TEXTO_FECHADO_ROLLBACK_STATE_CHANGED';
  end if;

  update public.tenant_settings
  set settings = jsonb_set(v_row.settings, '{appointment_request,closed_day_template}', to_jsonb(v_previous_text)),
      updated_at = now()
  where tenant_id = v_id;
end
$rollback$;

commit;
