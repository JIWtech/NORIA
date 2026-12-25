-- PROPOSTA, NÃO APLICADA. NORIA: o prompt passa a aceitar o catálogo e diz em um lugar só o que fazer no pedido de atendente.
-- Rollback: 02_proposta_prompt_catalogo_e_equipe_rollback.sql.
--
-- 1. "Fale apenas do que está descrito aqui" contrariava o motor, que manda responder com os serviços do catálogo.
-- 2. O pedido de atendente aparecia na lista de transferência e de novo no último parágrafo. A regra inteira fica na lista.
-- Proteção: só altera a NORIA e só se o prompt for o conferido em 24/12/2026. Validar com o Gemini antes de aplicar.
begin;

do $$
declare affected integer;
begin
  update public.tenant_settings s
  set settings = jsonb_set(s.settings, '{system_prompt}', to_jsonb(
      replace(replace(replace(replace(s.settings->>'system_prompt',
        'Fale apenas do que está descrito aqui.', 'Fale apenas do que está descrito aqui ou no catálogo de serviços.'),
        'funcionalidades que não estejam descritos aqui.', 'funcionalidades que não estejam descritos aqui nem no catálogo.'),
        '- a pessoa pedir para falar com alguém;', '- a pessoa pedir para falar com alguém. Diga que a equipe entrará em contato o mais breve possível, sem prometer horário nem prazo;'),
        E'\n\nQuando a pessoa pedir para falar com um atendente ou com uma pessoa da equipe, diga com naturalidade que a equipe entrará em contato o mais breve possível. Não prometa horário nem prazo. Fora disso, você atende normalmente, a qualquer hora.',
        E'\n\nVocê atende a qualquer hora.'))),
    updated_at = now()
  where s.tenant_id = '5c81ca42-5d21-4852-be35-d72bd5131b69'
    and md5(s.settings->>'system_prompt') = '721d2e43598c2a1ee3c52b423a81c0a2';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'NORIA_PROMPT_DIFERENTE_DO_ESPERADO'; end if;
end $$;

commit;
