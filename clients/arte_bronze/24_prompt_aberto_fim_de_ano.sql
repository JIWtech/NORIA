-- Arte Bronze: abre todos os dias no fim de ano, inclusive 25/12/2026 e 01/01/2027 (João, 24/12/2026).
-- business_hours já está aberto nessas datas. O que faltava era o redator saber: sem a frase, ele respondia que fecha no Natal.
-- Só o trecho do horário muda, com trava por md5. O prompt_revision fica o mesmo.
-- Rollback: 24_prompt_aberto_fim_de_ano_rollback.sql
do $$
declare
  v_tenant constant uuid := 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
  v_antes constant text := '5d62b3f9532c05e2ef283db9c2151148';
  v_pairs constant text[] := array[
    ['segunda a sábado, 7h às 20h; domingo, 7h às 12h.', 'segunda a sábado, 7h às 20h; domingo, 7h às 12h. Fim de ano: o espaço abre todos os dias, inclusive 24 e 31/12/2026 (quintas) e 25/12/2026 e 01/01/2027 (sextas), das 7h às 20h.']
  ];
  v_prompt text;
begin
  select settings->>'system_prompt' into v_prompt from public.tenant_settings where tenant_id = v_tenant for update;
  if v_prompt is null or md5(v_prompt) <> v_antes then raise exception 'ARTE_BRONZE_PROMPT_MUDOU'; end if;
  if (length(v_prompt) - length(replace(v_prompt, v_pairs[1][1], ''))) / length(v_pairs[1][1]) <> 1 then
    raise exception 'ARTE_BRONZE_TRECHO_NAO_UNICO';
  end if;
  update public.tenant_settings
     set settings = jsonb_set(settings, '{system_prompt}', to_jsonb(replace(v_prompt, v_pairs[1][1], v_pairs[1][2])))
   where tenant_id = v_tenant;
end $$;
