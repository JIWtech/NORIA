-- PROPOSTA, NÃO APLICADA. Banco lido em 24/12/2026. Desfazer: permissoes_politicas_e_indices_rollback.sql.
-- 1. Visitante sem login (anon) perde todo acesso às tabelas. Hoje só a RLS o segura.
-- 2. O painel só lê tenants e users e deixa de poder gravar neles; tenant_settings só muda por owner/admin.
-- 3. Saem as políticas repetidas. As baseadas em public.users deixavam quem saiu da equipe manter acesso: bastava ter
--    criado a própria linha em users antes de sair. A regra passa a ser só tenant_members.
-- 4. auth.uid() é avaliado uma vez por consulta, não uma vez por linha.
-- 5. Saem quatro índices idênticos a outros.
-- drop sem "if exists": se o banco mudou desde a leitura, a transação inteira é abortada.
begin;
set local lock_timeout = '5s';

-- 1. Visitante
revoke all on all tables in schema public from anon;
alter default privileges for role postgres in schema public revoke all on tables from anon;

-- 2. Configuração do cliente
revoke insert, update, delete, truncate, references, trigger on public.tenants, public.users from authenticated;
drop policy tenant_owner_update on public.tenants;
drop policy tenant_member_insert on public.users;
drop policy tenant_member_update on public.users;
drop policy tenant_member_delete on public.users;
drop policy tenant_users_select on public.users;
drop policy tenant_users_update on public.users;
alter policy tenant_member_insert on public.tenant_settings with check (can_manage_tenant(tenant_id));
alter policy tenant_member_update on public.tenant_settings
  using (can_manage_tenant(tenant_id)) with check (can_manage_tenant(tenant_id));

-- 3. Políticas repetidas
do $$
declare
  t text;
  acao text;
begin
  foreach t in array array['channels', 'contacts', 'conversations', 'messages', 'teams'] loop
    foreach acao in array array['select', 'insert', 'update', 'delete'] loop
      execute format('drop policy %I on public.%I', t || '_' || acao, t);
    end loop;
  end loop;
end $$;
drop policy audit_logs_select on public.audit_logs;
drop policy tenant_read on public.tenants;
drop policy tenant_catalog_read on public.tenant_service_catalog;
drop policy tenant_channel_events_read on public.channel_events;
drop function public.is_active_member(uuid);
drop function public.is_active_member_strict(uuid);

-- appointments: uma política por ação, com a soma dos papéis que as duas antigas aceitavam.
drop policy appointments_member_select on public.appointments;
drop policy tenant_member_insert on public.appointments;
drop policy tenant_member_update on public.appointments;
alter policy appointments_member_insert on public.appointments with check (exists (
  select 1 from public.tenant_members tm where tm.tenant_id = appointments.tenant_id and tm.user_id = auth.uid()
    and tm.status = 'active' and tm.role in ('owner', 'admin', 'manager', 'agent', 'operator')));
alter policy appointments_member_update on public.appointments using (exists (
  select 1 from public.tenant_members tm where tm.tenant_id = appointments.tenant_id and tm.user_id = auth.uid()
    and tm.status = 'active' and tm.role in ('owner', 'admin', 'manager', 'agent', 'operator')))
  with check (exists (
  select 1 from public.tenant_members tm where tm.tenant_id = appointments.tenant_id and tm.user_id = auth.uid()
    and tm.status = 'active' and tm.role in ('owner', 'admin', 'manager', 'agent', 'operator')));

-- 4. auth.uid() uma vez por consulta. As políticas que já usam (select auth.uid()) ficam como estão.
do $$
declare
  p record;
begin
  for p in
    select tablename, policyname, qual, with_check from pg_policies
    where schemaname = 'public' and concat(qual, with_check) like '%auth.uid()%'
      and concat(qual, with_check) not ilike '%select auth.uid()%'
  loop
    execute format('alter policy %I on public.%I', p.policyname, p.tablename)
      || coalesce(' using (' || replace(p.qual, 'auth.uid()', '(select auth.uid())') || ')', '')
      || coalesce(' with check (' || replace(p.with_check, 'auth.uid()', '(select auth.uid())') || ')', '');
  end loop;
end $$;

-- 5. Índices idênticos (ficam os que são restrição da tabela)
drop index public.kanban_columns_tenant_board_name_unique;
drop index public.funnel_stages_tenant_funnel_name_unique;
drop index public.automation_rules_tenant_name_unique;
drop index public.tenant_settings_tenant_unique_idx;

commit;
