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

begin;

do $$
declare
  v_prompt text;
  v_old text;
  v_revision text;
  v_lines text[] := array[
    E'\n- Black Thaís Arte Bronze: os preços do catálogo são da promoção Black, prorrogada até 10/12. Se perguntarem, diga que é a promoção Black e que vale até 10/12.',
    E'\n- Horários da semana da Black, no lugar do horário normal: sábado 05/12, 7h às 19h; domingo 06/12, 7h às 12h; segunda 07/12, 7h às 19h; terça 08/12, 7h às 13h; quarta 09/12, 7h às 14h; quinta 10/12, 7h às 20h.'
  ];
  i int;
begin
  select settings->>'system_prompt', settings->>'prompt_revision' into v_prompt, v_revision from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
    and settings->>'prompt_revision' in ('arte_bronze_recepcao_v2_3_revisado', 'arte_bronze_recepcao_v2_4_combo')
    and not (settings ? 'arte_bronze_v3_rollback')
  for update;
  if v_prompt is null then
    raise exception 'ARTE_BRONZE_FIM_BLACK_PRECONDITION';
  end if;
  v_old := v_prompt;
  for i in 1 .. array_length(v_lines, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_lines[i], ''))) / length(v_lines[i]) <> 1 then
      raise exception 'ARTE_BRONZE_FIM_BLACK_DRIFT: %', left(v_lines[i], 60);
    end if;
    v_prompt := replace(v_prompt, v_lines[i], '');
  end loop;
  update public.tenant_settings
  set settings = settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v3_pos_black',
        'arte_bronze_v3_rollback', jsonb_build_object('system_prompt', v_old, 'prompt_revision', v_revision))
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog c
set price = v.price, notes = v.notes, updated_at = now()
from (values
  ('maquina_express', 70.00, 'Valor fixo. Exige sinal por vaga para reservar; a equipe informa o valor do sinal.'),
  ('maquina_360', 130.00, 'Valor fixo. Exige sinal para reservar; a equipe informa o valor do sinal.'),
  ('combo_chora_boy_express', 100.00, 'Valor fixo. Sinal de 30% do valor. Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 160.00, 'Valor fixo. Sinal de 30% do valor. Pode ser parcelado em até 2x.'),
  ('promocao_amigas_maquina_express', 60.00, 'Valor por pessoa.'),
  ('promocao_amigas_combo_chora_boy_express', 90.00, 'Valor por pessoa.')
) as v(external_id, price, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

update public.tenant_service_catalog
set active = false, notes = 'Valor de manutenção a definir.', updated_at = now()
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and external_id = 'manutencao_maquina_360';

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
