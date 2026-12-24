-- Desfaz 33_prompt_aberto_fim_de_ano.sql: o prompt volta ao texto anterior (md5 a334c35057c0faa22445f0cf3c940f71).
do $$
declare
  v_tenant constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_frase constant text := ' Exceção de fim de ano: 25/12/2026 e 01/01/2027 abrem normalmente, 9h–18h.';
  v_linhas integer;
begin
  update public.tenant_settings
     set settings = jsonb_set(settings, '{system_prompt}', to_jsonb(replace(settings->>'system_prompt', v_frase, '')))
   where tenant_id = v_tenant
     and md5(replace(settings->>'system_prompt', v_frase, '')) = 'a334c35057c0faa22445f0cf3c940f71';
  get diagnostics v_linhas = row_count;
  if v_linhas <> 1 then raise exception 'IC_SALON_PROMPT_MUDOU'; end if;
end $$;
