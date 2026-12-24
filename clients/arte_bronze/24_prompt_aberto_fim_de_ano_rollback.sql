-- Desfaz 24_prompt_aberto_fim_de_ano.sql: o prompt volta ao texto anterior (md5 5d62b3f9532c05e2ef283db9c2151148).
do $$
declare
  v_tenant constant uuid := 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
  v_frase constant text := ' Fim de ano: o espaço abre todos os dias, inclusive 24 e 31/12/2026 (quintas) e 25/12/2026 e 01/01/2027 (sextas), das 7h às 20h.';
  v_linhas integer;
begin
  update public.tenant_settings
     set settings = jsonb_set(settings, '{system_prompt}', to_jsonb(replace(settings->>'system_prompt', v_frase, '')))
   where tenant_id = v_tenant
     and md5(replace(settings->>'system_prompt', v_frase, '')) = '5d62b3f9532c05e2ef283db9c2151148';
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'ARTE_BRONZE_PROMPT_MUDOU'; end if;
end $$;
