-- Remove somente a chave introduzida pela proposta 26, desde que ainda seja 'reschedule_invite'.
-- Atenção: com o painel que lê no_show_flow já publicado, remover a chave faz o Salon abrir a mensagem com Pix na falta.
-- Faça o rollback do painel antes, ou junto.
begin;
do $$
declare target uuid; affected integer;
begin
 if (select count(*) from public.tenants where slug='ic_salon') <> 1 then
   raise exception 'IC_SALON_TENANT_CARDINALITY'; end if;
 select id into target from public.tenants where slug='ic_salon';
 if (select count(*) from public.tenant_settings where tenant_id=target) <> 1 then
   raise exception 'IC_SALON_SETTINGS_CARDINALITY'; end if;
 update public.tenant_settings s
 set settings=jsonb_set(s.settings,'{appointment_outcome}',(s.settings->'appointment_outcome') - 'no_show_flow'),updated_at=now()
 where s.tenant_id=target and jsonb_typeof(s.settings)='object'
   and jsonb_typeof(s.settings->'appointment_outcome')='object'
   and s.settings->'appointment_outcome'->>'no_show_flow'='reschedule_invite';
 get diagnostics affected = row_count;
 if affected <> 1 then raise exception 'IC_SALON_FLOW_CHANGED'; end if;
end $$;
commit;
