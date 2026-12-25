-- PROPOSTA, NÃO APLICADA. Desfazer: arquivar_tabelas_sem_uso_rollback.sql.
-- Doze tabelas da primeira versão do CRM, vazias em 24/12/2026 e sem uso no painel, nos workflows ou em funções do banco.
-- Em vez de apagar, saem do schema public (a API deixa de enxergá-las) com estrutura, vínculos e políticas intactos.
-- Aborta se alguma tiver recebido dados.
begin;
set local lock_timeout = '5s';
create schema arquivo;
revoke all on schema arquivo from public;

do $$
declare
  t text;
  v_tem boolean;
begin
  foreach t in array array['automation_executions', 'automation_rules', 'conversation_events', 'conversation_tags',
    'funnel_stages', 'funnels', 'integration_health', 'kanban_cards', 'messages', 'opportunities', 'tags', 'teams'] loop
    execute format('lock table public.%I in access exclusive mode', t);
    execute format('select exists (select 1 from public.%I)', t) into v_tem;
    if v_tem then raise exception 'TABELA_COM_DADOS: %', t; end if;
    execute format('alter table public.%I set schema arquivo', t);
  end loop;
end $$;

commit;
