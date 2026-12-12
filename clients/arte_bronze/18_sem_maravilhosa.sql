-- ARTE BRONZE: v3.1 -> v3.2 (pedido do João, 12/12/2026): “maravilhosa” sai de tudo que a IA fala e a cliente recebe.
-- A 16 ainda deixava “maravilhosa” no prompt (“de vez em quando”), na saudação de primeira vez (“Olá, minha maravilhosa!”)
-- e no campo tone. Agora:
--   - prompt: “Nunca use “maravilhosa”; “linda”, só de vez em quando.” A palavra só fica em proibição;
--   - saudação de primeira vez: começa com “Oi, amiga!”; o resto do texto da Thaís fica igual;
--   - tone (o motor de salão não lê; fica coerente para quem consulta): chama de “amiga”.
-- Só roda sobre a v3.1 em produção (md5 conferido). Rollback: 18_sem_maravilhosa_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_base_md5 constant text := '37ec72bdf83196093b08b2692a90e592';
  v_prompt text;
  v_old_prompt constant text := '“Linda” e “maravilhosa”, só de vez em quando.';
  v_new_prompt constant text := 'Nunca use “maravilhosa”; “linda”, só de vez em quando.';
  v_old_saudacao constant text := 'Olá, minha maravilhosa!';
  v_new_saudacao constant text := 'Oi, amiga!';
  v_old_tom constant text := 'chama de “minha maravilhosa”';
  v_new_tom constant text := 'chama de “amiga”';
  v_saudacao text;
  v_tom text;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  v_saudacao := coalesce(v_settings->>'first_contact_greeting', '');
  v_tom := coalesce(v_settings->>'tone', '');
  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v3_1_tom_thais'
     or v_settings ? 'arte_bronze_v321_rollback'
     or left(v_saudacao, length(v_old_saudacao)) <> v_old_saudacao
     or (length(v_tom) - length(replace(v_tom, v_old_tom, ''))) / length(v_old_tom) <> 1 then
    raise exception 'ARTE_BRONZE_V321_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_prompt := coalesce(v_settings->>'system_prompt', '');
  if md5(v_prompt) <> v_base_md5
     or (length(v_prompt) - length(replace(v_prompt, v_old_prompt, ''))) / length(v_old_prompt) <> 1 then
    raise exception 'ARTE_BRONZE_V321_PROMPT_DRIFT: %', md5(v_prompt);
  end if;

  update public.tenant_settings
  set settings = v_settings || jsonb_build_object(
        'system_prompt', replace(v_prompt, v_old_prompt, v_new_prompt),
        'prompt_revision', 'arte_bronze_recepcao_v3_2_sem_maravilhosa',
        'first_contact_greeting', v_new_saudacao || substr(v_saudacao, length(v_old_saudacao) + 1),
        'tone', replace(v_tom, v_old_tom, v_new_tom),
        'arte_bronze_v321_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision',
          'first_contact_greeting', v_settings->'first_contact_greeting',
          'tone', v_settings->'tone')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
