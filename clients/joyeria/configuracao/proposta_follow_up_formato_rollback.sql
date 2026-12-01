-- Volta os passos da política de follow-up da JOYERÍA ao formato anterior (que não agenda nada) e cancela os follow-ups
-- pendentes que a correção tenha criado. Só age se os passos no ar forem exatamente os da proposta_follow_up_formato.sql.
begin;
do $$
declare target uuid; affected integer;
begin
 if (select count(*) from public.tenants where slug='joyeria') <> 1 then raise exception 'JOYERIA_TENANT_CARDINALITY'; end if;
 select id into target from public.tenants where slug='joyeria';
 update public.follow_up_policies p
 set steps = '[{"step_key": "3h", "delay_hours": 3}, {"step_key": "24h", "delay_hours": 24}, {"step_key": "15d", "delay_hours": 360}]'::jsonb, updated_at = now()
 where p.tenant_id = target and p.channel_type = 'whatsapp'
   and p.steps->0->>'key' = '3h' and (p.steps->0->>'delay_minutes')::int = 180
   and p.steps->1->>'key' = '24h' and (p.steps->1->>'delay_minutes')::int = 1440
   and p.steps->2->>'key' = '15d' and (p.steps->2->>'delay_minutes')::int = 21600;
 get diagnostics affected = row_count;
 if affected <> 1 then raise exception 'JOYERIA_POLITICA_NAO_E_A_CORRIGIDA'; end if;
 update public.follow_up_jobs set status = 'cancelled', error = 'rollback_follow_up_formato', updated_at = now()
 where tenant_id = target and status = 'pending';
end $$;
commit;
