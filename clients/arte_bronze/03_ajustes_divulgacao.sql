-- ARTE BRONZE: ajustes do prompt v1 → v2 com as artes de divulgação da Thaís (enviadas em 04/12/2026) e as respostas
-- do Shtorache às pendências do onboarding.
--   Preços       os da arte "Black Thaís Arte Bronze" (promoção prorrogada até 10/12/2026). Depois de 10/12, rodar
--                04_fim_black.sql, que volta aos preços regulares do questionário.
--   Manutenção   por máquina: Máquina Express R$ 50,00 e Máquina 360 R$ 90,00 (nova); as dos combos continuam.
--   Pix          chave = WhatsApp da arte (21 99544-3348), titular Thaís Souza (responsável do questionário, item 54).
--                A IA continua sem informar a chave: a equipe envia os dados; a chave serve ao painel (mensagem de falta).
--   Duração      Clareamento dos pelos e Intensificação: 15 minutos.
--   Idade        a partir de 14 anos.
--   Feriados     nenhum dia fechado (já estava assim no v1).
--   Item 52      a IA diz que alguém da equipe vai continuar o atendimento e passa a conversa.
--   Endereço     Lote 26 (arte) em vez de Lote 27 (questionário); linhas de ônibus 12, 12C, 17B e 492 (Santa Luzia).
--   Máquinas     diferenciais da arte: 360 (importada, 20 a 40 min de máquina, música) e Express (nacional, frente e costas).
-- Cada trecho trocado no prompt precisa existir exatamente uma vez; senão, nada é aplicado.
-- Rollback: 03_ajustes_divulgacao_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_prompt text;
  v_pairs text[][] := array[
    ['Rua Rubis, Lote 27, Quadra 145',
     'Rua Rubis, Lote 26, Quadra 145'],
    ['perto da linha do ônibus 12 (Santa Luzia).',
     'perto das linhas de ônibus 12, 12C, 17B e 492 (Santa Luzia).'],
    ['Idade: atendemos acima de 14 anos.',
     'Idade: atendemos a partir de 14 anos.'],
    ['- A Máquina 360 🏆 é o destaque do espaço: atendimento individual e mais rápido. Se a cliente estiver em dúvida entre as opções, apresente a Máquina 360 primeiro, sem desmerecer a Express.',
     '- A Máquina 360 🏆 é o destaque do espaço: atendimento individual e mais rápido. Se a cliente estiver em dúvida entre as opções, apresente a Máquina 360 primeiro, sem desmerecer a Express.'
       || E'\n' || '- Máquina 360 🏆, experiência premium: tecnologia importada, apenas 20 a 40 minutos de máquina e dá para curtir a música favorita. Máquina Express: tecnologia nacional, bronzeia frente e costas ao mesmo tempo, com 1h30 de máquina. As durações do catálogo incluem a montagem do biquíni e o preparo.'],
    ['- Manutenção: retorno de 3 a 15 dias depois da sessão, com o valor de manutenção do catálogo.',
     '- Manutenção: retorno de 3 a 15 dias depois da sessão, com o valor de manutenção do catálogo para a máquina ou o combo feito.'
       || E'\n' || '- Black Thaís Arte Bronze: os preços do catálogo são da promoção Black, prorrogada até 10/12. Se perguntarem, diga que é a promoção Black e que vale até 10/12.'],
    ['- Promoção das amigas: Máquina Express por R$ 60,00 cada e Combo Chora Boy Express por R$ 90,00 cada, para amigas que vêm juntas.',
     '- Promoção das amigas: Máquina Express e Combo Chora Boy Express com o valor por pessoa do catálogo, para amigas que vêm juntas.'],
    ['- perguntarem sobre quem o espaço atende além do público feminino, como atendimento masculino: não responda sobre o assunto e passe para a Thaís;',
     '- perguntarem sobre quem o espaço atende além do público feminino, como atendimento masculino: não responda sobre o assunto, diga com gentileza que alguém da equipe vai continuar o atendimento por aqui e passe;']
  ];
  i int;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings is null or v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v1'
     or v_settings ? 'arte_bronze_v2_rollback' then
    raise exception 'ARTE_BRONZE_V2_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_prompt := v_settings->>'system_prompt';
  for i in 1 .. array_length(v_pairs, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_pairs[i][1], ''))) / length(v_pairs[i][1]) <> 1 then
      raise exception 'ARTE_BRONZE_V1_DRIFT: %', left(v_pairs[i][1], 60);
    end if;
    v_prompt := replace(v_prompt, v_pairs[i][1], v_pairs[i][2]);
  end loop;

  update public.tenant_settings
  set settings = settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v2_divulgacao',
        'arte_bronze_v2_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'business_facts', v_settings->'business_facts',
          'payment', v_settings->'payment'),
        'business_facts', (settings->'business_facts') || jsonb_build_object(
          'address', 'Rua Rubis, Lote 26, Quadra 145, Jardim Catarina Novo, São Gonçalo',
          'reference', 'Entre a Rua Cristiano Figueiras e a Rua Marcos da Costa; linhas de ônibus 12, 12C, 17B e 492 (Santa Luzia)',
          'minimum_age', 'A partir de 14 anos'),
        'payment', (settings->'payment') || jsonb_build_object(
          'pix_key', '21995443348',
          'pix_holder', 'Thaís Souza'))
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

-- Catálogo: preços da Black, manutenção por máquina e durações de 15 minutos
update public.tenant_service_catalog c
set price = v.price, name = v.name, description = v.description, estimated_hours = v.estimated_hours, notes = v.notes,
    updated_at = now()
from (values
  ('maquina_express', 'Máquina Express', 60.00, 2.5,
   'Duração: 2h30 (1h30 de máquina). Tecnologia nacional: bronzeia frente e costas ao mesmo tempo. Inclui montagem do biquíni e produto ativador no corpo todo.',
   'Promoção Black até 10/12: R$ 60,00 (valor regular R$ 70,00). Sinal de R$ 20,00 por vaga para reservar.'),
  ('maquina_360', 'Máquina 360', 110.00, 1.5,
   'Duração: 1h30 (20 a 40 minutos de máquina). Experiência premium 🏆: tecnologia importada, atendimento individual e música favorita durante o bronze. Inclui montagem do biquíni e produto ativador no corpo todo.',
   'Promoção Black até 10/12: R$ 110,00 (valor regular R$ 130,00). Sinal de R$ 50,00 para reservar.'),
  ('combo_chora_boy_express', 'Combo Chora Boy Express', 90.00, 3.5,
   'Duração: 3h30. Combo Chora Boy na máquina Express.',
   'Promoção Black até 10/12: R$ 90,00 (valor regular R$ 100,00). Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 'Combo Chora Boy 360', 150.00, 2.5,
   'Duração: 2h30. Combo Chora Boy na máquina 360 🏆.',
   'Promoção Black até 10/12: R$ 150,00 (valor regular R$ 160,00). Pode ser parcelado em até 2x.'),
  ('promocao_amigas_maquina_express', 'Promoção das amigas: Máquina Express', 50.00, 2.5,
   'Máquina Express para amigas que vêm juntas. Valor por pessoa.',
   'Promoção Black até 10/12: R$ 50,00 por pessoa (valor regular R$ 60,00).'),
  ('promocao_amigas_combo_chora_boy_express', 'Promoção das amigas: Combo Chora Boy Express', 80.00, 3.5,
   'Combo Chora Boy Express para amigas que vêm juntas. Valor por pessoa.',
   'Promoção Black até 10/12: R$ 80,00 por pessoa (valor regular R$ 90,00).'),
  ('manutencao', 'Manutenção Máquina Express', 50.00, null,
   'Retorno na Máquina Express de 3 a 15 dias depois da sessão.',
   'Valor fixo de R$ 50,00 para retorno de 3 a 15 dias.'),
  ('clareamento_pelos', 'Clareamento dos pelos', 25.00, 0.25,
   'Duração: 15 minutos. Clareamento dos pelos do corpo.',
   'Valor fixo de R$ 25,00.'),
  ('intensificacao', 'Intensificação', 30.00, 0.25,
   'Duração: 15 minutos. Intensificação do bronze. É a única opção para gestantes.',
   'Valor fixo de R$ 30,00.')
) as v(external_id, name, price, estimated_hours, description, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

insert into public.tenant_service_catalog (
  tenant_id, external_source, external_id, category, name, description, billing_unit,
  price, estimated_hours, notes, metadata, active)
values ('a2defb01-44f8-4eb4-ac28-2b420c995a4c', 'arte_bronze', 'manutencao_maquina_360', 'Manutenção', 'Manutenção Máquina 360',
        'Retorno na Máquina 360 🏆 de 3 a 15 dias depois da sessão.', 'servico', 90.00, null,
        'Valor fixo de R$ 90,00 para retorno de 3 a 15 dias.',
        jsonb_build_object('evaluation', 'none', 'price_type', 'fixed', 'booking_mode', 'ai_prebook_team_confirms',
                           'professionals', jsonb_build_array('Thaís')),
        true);

-- Conferência
do $$
begin
  if (select count(*) from public.tenant_service_catalog where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c') <> 12
     or (select count(*) from public.tenant_service_catalog
         where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and updated_at > now() - interval '1 minute') < 9 then
    raise exception 'ARTE_BRONZE_V2_CATALOG_INCOMPLETE';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
