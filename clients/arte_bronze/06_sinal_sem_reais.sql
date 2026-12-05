-- ARTE BRONZE: v2.1 → v2.2 (05/12/2026). Corrige a resposta de preço que caía no texto padrão.
-- Conversa de teste (05/12, 03:23): "360" + "quanto é". O rascunho trazia o preço certo (R$ 110,00, Black) e também
-- "o valor regular é R$ 130,00", tirado das notas do catálogo. O auditor de preço do motor só autoriza o valor cadastrado
-- e reprova sinal em reais (regra compartilhada em clients/ic_saloon/price_guard.cjs); a reescrita não coube no prazo e
-- saiu o price_rejection_template ("A Thaís confirma o valor certinho...").
-- Correção: nada que a IA lê traz valor regular nem sinal em reais. Combos: sinal de 30% (porcentagem é aceita).
-- Máquinas: a IA diz que há sinal e que a Thaís envia o valor junto com o Pix.
-- Rollback: 06_sinal_sem_reais_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_prompt text;
  v_pairs text[][] := array[
    ['Nunca dê estimativa, faixa ou preço de outro serviço.',
     'Nunca dê estimativa, faixa, preço de outro serviço nem valor regular ou de antes da promoção.'],
    ['- Para reservar o horário é preciso pagar um sinal: Máquina Express R$ 20,00 por vaga; Máquina 360 R$ 50,00. Para os combos, o sinal é de 30% do valor do combo (o valor está nas notas do catálogo). Informe o sinal ao registrar o pedido, sem passar chave Pix: a equipe envia os dados por aqui.',
     '- Para reservar o horário é preciso pagar um sinal. Nos Combos Chora Boy, o sinal é de 30% do valor. Nas máquinas, a Thaís informa o valor do sinal junto com os dados do Pix. Nunca escreva valor de sinal em reais: ao registrar o pedido, diga que há sinal (nos combos, de 30%) e que a equipe envia o valor e os dados do Pix por aqui.']
  ];
  i int;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings is null or v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v2_1_black'
     or v_settings ? 'arte_bronze_v22_rollback' then
    raise exception 'ARTE_BRONZE_V22_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_prompt := v_settings->>'system_prompt';
  for i in 1 .. array_length(v_pairs, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_pairs[i][1], ''))) / length(v_pairs[i][1]) <> 1 then
      raise exception 'ARTE_BRONZE_V21_DRIFT: %', left(v_pairs[i][1], 60);
    end if;
    v_prompt := replace(v_prompt, v_pairs[i][1], v_pairs[i][2]);
  end loop;

  update public.tenant_settings
  set settings = settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v2_2_sinal',
        'arte_bronze_v22_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'payment', v_settings->'payment'),
        'payment', (settings->'payment') || jsonb_build_object(
          'deposit_rule', 'Sinal para reservar: nas máquinas, valor por vaga informado pela Thaís junto com os dados do Pix; nos Combos Chora Boy, 30% do valor do combo. Cancelamento ou remarcação com 24 horas de antecedência; o sinal não é devolvido nem transferido para outra pessoa; falta perde o sinal; não há reembolso.'))
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog c
set notes = v.notes, updated_at = now()
from (values
  ('maquina_express', 'Valor da promoção Black, válido até 10/12. Exige sinal por vaga para reservar; a Thaís informa o valor do sinal.'),
  ('maquina_360', 'Valor da promoção Black, válido até 10/12. Exige sinal para reservar; a Thaís informa o valor do sinal.'),
  ('combo_chora_boy_express', 'Valor da promoção Black, válido até 10/12. Sinal de 30% do valor. Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 'Valor da promoção Black, válido até 10/12. Sinal de 30% do valor. Pode ser parcelado em até 2x.'),
  ('promocao_amigas_maquina_express', 'Valor por pessoa da promoção Black, válido até 10/12.'),
  ('promocao_amigas_combo_chora_boy_express', 'Valor por pessoa da promoção Black, válido até 10/12.')
) as v(external_id, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

-- Conferência: nenhuma nota nem descrição com "regular" ou com sinal em reais
do $$
begin
  if exists (select 1 from public.tenant_service_catalog
             where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
               and (coalesce(notes, '') || ' ' || coalesce(description, '')) ~* '(regular|sinal de R\$|sinal: R\$|Sinal de 30%: R\$)') then
    raise exception 'ARTE_BRONZE_V22_CATALOG_STILL_HAS_AMOUNTS';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
