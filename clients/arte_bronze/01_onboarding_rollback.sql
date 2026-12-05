-- ARTE BRONZE: desfaz 01_onboarding.sql. Só use antes de o tenant receber conversas reais;
-- com dados de operação (contatos, conversas, eventos), as chaves estrangeiras impedem a remoção.
-- Não remove usuários do Supabase Auth.

begin;

delete from public.follow_up_policies where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
delete from public.conversation_turn_ingress_sources where id = 'b5433045-84bc-4682-aaa8-282aa4a1c94c';
delete from public.conversation_turn_review_operators where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
delete from public.conversation_turn_retry_policy where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
delete from public.team_agents where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
delete from public.tenant_service_catalog where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
delete from public.kanban_columns where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
delete from public.kanban_boards where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
delete from public.channels where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
delete from public.tenant_members where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
delete from public.tenant_settings where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
delete from public.tenants where id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and slug = 'arte_bronze';

notify pgrst, 'reload schema';

commit;
