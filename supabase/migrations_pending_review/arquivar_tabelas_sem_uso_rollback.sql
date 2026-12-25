-- PROPOSTA, NÃO APLICADA. Desfaz arquivar_tabelas_sem_uso.sql.
begin;
set local lock_timeout = '5s';

do $$
declare
  t text;
begin
  foreach t in array array['automation_executions', 'automation_rules', 'conversation_events', 'conversation_tags',
    'funnel_stages', 'funnels', 'integration_health', 'kanban_cards', 'messages', 'opportunities', 'tags', 'teams'] loop
    execute format('alter table arquivo.%I set schema public', t);
  end loop;
end $$;
drop schema arquivo;

commit;
