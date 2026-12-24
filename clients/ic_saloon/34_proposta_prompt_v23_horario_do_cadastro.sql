-- Proposta do I&C Salon: prompt v23, horário só no cadastro (24/12/2026).
-- PROPOSTA, NÃO APLICADA. Aplicar só com autorização explícita e DEPOIS de publicar o motor do salão que envia ao redator o
-- horário de funcionamento, os feriados e as datas especiais do cadastro: antes disso a IA ficaria sem o horário.
-- Dias, horas, feriados e a exceção de fim de ano saem do prompt: já estão em business_hours (schedule, holidays, date_hours).
-- A condução (dia fechado, fora do expediente) continua no prompt.
-- Só age sobre o prompt conferido em 24/12/2026 (revisão e MD5) e só neste tenant. Reaplicar não muda nada.
-- Rollback: 34_proposta_prompt_v23_horario_do_cadastro_rollback.sql.
begin;

do $migration$
declare
  v_id constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_revision constant text := 'ic_salon_recepcao_v23_horario_do_cadastro';
  v_old constant text := 'Terça a sábado, 9h–18h. Fechado segunda, domingo e feriados, salvo exceção do sistema. Exceção de fim de ano: 25/12/2026 e 01/01/2027 abrem normalmente, 9h–18h. Dia fechado:';
  v_new constant text := 'Dias, horários e feriados são os que o sistema informa; uma data com horário próprio prevalece. Dia fechado:';
  v_row public.tenant_settings%rowtype;
  v_prompt text;
begin
  select s.* into v_row
  from public.tenant_settings s
  where s.tenant_id = v_id
  for update of s;

  if not found then
    raise exception 'IC_SALON_V23_TENANT_NOT_FOUND';
  end if;
  if v_row.settings->>'prompt_revision' = v_revision then
    return;
  end if;
  v_prompt := v_row.settings->>'system_prompt';
  -- O horário precisa estar no cadastro antes de sair do prompt.
  if v_row.settings->>'prompt_revision' is distinct from 'ic_salon_recepcao_v22_o_que_esta_incluido'
    or md5(v_prompt) is distinct from '648135f4c39c06bcea3411de93a57551'
    or md5(v_row.business_hours::text) is distinct from '88bdf805322621953ed35eca5be4ee54'
    or length(v_prompt) - length(replace(v_prompt, v_old, '')) <> length(v_old) then
    raise exception 'IC_SALON_V23_PRECONDITION_FAILED';
  end if;
  v_prompt := replace(v_prompt, v_old, v_new);

  update public.tenant_settings
  set settings = v_row.settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', v_revision,
        'salon_v23_rollback', jsonb_build_object(
          'system_prompt', v_row.settings->>'system_prompt',
          'prompt_revision', v_row.settings->>'prompt_revision',
          'applied_prompt_md5', md5(v_prompt)
        )
      ),
      updated_at = now()
  where tenant_id = v_id;
end
$migration$;

commit;
