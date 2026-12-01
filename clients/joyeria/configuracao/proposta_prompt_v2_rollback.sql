-- Volta o system_prompt da JOYERÍA para a v1 guardada em system_prompt_v1_backup pela proposta_prompt_v2.sql.
-- Só age se o prompt no ar ainda for exatamente a v2 e o backup for exatamente a v1 (md5).
begin;
do $$
declare target uuid; affected integer;
begin
 if (select count(*) from public.tenants where slug='joyeria') <> 1 then raise exception 'JOYERIA_TENANT_CARDINALITY'; end if;
 select id into target from public.tenants where slug='joyeria';
 update public.tenant_settings s
 set settings = jsonb_set(s.settings, '{system_prompt}', s.settings->'system_prompt_v1_backup', true) - 'system_prompt_v1_backup', updated_at = now()
 where s.tenant_id = target and md5(s.settings->>'system_prompt') = '0c4283c03e1100bd170cd394776f27af'
   and md5(s.settings->>'system_prompt_v1_backup') = '2fb08f9c3767ec46e0f87898d9e82f33';
 get diagnostics affected = row_count;
 if affected <> 1 then raise exception 'JOYERIA_PROMPT_NAO_E_V2_OU_SEM_BACKUP_V1'; end if;
end $$;
commit;
