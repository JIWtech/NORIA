-- I&C Salon: não fecha no Natal nem no Ano-Novo (João, 24/12/2026). Complementa 32_aberto_natal_e_ano_novo.sql.
-- O redator não recebe business_hours.date_hours; sem a frase, respondia que fecha no dia 25.
-- Só o trecho do horário muda, com trava por md5. O prompt_revision fica o mesmo.
-- Rollback: 33_prompt_aberto_fim_de_ano_rollback.sql
do $$
declare
  v_tenant constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_antes constant text := 'a334c35057c0faa22445f0cf3c940f71';
  v_pairs constant text[] := array[
    ['Fechado segunda, domingo e feriados, salvo exceção do sistema.', 'Fechado segunda, domingo e feriados, salvo exceção do sistema. Exceção de fim de ano: 25/12/2026 e 01/01/2027 abrem normalmente, 9h–18h.']
  ];
  v_prompt text;
begin
  select settings->>'system_prompt' into v_prompt from public.tenant_settings where tenant_id = v_tenant for update;
  if v_prompt is null or md5(v_prompt) <> v_antes then raise exception 'IC_SALON_PROMPT_MUDOU'; end if;
  if (length(v_prompt) - length(replace(v_prompt, v_pairs[1][1], ''))) / length(v_pairs[1][1]) <> 1 then
    raise exception 'IC_SALON_TRECHO_NAO_UNICO';
  end if;
  update public.tenant_settings
     set settings = jsonb_set(settings, '{system_prompt}', to_jsonb(replace(v_prompt, v_pairs[1][1], v_pairs[1][2])))
   where tenant_id = v_tenant;
end $$;
