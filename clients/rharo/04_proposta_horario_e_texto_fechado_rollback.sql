-- Reverte a proposta 04 do Rharo: devolve a coluna business_hours e o closed_day_template de 24/12/2026.
-- Só age se os dois valores ainda são os que a proposta gravou.
begin;

do $rollback$
declare
  v_id constant uuid := 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
  v_previous_hours constant jsonb := '{"holidays":["01-01","04-21","05-01","09-07","10-12","11-02","11-15","11-20","12-25"],"schedule":{"sexta":{"end":"18:00","start":"09:00"},"terca":{"end":"18:00","start":"09:00"},"quarta":{"end":"18:00","start":"09:00"},"quinta":{"end":"18:00","start":"09:00"},"sabado":{"end":"18:00","start":"09:00"},"domingo":{"closed":true},"segunda":{"closed":true}},"holidays_added_by":"22_textos_recibo_confirmacao"}';
  v_previous_text constant text := 'Nesse dia o salão não abre. Qual outro dia fica bom para você?';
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
  if v_row.business_hours = v_previous_hours
    and v_row.settings->'appointment_request'->>'closed_day_template' = v_previous_text then
    return;
  end if;
  if md5(v_row.business_hours::text) is distinct from '896d6118df48a4796170337ed0989d2e'
    or v_row.settings->'appointment_request'->>'closed_day_template'
      is distinct from 'Nesse dia ou horário o salão não atende. Qual outro dia ou horário fica bom para você?' then
    raise exception 'RHARO_HORARIO_ROLLBACK_STATE_CHANGED';
  end if;

  update public.tenant_settings
  set business_hours = v_previous_hours,
      settings = jsonb_set(v_row.settings, '{appointment_request,closed_day_template}', to_jsonb(v_previous_text)),
      updated_at = now()
  where tenant_id = v_id;
end
$rollback$;

commit;
