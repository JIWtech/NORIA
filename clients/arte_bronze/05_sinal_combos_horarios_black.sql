-- ARTE BRONZE: v2 → v2.1 (respostas do Shtorache em 05/12/2026).
--   Sinal dos combos    30% do valor do combo (Combo Chora Boy Express R$ 27,00 e Combo Chora Boy 360 R$ 45,00 na Black).
--   Horários da Black   exceções por data em business_hours.date_hours (arte "Últimos dias da nossa Black"), lidas pelo
--                       motor (pedido fora do horário não é gravado) e pelo revisor; o prompt também lista os horários.
--                       05/12 07–19 · 06/12 07–12 · 07/12 07–19 · 08/12 07–13 · 09/12 07–14 · 10/12 07–20.
-- Requer o motor com suporte a date_hours (workflow s8PSiFqzw3mMfrjG republicado em 05/12/2026).
-- Rollback: 05_sinal_combos_horarios_black_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_prompt text;
  v_hours jsonb := $h${
    "2026-12-05": {"start": "07:00", "end": "19:00"},
    "2026-12-06": {"start": "07:00", "end": "12:00"},
    "2026-12-07": {"start": "07:00", "end": "19:00"},
    "2026-12-08": {"start": "07:00", "end": "13:00"},
    "2026-12-09": {"start": "07:00", "end": "14:00"},
    "2026-12-10": {"start": "07:00", "end": "20:00"}
  }$h$::jsonb;
  v_pairs text[][] := array[
    ['Para os combos, a Thaís confirma o valor do sinal.',
     'Para os combos, o sinal é de 30% do valor do combo (o valor está nas notas do catálogo).'],
    ['- Black Thaís Arte Bronze: os preços do catálogo são da promoção Black, prorrogada até 10/12. Se perguntarem, diga que é a promoção Black e que vale até 10/12.',
     '- Black Thaís Arte Bronze: os preços do catálogo são da promoção Black, prorrogada até 10/12. Se perguntarem, diga que é a promoção Black e que vale até 10/12.'
       || E'\n' || '- Horários da semana da Black, no lugar do horário normal: sábado 05/12, 7h às 19h; domingo 06/12, 7h às 12h; segunda 07/12, 7h às 19h; terça 08/12, 7h às 13h; quarta 09/12, 7h às 14h; quinta 10/12, 7h às 20h.']
  ];
  i int;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings is null or v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v2_divulgacao'
     or v_settings ? 'arte_bronze_v21_rollback' then
    raise exception 'ARTE_BRONZE_V21_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_prompt := v_settings->>'system_prompt';
  for i in 1 .. array_length(v_pairs, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_pairs[i][1], ''))) / length(v_pairs[i][1]) <> 1 then
      raise exception 'ARTE_BRONZE_V2_DRIFT: %', left(v_pairs[i][1], 60);
    end if;
    v_prompt := replace(v_prompt, v_pairs[i][1], v_pairs[i][2]);
  end loop;

  update public.tenant_settings
  set business_hours = coalesce(business_hours, '{}'::jsonb) || jsonb_build_object('date_hours', v_hours),
      settings = settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v2_1_black',
        'arte_bronze_v21_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'payment', v_settings->'payment'),
        'business_hours', coalesce(settings->'business_hours', '{}'::jsonb) || jsonb_build_object('date_hours', v_hours),
        'payment', (settings->'payment') || jsonb_build_object(
          'deposit_rule', 'Sinal para reservar: Máquina Express R$ 20,00 por vaga; Máquina 360 R$ 50,00; Combos Chora Boy 30% do valor do combo. Cancelamento ou remarcação com 24 horas de antecedência; o sinal não é devolvido nem transferido para outra pessoa; falta perde o sinal; não há reembolso.'))
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog c
set notes = v.notes, updated_at = now()
from (values
  ('combo_chora_boy_express', 'Promoção Black até 10/12: R$ 90,00 (valor regular R$ 100,00). Sinal de 30%: R$ 27,00. Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 'Promoção Black até 10/12: R$ 150,00 (valor regular R$ 160,00). Sinal de 30%: R$ 45,00. Pode ser parcelado em até 2x.')
) as v(external_id, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

notify pgrst, 'reload schema';

commit;
