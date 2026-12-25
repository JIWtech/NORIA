-- PROPOSTA, NÃO APLICADA. NORIA: o prompt passa a aceitar o catálogo e diz em um lugar só o que fazer no pedido de atendente.
-- Rollback: 02_proposta_prompt_catalogo_e_equipe_rollback.sql.
--
-- 1. "Fale apenas do que está descrito aqui" contrariava o motor, que manda responder com os serviços do catálogo.
-- 2. O pedido de atendente aparecia na lista de transferência e de novo no último parágrafo. A regra inteira fica na lista.
-- Proteção: só altera a NORIA e só se o prompt for o conferido em 24/12/2026.
do $$
declare
  v_tenant constant uuid := '5c81ca42-5d21-4852-be35-d72bd5131b69';
  v_pairs constant text[] := array[
    ['Fale apenas do que está descrito aqui.', 'Fale apenas do que está descrito aqui ou no catálogo de serviços.'],
    ['funcionalidades que não estejam descritos aqui.', 'funcionalidades que não estejam descritos aqui nem no catálogo.'],
    ['- a pessoa pedir para falar com alguém;', '- a pessoa pedir para falar com alguém. Diga que a equipe entrará em contato o mais breve possível, sem prometer horário nem prazo;'],
    ['Quando a pessoa pedir para falar com um atendente ou com uma pessoa da equipe, diga com naturalidade que a equipe entrará em contato o mais breve possível. Não prometa horário nem prazo. Fora disso, você atende normalmente, a qualquer hora.',
     'Você atende a qualquer hora.']
  ];
  v_prompt text;
begin
  select settings->>'system_prompt' into v_prompt from public.tenant_settings where tenant_id = v_tenant for update;
  if v_prompt is null or md5(v_prompt) <> '721d2e43598c2a1ee3c52b423a81c0a2' then raise exception 'NORIA_PROMPT_DIFERENTE_DO_ESPERADO'; end if;
  for i in 1 .. array_length(v_pairs, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_pairs[i][1], ''))) / length(v_pairs[i][1]) <> 1 then
      raise exception 'NORIA_PROMPT_TRECHO_NAO_UNICO: %', i;
    end if;
    v_prompt := replace(v_prompt, v_pairs[i][1], v_pairs[i][2]);
  end loop;
  update public.tenant_settings set settings = jsonb_set(settings, '{system_prompt}', to_jsonb(v_prompt)), updated_at = now()
  where tenant_id = v_tenant;
end $$;
