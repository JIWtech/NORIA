-- Módulo Financeiro (BI por cliente). Desenho: docs/superpowers/specs/2026-12-08-modulo-financeiro-design.md.
--
-- 1. tenant_modules: módulos contratáveis por cliente. Só a JIW liga ou desliga (SQL Editor ou service_role); o painel
--    só lê. Sem linha ou com enabled = false, o módulo não aparece.
-- 2. tenant_finance_settings e tenant_finance_service_prices: premissas e preços que o cliente edita no próprio módulo.
-- 3. finance_report: lê o histórico do cliente (agendamentos, catálogo, conversas, follow-ups e vendas) e devolve os dados
--    já valorados; o painel agrega por período, origem e serviço.
-- Acesso: módulo ligado e usuário ativo com papel owner, admin ou manager (dono e gerente), conferido no banco.
-- Nada aqui altera dados de outros módulos. Rollback: supabase/migrations_pending_review/20261208120000_finance_module.rollback.sql.

begin;

create table if not exists public.tenant_modules (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  module_key text not null check (module_key in ('finance')),
  enabled boolean not null default false,
  enabled_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, module_key)
);

alter table public.tenant_modules enable row level security;
revoke all on public.tenant_modules from anon, authenticated;
grant select on public.tenant_modules to authenticated;
grant all on public.tenant_modules to service_role;

drop policy if exists tenant_modules_select_member on public.tenant_modules;
create policy tenant_modules_select_member on public.tenant_modules
for select to authenticated using (
  exists (select 1 from public.tenant_members m
    where m.tenant_id = tenant_modules.tenant_id and m.user_id = auth.uid() and m.status = 'active')
);

-- Dono e gerente (owner, admin, manager) de um cliente ativo com o Financeiro ligado.
create or replace function public.finance_can_access(p_tenant_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.tenant_modules mo
      where mo.tenant_id = p_tenant_id and mo.module_key = 'finance' and mo.enabled)
    and exists (select 1 from public.tenant_members m join public.tenants t on t.id = m.tenant_id
      where m.tenant_id = p_tenant_id and m.user_id = auth.uid() and m.status = 'active'
        and m.role in ('owner', 'admin', 'manager') and t.status = 'active' and t.deleted_at is null);
$$;
revoke all on function public.finance_can_access(uuid) from public, anon;
grant execute on function public.finance_can_access(uuid) to authenticated, service_role;

-- Chave de comparação de nomes de serviço: minúsculas, sem acento e com espaços simples.
create or replace function public.finance_service_key(p_name text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(
    translate(lower(coalesce(p_name, '')), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn'), '\s+', ' ', 'g'));
$$;

-- Mesma conversa com ou sem o sufixo do WhatsApp ("5511...@s.whatsapp.net" e "5511...").
create or replace function public.finance_chat_key(p_chat text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select nullif(regexp_replace(split_part(coalesce(p_chat, ''), '@', 1), '\D', '', 'g'), '');
$$;

create table if not exists public.tenant_finance_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  average_ticket_cents bigint check (average_ticket_cents is null or average_ticket_cents between 0 and 100000000000),
  attendance_rate numeric(5,2) not null default 85 check (attendance_rate between 0 and 100),
  sale_conversion_rate numeric(5,2) not null default 10 check (sale_conversion_rate between 0 and 100),
  monthly_goal_cents bigint check (monthly_goal_cents is null or monthly_goal_cents between 0 and 100000000000),
  human_monthly_cost_cents bigint check (human_monthly_cost_cents is null or human_monthly_cost_cents between 0 and 100000000000),
  human_hours_per_day numeric(4,1) not null default 8 check (human_hours_per_day > 0 and human_hours_per_day <= 24),
  human_minutes_per_reply numeric(5,2) not null default 2 check (human_minutes_per_reply > 0 and human_minutes_per_reply <= 120),
  follow_up_window_days integer not null default 7 check (follow_up_window_days between 1 and 60),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table if not exists public.tenant_finance_service_prices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  service_name text not null check (length(btrim(service_name)) between 1 and 160),
  service_key text generated always as (public.finance_service_key(service_name)) stored,
  price_cents bigint not null check (price_cents between 0 and 100000000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (tenant_id, service_key)
);

-- Quem alterou e quando: preenchido pelo banco, nunca pelo painel.
create or replace function public.finance_touch_row()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

drop trigger if exists finance_settings_touch on public.tenant_finance_settings;
create trigger finance_settings_touch before insert or update on public.tenant_finance_settings
for each row execute function public.finance_touch_row();
drop trigger if exists finance_service_prices_touch on public.tenant_finance_service_prices;
create trigger finance_service_prices_touch before insert or update on public.tenant_finance_service_prices
for each row execute function public.finance_touch_row();

alter table public.tenant_finance_settings enable row level security;
alter table public.tenant_finance_service_prices enable row level security;
revoke all on public.tenant_finance_settings, public.tenant_finance_service_prices from anon, authenticated;
grant select, insert, update, delete on public.tenant_finance_settings, public.tenant_finance_service_prices to authenticated;
grant all on public.tenant_finance_settings, public.tenant_finance_service_prices to service_role;

drop policy if exists tenant_finance_settings_access on public.tenant_finance_settings;
create policy tenant_finance_settings_access on public.tenant_finance_settings
for all to authenticated using (public.finance_can_access(tenant_id)) with check (public.finance_can_access(tenant_id));
drop policy if exists tenant_finance_service_prices_access on public.tenant_finance_service_prices;
create policy tenant_finance_service_prices_access on public.tenant_finance_service_prices
for all to authenticated using (public.finance_can_access(tenant_id)) with check (public.finance_can_access(tenant_id));

-- Aberto no horário cadastrado? Aceita os dois formatos em uso: { schedule: { segunda: { start, end } } } e
-- { days: [...], start, end }; feriados "MM-DD" fecham o dia; date_hours ("AAAA-MM-DD") prevalece. Sem horário: null.
create or replace function public.finance_is_open(p_hours jsonb, p_local timestamp)
returns boolean language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_day text := (array['domingo','segunda','terca','quarta','quinta','sexta','sabado'])[extract(dow from p_local)::int + 1];
  v_slot jsonb;
begin
  if p_hours is null or jsonb_typeof(p_hours) <> 'object' or p_hours = '{}'::jsonb or p_local is null then return null; end if;
  v_slot := p_hours->'date_hours'->to_char(p_local, 'YYYY-MM-DD');
  if v_slot is null then
    if jsonb_typeof(p_hours->'holidays') = 'array' and p_hours->'holidays' ? to_char(p_local, 'MM-DD') then return false; end if;
    if jsonb_typeof(p_hours->'schedule') = 'object' then
      v_slot := p_hours->'schedule'->v_day;
      if v_slot is null then return false; end if;
    elsif jsonb_typeof(p_hours->'days') = 'array' then
      if not (p_hours->'days' ? v_day) then return false; end if;
      v_slot := p_hours;
    else
      return null;
    end if;
  end if;
  if jsonb_typeof(v_slot) <> 'object' then return null; end if;
  if lower(coalesce(v_slot->>'closed', 'false')) = 'true' then return false; end if;
  if coalesce(v_slot->>'start', '') !~ '^\d{1,2}:\d{2}$' or coalesce(v_slot->>'end', '') !~ '^\d{1,2}:\d{2}$' then return null; end if;
  return p_local::time >= (v_slot->>'start')::time and p_local::time < (v_slot->>'end')::time;
end $$;

-- Relatório do período [p_from, p_to). Também traz a agenda dos próximos 60 dias (receita prevista), marcada com
-- in_period = false quando fora do período. Até 800 dias, para o painel comparar com o período anterior.
create or replace function public.finance_report(p_tenant_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_tz text;
  v_hours jsonb;
  v_settings public.tenant_finance_settings%rowtype;
  v_window interval;
  v_result jsonb;
begin
  if p_tenant_id is null or not public.finance_can_access(p_tenant_id) then
    raise exception 'FINANCE_FORBIDDEN' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '800 days' then
    raise exception 'FINANCE_INVALID_PERIOD' using errcode = '22023';
  end if;

  select coalesce(nullif(btrim(ts.timezone), ''), 'America/Sao_Paulo'),
         coalesce(nullif(ts.business_hours, '{}'::jsonb), nullif(ts.settings->'business_hours', '{}'::jsonb),
           nullif(ts.settings->'business_facts'->'opening_hours', '{}'::jsonb))
    into v_tz, v_hours
  from public.tenant_settings ts where ts.tenant_id = p_tenant_id;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo');
  select * into v_settings from public.tenant_finance_settings where tenant_id = p_tenant_id;
  v_window := make_interval(days => coalesce(v_settings.follow_up_window_days, 7));

  with catalog as (
    select distinct on (public.finance_service_key(c.name))
      public.finance_service_key(c.name) as key, c.external_id, c.name, c.category,
      round(c.price * 100)::bigint as price_cents
    from public.tenant_service_catalog c
    where c.tenant_id = p_tenant_id and c.active and c.price is not null and c.price > 0
    order by public.finance_service_key(c.name), c.external_id
  ),
  manual as (
    select p.service_key as key, p.service_name as name, p.price_cents
    from public.tenant_finance_service_prices p where p.tenant_id = p_tenant_id
  ),
  sent_follow_ups as (
    select j.external_conversation_id, public.finance_chat_key(j.external_conversation_id) as chat_key,
      coalesce(e.created_at, j.updated_at) as sent_at
    from public.follow_up_jobs j
    left join public.channel_events e on e.id = j.sent_event_id
    where j.tenant_id = p_tenant_id and j.status = 'sent'
  ),
  appts as (
    select a.id, a.starts_at, a.created_at, lower(coalesce(a.status, '')) as status, a.metadata, a.created_by,
      a.channel_type, public.finance_chat_key(a.external_conversation_id) as chat_key,
      (a.starts_at >= p_from and a.starts_at < p_to) as in_period,
      coalesce(
        case when jsonb_typeof(a.metadata->'services') = 'array' and jsonb_array_length(a.metadata->'services') > 0
          then array(select btrim(x) from jsonb_array_elements_text(a.metadata->'services') x where btrim(x) <> '') end,
        case when nullif(btrim(a.metadata->>'service'), '') is not null then array[btrim(a.metadata->>'service')] end,
        case when nullif(a.metadata->>'service_id', '') is not null
          then array(select c.name from public.tenant_service_catalog c
            where c.tenant_id = p_tenant_id and c.external_id = a.metadata->>'service_id' limit 1) end,
        array[]::text[]) as services
    from public.appointments a
    where a.tenant_id = p_tenant_id
      and ((a.starts_at >= p_from and a.starts_at < p_to)
        or (a.starts_at >= now() and a.starts_at < now() + interval '60 days'))
    order by a.starts_at
    limit 5000
  ),
  priced as (
    select ap.*, coalesce(items.list, '[]'::jsonb) as items
    from appts ap
    left join lateral (
      select jsonb_agg(jsonb_build_object(
          'name', sv.name, 'category', c.category,
          'price_cents', coalesce(m.price_cents, c.price_cents),
          'basis', case when m.price_cents is not null then 'manual' when c.price_cents is not null then 'catalogo' else 'sem_preco' end)
        order by sv.ord) as list
      from unnest(ap.services) with ordinality as sv(name, ord)
      left join manual m on m.key = public.finance_service_key(sv.name)
      left join catalog c on c.key = public.finance_service_key(sv.name)
    ) items on true
  ),
  ev as (
    select e.created_at, e.direction, e.sender_type, e.external_conversation_id,
      (e.created_at at time zone v_tz) as local_at
    from public.channel_events e
    where e.tenant_id = p_tenant_id and e.created_at >= p_from and e.created_at < p_to
  ),
  seq as (
    select ev.*,
      lead(ev.direction) over w as next_direction, lead(ev.sender_type) over w as next_sender, lead(ev.created_at) over w as next_at
    from ev window w as (partition by ev.external_conversation_id order by ev.created_at)
  ),
  inbound as (
    select s.*, public.finance_is_open(v_hours, s.local_at) as open_now
    from seq s where s.direction = 'inbound' and s.sender_type = 'contact'
  )
  select jsonb_build_object(
    'generated_at', now(),
    'timezone', v_tz,
    'business_hours_known', v_hours is not null,
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'settings', jsonb_build_object(
      'saved', v_settings.tenant_id is not null,
      'average_ticket_cents', v_settings.average_ticket_cents,
      'attendance_rate', coalesce(v_settings.attendance_rate, 85),
      'sale_conversion_rate', coalesce(v_settings.sale_conversion_rate, 10),
      'monthly_goal_cents', v_settings.monthly_goal_cents,
      'human_monthly_cost_cents', v_settings.human_monthly_cost_cents,
      'human_hours_per_day', coalesce(v_settings.human_hours_per_day, 8),
      'human_minutes_per_reply', coalesce(v_settings.human_minutes_per_reply, 2),
      'follow_up_window_days', coalesce(v_settings.follow_up_window_days, 7)),
    'catalog', coalesce((select jsonb_agg(jsonb_build_object('name', c.name, 'category', c.category, 'price_cents', c.price_cents)
      order by c.name) from catalog c), '[]'::jsonb),
    'appointments', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'starts_at', p.starts_at, 'created_at', p.created_at, 'status', p.status, 'in_period', p.in_period,
        'outcome', p.metadata->>'outcome', 'payment_status', p.metadata->>'payment_status',
        'origin', case
          when p.created_by is not null then 'painel'
          when coalesce(p.metadata->>'source', '') like 'ai%' or p.metadata->>'source' = 'capacity_reservation' then 'ia'
          when p.metadata->>'source' is null then 'nao_informada'
          else 'outra' end,
        'channel', p.channel_type,
        'items', p.items,
        'booked_off_hours', case when v_hours is null then null
          else not public.finance_is_open(v_hours, p.created_at at time zone v_tz) end,
        'after_follow_up', p.chat_key is not null and exists (select 1 from sent_follow_ups f
          where f.chat_key = p.chat_key and f.sent_at <= p.created_at and f.sent_at >= p.created_at - v_window))
      order by p.starts_at) from priced p), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(d order by d->>'day') from (
        select jsonb_build_object(
          'day', to_char(s.local_at::date, 'YYYY-MM-DD'),
          'inbound', count(*) filter (where s.direction = 'inbound' and s.sender_type = 'contact'),
          'ai_replies', count(*) filter (where s.direction = 'outbound' and s.sender_type = 'assistant'),
          'human_replies', count(*) filter (where s.direction = 'outbound' and s.sender_type in ('agent', 'human')),
          'conversations', count(distinct s.external_conversation_id) filter (where s.direction = 'inbound' and s.sender_type = 'contact')
        ) as d
        from seq s group by s.local_at::date) days), '[]'::jsonb),
    'responsiveness', jsonb_build_object(
      'ai_median_seconds', (select percentile_cont(0.5) within group (order by extract(epoch from i.next_at - i.created_at))
        from inbound i where i.next_direction = 'outbound' and i.next_sender = 'assistant'
          and i.next_at - i.created_at <= interval '30 minutes'),
      'off_hours_inbound', (select count(*) from inbound i where i.open_now is false),
      'off_hours_conversations_answered', (select count(distinct i.external_conversation_id) from inbound i
        where i.open_now is false and i.next_direction = 'outbound' and i.next_sender = 'assistant'
          and i.next_at - i.created_at <= interval '15 minutes')),
    'follow_up', jsonb_build_object(
      'window_days', coalesce(v_settings.follow_up_window_days, 7),
      'sent', (select count(*) from sent_follow_ups f where f.sent_at >= p_from and f.sent_at < p_to),
      'replied', (select count(*) from sent_follow_ups f where f.sent_at >= p_from and f.sent_at < p_to
        and exists (select 1 from public.channel_events e
          where e.tenant_id = p_tenant_id and e.external_conversation_id = f.external_conversation_id
            and e.direction = 'inbound' and e.sender_type = 'contact'
            and e.created_at > f.sent_at and e.created_at <= f.sent_at + v_window))),
    'sales', jsonb_build_object(
      'stages', coalesce((select jsonb_object_agg(x.stage, x.total) from (
          select coalesce(nullif(l.stage_key, ''), 'sem_etapa') as stage, count(*) as total
          from public.sales_leads l
          where l.tenant_id = p_tenant_id and l.updated_at >= p_from and l.updated_at < p_to group by 1) x), '{}'::jsonb),
      'closed', coalesce((select jsonb_agg(jsonb_build_object('at', l.updated_at, 'deposit_cents', l.deposit_cents) order by l.updated_at)
          from public.sales_leads l
          where l.tenant_id = p_tenant_id and l.stage_key = 'sales_closed' and l.updated_at >= p_from and l.updated_at < p_to), '[]'::jsonb),
      'hot_open', (select count(*) from public.sales_leads l
          where l.tenant_id = p_tenant_id and l.hot and coalesce(l.stage_key, '') not in ('sales_closed', 'sales_after_sales')
            and l.updated_at >= p_from and l.updated_at < p_to))
  ) into v_result;
  return v_result;
end $$;

revoke all on function public.finance_report(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.finance_report(uuid, timestamptz, timestamptz) to authenticated, service_role;
revoke all on function public.finance_is_open(jsonb, timestamp) from public, anon;
grant execute on function public.finance_is_open(jsonb, timestamp) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
