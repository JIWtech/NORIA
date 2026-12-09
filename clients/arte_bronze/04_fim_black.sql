-- ARTE BRONZE: fim da promoção Black (rodar em 11/12/2026, depois do último dia da promoção, 10/12).
-- Volta os preços regulares do questionário (itens 11 e 41), tira do prompt as linhas
-- da Black (preços e horários) e desativa a manutenção da Máquina 360: os R$ 90,00 eram só da Black e o valor regular
-- ainda vai ser definido (card no Trello). Desativada, a IA diz que a equipe confirma o valor.
-- As exceções de horário (business_hours.date_hours) ficam: são datas passadas e não afetam mais nada.
-- Requer o v2.3 (07_prompt_revisado.sql) aplicado. As notas não trazem valor em reais: o auditor de preço só aceita o
-- preço cadastrado do serviço e reprova sinal em reais.
-- 06/12/2026 (plano de 06/12, tarefa A3): guarda o prompt anterior em arte_bronze_v3_rollback, troca a nota da
-- manutenção da 360 (o 09 a marcou como Black) e confere no fim que nada que a IA lê fala da Black.
-- Rodar em 11/12, entre 00h e 06h59, antes de o espaço abrir. Rollback: 04_fim_black_rollback.sql.
-- 07/12/2026: aceita também o v2.4 (arte_bronze_recepcao_v2_4_combo, aplicado em produção em 06/12, fora do repositório),
-- que tem as mesmas duas linhas da Black (conferido em produção, leitura, 07/12). A revisão anterior vai para o rollback.
-- 09/12/2026: Tabela de Dezembro (flyer tabela_precos) e horários extras. Aceita também o v2.5 (11), o v2.6 (12), o v2.7 (14) e o v2.8 (15).
--   Express R$ 65, 360 R$ 130, Combo Express R$ 100, Combo 360 R$ 160, Amigas Express R$ 55, Amigas Combo Express R$ 90,
--   manutenção da 360 ativa em R$ 90 e do Combo 360 em R$ 120 (supera o "a definir" de 06/12).
--   Horários extras 05:00, 06:00, 20:00, 21:00 e 22:00 todos os dias em business_hours.extra_hours, com a taxa em
--   surcharge_brl: o prompt não cita a taxa em reais porque o auditor de preço reprova valor que não é de serviço.
--   O business_hours anterior vai para arte_bronze_v3_rollback. Pendente com a Thaís: intensificação de máquina (R$ 20,00).

begin;

do $$
declare
  v_prompt text;
  v_old text;
  v_revision text;
  v_old_bh jsonb;
  v_lines text[] := array[
    E'\n- Black Thaís Arte Bronze: os preços do catálogo são da promoção Black, prorrogada até 10/12. Se perguntarem, diga que é a promoção Black e que vale até 10/12.',
    E'\n- Horários da semana da Black, no lugar do horário normal: sábado 05/12, 7h às 19h; domingo 06/12, 7h às 12h; segunda 07/12, 7h às 19h; terça 08/12, 7h às 13h; quarta 09/12, 7h às 14h; quinta 10/12, 7h às 20h.'
  ];
  v_old_hours text := 'Atendimento só com horário agendado: segunda a sábado, 7h às 20h; domingo, 7h às 12h.';
  v_new_hours text := 'Atendimento só com horário agendado: horário normal de segunda a sábado, 7h às 20h, e domingo, 7h às 12h. Horários extras disponíveis todos os dias às 05:00, 06:00, 20:00, 21:00 e 22:00, com taxa adicional informada na tabela e confirmada pela equipe.';
  i int;
begin
  select settings->>'system_prompt', settings->>'prompt_revision', business_hours into v_prompt, v_revision, v_old_bh
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
    and settings->>'prompt_revision' in ('arte_bronze_recepcao_v2_3_revisado', 'arte_bronze_recepcao_v2_4_combo',
      'arte_bronze_recepcao_v2_5_saudacao_sinal', 'arte_bronze_recepcao_v2_6_flyers',
      'arte_bronze_recepcao_v2_7_promocao_com_flyer', 'arte_bronze_recepcao_v2_8_video_combo')
    and not (settings ? 'arte_bronze_v3_rollback')
  for update;
  if v_prompt is null then
    raise exception 'ARTE_BRONZE_FIM_BLACK_PRECONDITION';
  end if;
  v_old := v_prompt;
  for i in 1 .. array_length(v_lines, 1) loop
    -- A v2.7 e a v2.8 não têm as linhas da Black: ela fica só nas notas do catálogo, trocadas abaixo.
    if (length(v_prompt) - length(replace(v_prompt, v_lines[i], ''))) / length(v_lines[i])
       <> (case when v_revision in ('arte_bronze_recepcao_v2_7_promocao_com_flyer', 'arte_bronze_recepcao_v2_8_video_combo')
           then 0 else 1 end) then
      raise exception 'ARTE_BRONZE_FIM_BLACK_DRIFT: %', left(v_lines[i], 60);
    end if;
    v_prompt := replace(v_prompt, v_lines[i], '');
  end loop;
  if (length(v_prompt) - length(replace(v_prompt, v_old_hours, ''))) / length(v_old_hours) <> 1 then
    raise exception 'ARTE_BRONZE_FIM_BLACK_HOURS_DRIFT';
  end if;
  v_prompt := replace(v_prompt, v_old_hours, v_new_hours);
  update public.tenant_settings
  set settings = settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v3_pos_black',
        'arte_bronze_v3_rollback', jsonb_build_object('system_prompt', v_old, 'prompt_revision', v_revision,
          'business_hours', v_old_bh)),
      business_hours = coalesce(v_old_bh, '{}'::jsonb) || jsonb_build_object('extra_hours', jsonb_build_object(
        'times', jsonb_build_array('05:00', '06:00', '20:00', '21:00', '22:00'), 'surcharge_brl', 10, 'valid_from', '2026-12-11')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog c
set price = v.price, notes = v.notes, active = true, updated_at = now()
from (values
  ('maquina_express', 65.00, 'Valor fixo. Exige sinal por vaga para reservar; a equipe informa o valor do sinal.'),
  ('maquina_360', 130.00, 'Valor fixo. Exige sinal para reservar; a equipe informa o valor do sinal.'),
  ('combo_chora_boy_express', 100.00, 'Valor fixo. Sinal de 30% do valor. Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 160.00, 'Valor fixo. Sinal de 30% do valor. Pode ser parcelado em até 2x.'),
  ('promocao_amigas_maquina_express', 55.00, 'Valor por pessoa.'),
  ('promocao_amigas_combo_chora_boy_express', 90.00, 'Valor por pessoa.'),
  ('manutencao_maquina_360', 90.00, 'Valor fixo de R$ 90,00 para retorno de 3 a 15 dias.'),
  ('manutencao_combo_chora_boy_360', 120.00, 'Valor fixo de R$ 120,00 para retorno de 3 a 15 dias.')
) as v(external_id, price, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

-- Conferência: nada que a IA lê fala da Black (prompt e notas do catálogo do tenant).
do $$
begin
  if exists (select 1 from public.tenant_settings where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
               and settings->>'system_prompt' ~ 'Black')
     or exists (select 1 from public.tenant_service_catalog where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
               and notes ~ '(Black|10/12)') then
    raise exception 'ARTE_BRONZE_FIM_BLACK_RESTOU_BLACK';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
