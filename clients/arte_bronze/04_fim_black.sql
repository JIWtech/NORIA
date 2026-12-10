-- APLICADA em 10/12/2026 (11:13 UTC). ARTE BRONZE: fim da promoção Black e entrada da Tabela de Dezembro (v2.8 -> v3).
-- Pedido da Thaís (áudios e tabela de 09 e 10/12/2026): quem marca para depois de 10/12 já recebe os valores de dezembro.
-- Ordem: 1) publicar o motor com o aviso de horário extra no recibo; 2) enviar a imagem nova para
--   product-catalog/arte_bronze/flyers/tabela_dezembro_v2.jpg (sem ela este arquivo recusa rodar); 3) este arquivo.
-- A virada vale na hora em que roda, em qualquer horário.
--
-- O que muda:
--   Preços: Express R$ 65, 360 R$ 130, Combo Express R$ 100, Combo 360 R$ 160, Amigas Express R$ 55, Amigas Combo Express
--     R$ 90, manutenção da 360 R$ 90 e do Combo 360 R$ 120. Os demais já estavam iguais à tabela.
--   Horários extras: 05:00, 06:00, 20:30, 21:00 e 22:00 todos os dias em business_hours.extra_hours. A tabela anterior dizia
--     20:00; a de 10/12 diz 20:30.
--   Acréscimo de R$ 10: o recibo do pedido leva notice_template com surcharge_brl (texto literal, fora da trava de preço) e o
--     catálogo ganha o item, para a IA responder o valor quando perguntarem. Os dois valores precisam ser iguais.
--   Flyers: a tabela nova entra na hora e sai em 31/12 ("vai durar o mês de dezembro todo"); o flyer da Black sai.
--   Intensificação de máquina (R$ 20) entra no catálogo: sem o item, a IA respondia os R$ 30 da Intensificação (Gemini real
--     10/12). Falta a Thaís explicar a diferença entre as duas. Para gestante, a IA segue a regra atual: só a Intensificação.
-- Rollback: 04_fim_black_rollback.sql (prompt, flyers e horário vêm de settings.arte_bronze_v3_rollback).

begin;

do $$
declare
  v_settings jsonb;
  v_bh jsonb;
  v_prompt text;
  v_flyers jsonb;
  v_image text := 'arte_bronze/flyers/tabela_dezembro_v2.jpg';
  -- Com dia ou hora já ditos, a tabela saía e a legenda dela perguntava máquina, dia e horário de novo (Gemini real 10/12).
  v_old_hint text := 'ou pedir a tabela. Orientação:';
  v_new_hint text := 'ou pedir a tabela, mas não se ela já deu dia ou hora para marcar (aí só o preço no texto, e siga o pedido). Orientação:';
  v_old_hours text :='Atendimento só com horário agendado: segunda a sábado, 7h às 20h; domingo, 7h às 12h.';
  v_new_hours text := 'Atendimento só com horário agendado: segunda a sábado, 7h às 20h; domingo, 7h às 12h. Horários extras todos os dias: 05:00, 06:00, 20:30, 21:00 e 22:00, com acréscimo: avise se ela pedir um deles; o valor, só se perguntar, sem somar ao preço.';
begin
  select settings, business_hours into v_settings, v_bh
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;
  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v2_8_video_combo'
     or v_settings ? 'arte_bronze_v3_rollback' then
    raise exception 'ARTE_BRONZE_FIM_BLACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'product-catalog' and name = v_image) then
    raise exception 'ARTE_BRONZE_FIM_BLACK_IMAGEM_AUSENTE: %', v_image;
  end if;

  v_prompt := v_settings->>'system_prompt';
  if (length(v_prompt) - length(replace(v_prompt, v_old_hours, ''))) / length(v_old_hours) <> 1 then
    raise exception 'ARTE_BRONZE_FIM_BLACK_HOURS_DRIFT';
  end if;
  v_prompt := replace(v_prompt, v_old_hours, v_new_hours);

  if (select count(*) from jsonb_array_elements(v_settings->'flyers') as item(flyer)
      where flyer->>'id' = 'promocao_black'
         or (flyer->>'id' = 'tabela_precos' and position(v_old_hint in flyer->>'trigger_hint') > 0)) <> 2 then
    raise exception 'ARTE_BRONZE_FIM_BLACK_FLYERS_PRECONDITION';
  end if;
  select jsonb_agg(case when flyer->>'id' = 'tabela_precos'
      then (flyer - 'valid_from') || jsonb_build_object('storage_path', v_image, 'valid_until', '2026-12-31T23:59:59-03:00',
        'trigger_hint', replace(flyer->>'trigger_hint', v_old_hint, v_new_hint))
      else flyer end order by ordem)
  into v_flyers
  from jsonb_array_elements(v_settings->'flyers') with ordinality as item(flyer, ordem)
  where flyer->>'id' <> 'promocao_black';

  update public.tenant_settings
  set settings = v_settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v3_pos_black',
        'flyers', v_flyers,
        'arte_bronze_v3_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision',
          'flyers', v_settings->'flyers',
          'business_hours', v_bh)),
      business_hours = coalesce(v_bh, '{}'::jsonb) || jsonb_build_object('extra_hours', jsonb_build_object(
        'times', jsonb_build_array('05:00', '06:00', '20:30', '21:00', '22:00'),
        'surcharge_brl', 10,
        'notice_template', 'Só lembrando: esse é um horário extra, com acréscimo de {taxa} no valor do serviço.')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog c
set price = v.price, notes = v.notes, active = true, updated_at = now()
from (values
  ('maquina_express', 65.00, 'Valor fixo. Exige sinal por vaga para reservar; a equipe informa o valor do sinal.'),
  ('maquina_360', 130.00, 'Valor fixo. Exige sinal para reservar; a equipe informa o valor do sinal.'),
  ('combo_chora_boy_express', 100.00, 'Valor fixo, que pode ser parcelado em até 2x. Sinal de 30% do valor.'),
  ('combo_chora_boy_360', 160.00, 'Valor fixo, que pode ser parcelado em até 2x. Sinal de 30% do valor.'),
  ('promocao_amigas_maquina_express', 55.00, 'Valor por pessoa.'),
  ('promocao_amigas_combo_chora_boy_express', 90.00, 'Valor por pessoa.'),
  ('manutencao_maquina_360', 90.00, 'Valor fixo de R$ 90,00 para retorno de 3 a 15 dias.'),
  ('manutencao_combo_chora_boy_360', 120.00, 'Valor fixo de R$ 120,00 para retorno de 3 a 15 dias.')
) as v(external_id, price, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

insert into public.tenant_service_catalog (
  tenant_id, external_source, external_id, category, name, description, billing_unit, price, notes, metadata, active, updated_at)
values
  ('a2defb01-44f8-4eb4-ac28-2b420c995a4c', 'arte_bronze', 'acrescimo_horario_extra', 'Horários extras', 'Acréscimo de horário extra',
   'Somado ao valor do serviço nos horários extras. Não é um serviço e não se agenda sozinho.', 'servico', 10.00, 'Valor fixo.',
   jsonb_build_object('evaluation', 'none', 'price_type', 'fixed'), true, now()),
  ('a2defb01-44f8-4eb4-ac28-2b420c995a4c', 'arte_bronze', 'intensificacao_maquina', 'Complementos', 'Intensificação de máquina',
   'Serviço diferente da Intensificação. O que ela é e a diferença entre as duas, a equipe explica.', 'servico', 20.00,
   'Valor fixo. Para gestante, a equipe confirma.',
   jsonb_build_object('evaluation', 'none', 'price_type', 'fixed', 'booking_mode', 'ai_prebook_team_confirms',
     'professionals', jsonb_build_array('Thaís')), true, now());

-- Conferência: nada que a IA lê fala da Black (prompt, flyers e notas do catálogo do tenant).
do $$
begin
  if exists (select 1 from public.tenant_settings where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
               and (settings->>'system_prompt' ~ 'Black' or settings->>'flyers' ~ '(Black|promocao_black)'))
     or exists (select 1 from public.tenant_service_catalog where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
               and notes ~ '(Black|10/12)') then
    raise exception 'ARTE_BRONZE_FIM_BLACK_RESTOU_BLACK';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
