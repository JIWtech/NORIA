-- ARTE BRONZE: fim da promoção Black (rodar em 11/12/2026, depois do último dia da promoção, 10/12).
-- Volta os preços regulares do questionário (itens 11 e 41) e tira do prompt a linha da Black.
-- A manutenção da Máquina 360 (R$ 90,00) só aparece na arte da Black: confirme com a Thaís se continua.
-- Requer o v2 (03_ajustes_divulgacao.sql) aplicado.

begin;

do $$
declare
  v_prompt text;
  v_line text := E'\n- Black Thaís Arte Bronze: os preços do catálogo são da promoção Black, prorrogada até 10/12. Se perguntarem, diga que é a promoção Black e que vale até 10/12.';
begin
  select settings->>'system_prompt' into v_prompt from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
    and settings->>'prompt_revision' = 'arte_bronze_recepcao_v2_divulgacao'
  for update;
  if v_prompt is null or (length(v_prompt) - length(replace(v_prompt, v_line, ''))) / length(v_line) <> 1 then
    raise exception 'ARTE_BRONZE_FIM_BLACK_PRECONDITION';
  end if;
  update public.tenant_settings
  set settings = settings || jsonb_build_object(
        'system_prompt', replace(v_prompt, v_line, ''),
        'prompt_revision', 'arte_bronze_recepcao_v3_pos_black')
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog c
set price = v.price, notes = v.notes, updated_at = now()
from (values
  ('maquina_express', 70.00, 'Valor fixo de R$ 70,00. Sinal de R$ 20,00 por vaga para reservar.'),
  ('maquina_360', 130.00, 'Valor fixo de R$ 130,00. Sinal de R$ 50,00 para reservar.'),
  ('combo_chora_boy_express', 100.00, 'Valor fixo de R$ 100,00. Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 160.00, 'Valor fixo de R$ 160,00. Pode ser parcelado em até 2x.'),
  ('promocao_amigas_maquina_express', 60.00, 'R$ 60,00 por pessoa.'),
  ('promocao_amigas_combo_chora_boy_express', 90.00, 'R$ 90,00 por pessoa.')
) as v(external_id, price, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

notify pgrst, 'reload schema';

commit;
