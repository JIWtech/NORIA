-- I&C Salon: redator gemini-3.6-flash com raciocínio low e revisor (review_model) com raciocínio medium.
-- Configuração testada em 04/12 (docs/operations/salon_alinhamento_regras_2026-12-04.md). Só depois do workflow alinhado
-- publicado: o código anterior ignora ai_thinking_level, e o 3.6 sem nível gasta o limite de saída no raciocínio.
-- Aplicação em produção requer autorização explícita. Só age sobre o prompt v19 e o modelo anterior; reaplicar não muda nada.
begin;

do $migration$
declare
  v_id constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_previous public.tenant_settings%rowtype;
begin
  select s.* into v_previous
  from public.tenant_settings s
  join public.tenants t on t.id = s.tenant_id and t.slug = 'ic_salon'
  where s.tenant_id = v_id
  for update of s;

  if not found then
    raise exception 'IC_SALON_MODELO_TENANT_NOT_FOUND';
  end if;
  -- Reaplicar não muda nada.
  if v_previous.settings->>'ai_model' = 'gemini-3.6-flash'
    and v_previous.settings->>'ai_thinking_level' = 'low'
    and v_previous.settings->>'review_thinking_level' = 'medium'
    and v_previous.settings ? 'ic_salon_modelo_rollback' then
    return;
  end if;
  if v_previous.settings->>'prompt_revision' is distinct from 'ic_salon_recepcao_v19_alinhado'
    or v_previous.settings->>'ai_model' is distinct from 'gemini-3.5-flash-lite'
    or v_previous.settings ? 'ai_thinking_level'
    or v_previous.settings ? 'review_thinking_level'
    or v_previous.settings ? 'ic_salon_modelo_rollback' then
    raise exception 'IC_SALON_MODELO_PRECONDITION_FAILED';
  end if;

  update public.tenant_settings
  set settings = v_previous.settings || jsonb_build_object(
        'ai_model', 'gemini-3.6-flash',
        'ai_thinking_level', 'low',
        'review_thinking_level', 'medium',
        'ic_salon_modelo_rollback', jsonb_build_object('previous_ai_model', v_previous.settings->>'ai_model')
      ),
      updated_at = now()
  where tenant_id = v_id;
end
$migration$;

commit;
