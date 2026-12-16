-- Desfaz proposta_atendimento_v3.sql: volta o system_prompt de 30/11/2026 guardado em system_prompt_v2_backup e remove a vitrine.
-- Só age se o backup for exatamente o prompt de 30/11 (md5). Não aplicar sem autorização do responsável.
begin;
do $$
declare target uuid; affected integer;
begin
 if (select count(*) from public.tenants where slug='joyeria') <> 1 then raise exception 'JOYERIA_TENANT_CARDINALITY'; end if;
 select id into target from public.tenants where slug='joyeria';
 update public.tenant_settings s
 set settings = (jsonb_set(s.settings, '{system_prompt}', s.settings->'system_prompt_v2_backup', true) - 'system_prompt_v2_backup') #- '{retail_policy,browse}',
   updated_at = now()
 where s.tenant_id = target and md5(s.settings->>'system_prompt_v2_backup') = '0099a6674cfe257c40011aa16126c7ab';
 get diagnostics affected = row_count;
 if affected <> 1 then raise exception 'JOYERIA_SEM_BACKUP_DO_PROMPT_DE_30_11'; end if;
end $$;
commit;
