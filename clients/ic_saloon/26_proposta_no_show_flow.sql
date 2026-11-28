-- PROPOSTA LOCAL: não aplicar sem autorização do responsável.
-- Rollback: 26_proposta_no_show_flow_rollback.sql.
-- Grava settings.appointment_outcome.no_show_flow='reschedule_invite' no I&C Salon. O painel deixou de escolher o fluxo
-- da falta pelo slug (docs/architecture/contrato_kanban_core_ext.md): sem esta opção, o Salon passaria a abrir a mensagem
-- com Pix no lugar do convite para remarcar. ORDEM: aplicar ANTES de publicar o painel que lê no_show_flow.
-- Inofensivo para o painel atual, que ignora a chave.
-- Decisão do responsável (28/11): o fluxo da falta do Salon é o convite para remarcar. O modelo de mensagem com Pix
-- (no_show_message_template) continua gravado, sem uso.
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
 set settings=jsonb_set(s.settings,'{appointment_outcome,no_show_flow}','"reschedule_invite"'::jsonb,true),updated_at=now()
 where s.tenant_id=target and jsonb_typeof(s.settings)='object'
   and s.settings->'appointment_outcome_tracking'='true'::jsonb
   and jsonb_typeof(s.settings->'appointment_outcome')='object'
   and not (s.settings->'appointment_outcome' ? 'no_show_flow');
 get diagnostics affected = row_count;
 if affected <> 1 then raise exception 'IC_SALON_SETTINGS_CHANGED_OR_FLOW_PRESENT'; end if;
end $$;
commit;
