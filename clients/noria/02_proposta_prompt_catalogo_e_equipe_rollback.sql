-- PROPOSTA, NÃO APLICADA. Desfaz 02_proposta_prompt_catalogo_e_equipe.sql. Aborta se o prompt tiver sido editado depois.
begin;

do $$
declare
  previous text;
  affected integer;
begin
  select replace(replace(replace(replace(s.settings->>'system_prompt',
      'Fale apenas do que está descrito aqui ou no catálogo de serviços.', 'Fale apenas do que está descrito aqui.'),
      'funcionalidades que não estejam descritos aqui nem no catálogo.', 'funcionalidades que não estejam descritos aqui.'),
      '- a pessoa pedir para falar com alguém. Diga que a equipe entrará em contato o mais breve possível, sem prometer horário nem prazo;', '- a pessoa pedir para falar com alguém;'),
      E'\n\nVocê atende a qualquer hora.',
      E'\n\nQuando a pessoa pedir para falar com um atendente ou com uma pessoa da equipe, diga com naturalidade que a equipe entrará em contato o mais breve possível. Não prometa horário nem prazo. Fora disso, você atende normalmente, a qualquer hora.')
  into previous from public.tenant_settings s
  where s.tenant_id = '5c81ca42-5d21-4852-be35-d72bd5131b69' for update;
  if previous is null or md5(previous) <> '721d2e43598c2a1ee3c52b423a81c0a2' then
    raise exception 'NORIA_PROMPT_DIFERENTE_DO_ESPERADO';
  end if;
  update public.tenant_settings set settings = jsonb_set(settings, '{system_prompt}', to_jsonb(previous)), updated_at = now()
  where tenant_id = '5c81ca42-5d21-4852-be35-d72bd5131b69' and settings->>'system_prompt' <> previous;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'NORIA_PROMPT_DIFERENTE_DO_ESPERADO'; end if;
end $$;

commit;
