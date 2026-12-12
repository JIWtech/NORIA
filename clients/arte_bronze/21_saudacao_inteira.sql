-- ARTE BRONZE: v3.4 -> v3.5 (12/12/2026). Saudação de primeira vez inteira.
-- Gemini real com a produção logo depois da 20: para “Oi, boa tarde”, o redator (flash-lite) respondeu só “Oi, amiga, boa
-- tarde!” (3 de 3), copiando o exemplo que a 20 pôs na regra (“Oi, amiga, boa tarde!”). O revisor aprovou. A regra fica sem
-- exemplo e pede a saudação inteira, só com o cumprimento da hora junto do “Oi, amiga” do começo.
-- Com isso, 3 de 4 rodadas mandaram a saudação inteira; na outra, o redator copiou o exemplo da regra de cliente já conhecida
-- (“Oi, amiga! Tudo bem? Me fala, como posso te ajudar?”, frase de SAC). Esse exemplo também sai; a regra continua.
-- Só essas duas linhas do prompt mudam. Só roda sobre a v3.4 em produção (md5 conferido).
-- Rollback: 21_saudacao_inteira_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_base_md5 constant text := 'be3d474a3d7a9ec613e7787596d5181f';
  v_prompt text;
  v_old_regra constant text := 'mande a SAUDACAO DE PRIMEIRA VEZ como está, só com o cumprimento da hora junto do “Oi, amiga” (“Oi, amiga, boa tarde!”).';
  v_new_regra constant text := 'mande a SAUDACAO DE PRIMEIRA VEZ inteira, como está, só juntando o cumprimento da hora ao “Oi, amiga” do começo.';
  v_old_exemplo constant text := ' Exemplo: “Oi, amiga! Tudo bem? Me fala, como posso te ajudar?”';
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v3_4_sem_dois_pontos'
     or v_settings ? 'arte_bronze_v35_rollback' then
    raise exception 'ARTE_BRONZE_V35_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_prompt := coalesce(v_settings->>'system_prompt', '');
  if md5(v_prompt) <> v_base_md5
     or (length(v_prompt) - length(replace(v_prompt, v_old_regra, ''))) / length(v_old_regra) <> 1
     or (length(v_prompt) - length(replace(v_prompt, v_old_exemplo, ''))) / length(v_old_exemplo) <> 1 then
    raise exception 'ARTE_BRONZE_V35_PROMPT_DRIFT: %', md5(v_prompt);
  end if;

  update public.tenant_settings
  set settings = v_settings || jsonb_build_object(
        'system_prompt', replace(replace(v_prompt, v_old_regra, v_new_regra), v_old_exemplo, ''),
        'prompt_revision', 'arte_bronze_recepcao_v3_5_saudacao_inteira',
        'arte_bronze_v35_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
