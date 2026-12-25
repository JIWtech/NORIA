-- PROPOSTA, NÃO APLICADA. Desfaz permissoes_politicas_e_indices.sql com as definições lidas em 24/12/2026.
-- (select auth.uid()) não volta para auth.uid(): o resultado é o mesmo.
begin;
set local lock_timeout = '5s';

-- 5. Índices
create unique index kanban_columns_tenant_board_name_unique on public.kanban_columns (tenant_id, board_id, name);
create unique index funnel_stages_tenant_funnel_name_unique on public.funnel_stages (tenant_id, funnel_id, name);
create unique index automation_rules_tenant_name_unique on public.automation_rules (tenant_id, name);
create unique index tenant_settings_tenant_unique_idx on public.tenant_settings (tenant_id);

-- 3. Políticas repetidas
create function public.is_active_member(p_tenant_id uuid) returns boolean language sql stable
  set search_path to 'pg_catalog', 'public', 'pg_temp' as $$
  select exists (select 1 from public.users u where u.tenant_id = p_tenant_id and u.id = auth.uid()
    and coalesce(u.status, '') in ('active', 'invited')); $$;
create function public.is_active_member_strict(p_tenant_id uuid) returns boolean language sql stable
  set search_path to 'pg_catalog', 'public', 'pg_temp' as $$
  select exists (select 1 from public.users u where u.tenant_id = p_tenant_id and u.id = auth.uid()
    and coalesce(u.status, '') in ('active')); $$;
grant execute on function public.is_active_member(uuid), public.is_active_member_strict(uuid)
  to anon, authenticated, service_role;
do $$
declare
  t text;
begin
  foreach t in array array['channels', 'contacts', 'conversations', 'messages', 'teams'] loop
    execute format('create policy %I on public.%I for select to authenticated using (is_active_member(tenant_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (is_active_member_strict(tenant_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (is_active_member_strict(tenant_id)) with check (is_active_member_strict(tenant_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (is_active_member_strict(tenant_id))', t || '_delete', t);
  end loop;
end $$;
create policy audit_logs_select on public.audit_logs for select to authenticated using (is_active_member(tenant_id));
create policy tenant_read on public.tenants for select to authenticated using (is_active_member(id));
create policy tenant_catalog_read on public.tenant_service_catalog for select to authenticated using (exists (
  select 1 from public.tenant_members tm where tm.user_id = auth.uid() and tm.status = 'active'
    and tm.tenant_id = tenant_service_catalog.tenant_id));
create policy tenant_channel_events_read on public.channel_events for select to authenticated using (exists (
  select 1 from public.tenant_members tm join public.tenants t on t.id = tm.tenant_id
  where tm.user_id = auth.uid() and tm.status = 'active' and t.slug = channel_events.tenant_slug));

create policy appointments_member_select on public.appointments for select to authenticated using (exists (
  select 1 from public.tenant_members tm where tm.tenant_id = appointments.tenant_id and tm.user_id = auth.uid()
    and tm.status = 'active'));
create policy tenant_member_insert on public.appointments for insert to authenticated with check (can_write_tenant(tenant_id));
create policy tenant_member_update on public.appointments for update to authenticated
  using (can_write_tenant(tenant_id)) with check (can_write_tenant(tenant_id));
alter policy appointments_member_insert on public.appointments with check (exists (
  select 1 from public.tenant_members tm where tm.tenant_id = appointments.tenant_id and tm.user_id = auth.uid()
    and tm.status = 'active' and tm.role in ('owner', 'admin', 'manager', 'agent')));
alter policy appointments_member_update on public.appointments using (exists (
  select 1 from public.tenant_members tm where tm.tenant_id = appointments.tenant_id and tm.user_id = auth.uid()
    and tm.status = 'active' and tm.role in ('owner', 'admin', 'manager', 'agent')))
  with check (exists (
  select 1 from public.tenant_members tm where tm.tenant_id = appointments.tenant_id and tm.user_id = auth.uid()
    and tm.status = 'active' and tm.role in ('owner', 'admin', 'manager', 'agent')));

-- 2. Configuração do cliente
alter policy tenant_member_insert on public.tenant_settings with check (can_write_tenant(tenant_id));
alter policy tenant_member_update on public.tenant_settings
  using (can_write_tenant(tenant_id)) with check (can_write_tenant(tenant_id));
create policy tenant_owner_update on public.tenants for update to authenticated
  using (is_tenant_owner(id)) with check (is_tenant_owner(id));
create policy tenant_member_insert on public.users for insert to authenticated with check (can_write_tenant(tenant_id));
create policy tenant_member_update on public.users for update to authenticated
  using (can_write_tenant(tenant_id)) with check (can_write_tenant(tenant_id));
create policy tenant_member_delete on public.users for delete to authenticated using (can_manage_tenant(tenant_id));
create policy tenant_users_select on public.users for select to authenticated
  using (id = auth.uid() and coalesce(status, '') in ('active', 'invited'));
create policy tenant_users_update on public.users for update to authenticated
  using (id = auth.uid() and coalesce(status, '') = 'active') with check (id = auth.uid() and coalesce(status, '') = 'active');
grant insert, update, delete, truncate, references, trigger on public.tenants, public.users to authenticated;

-- 1. Visitante
alter default privileges for role postgres in schema public grant all on tables to anon;
grant all on public.ai_agents, public.ai_prompt_versions, public.ai_usage_daily, public.appointments, public.audit_logs,
  public.automation_executions, public.automation_rules, public.broadcast_campaign_recipients, public.broadcast_campaigns,
  public.broadcast_contacts, public.contacts, public.conversation_events, public.conversation_tags, public.conversations,
  public.funnel_stages, public.funnels, public.integration_health, public.messages, public.opportunities, public.tags,
  public.team_agents, public.teams, public.tenant_members, public.tenant_service_catalog, public.tenant_settings,
  public.tenants, public.users to anon;
grant delete, references, trigger, truncate, update on public.channel_events to anon;
grant delete, select on public.channels to anon;
grant delete, insert, references, trigger, truncate, update on public.kanban_boards, public.kanban_cards, public.kanban_columns to anon;

commit;
