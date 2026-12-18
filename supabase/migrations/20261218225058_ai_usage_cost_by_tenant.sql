-- Consumo e custo do Gemini por tenant (18/12/2026).
-- Antes, só o consumo do redator ia para channel_events.ai_usage: revisor, checagens e as fases de interpretação e
-- auditoria não eram gravados, e o custo real por cliente não podia ser visto.
--   * ai_usage_by_model: soma de chamadas e tokens por tenant, dia (fuso de São Paulo), modelo e operação;
--   * ai_model_prices: preço em USD por 1 milhão de tokens, com data de início (o 3.6 Flash dobra em 01/01/2027);
--   * ai_cost_daily e ai_cost_monthly: custo calculado na leitura. Preço cadastrado depois corrige o histórico.
-- Modelo sem preço fica com cost_usd nulo no dia e aparece em calls_without_price no mês: nunca conta como zero calado.
-- Preços conferidos em 18/12/2026 em https://aistudio.google.com/docs/pricing. O gemini-3.5-flash não está na página.
-- ai_usage_daily (vazia) não serve: é única por (tenant, dia, provider) e não separa modelo nem cache.
-- Acesso: só service_role. É custo interno da NORIA, então nem o dono do tenant lê pelo painel.
-- Rollback: migrations_pending_review/ai_usage_cost_by_tenant_v1_rollback.sql. O motor ignora a falta da função.
-- Aplicada na produção em 18/12/2026 (versão 20261218225058).

create table public.ai_usage_by_model (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  usage_date date not null,
  model text not null,
  operation text not null,
  calls bigint not null default 0 check (calls >= 0),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  cached_tokens bigint not null default 0 check (cached_tokens >= 0 and cached_tokens <= input_tokens),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, usage_date, model, operation)
);
comment on table public.ai_usage_by_model is 'Tokens do Gemini por tenant, dia, modelo e operação. cached_tokens já está dentro de input_tokens; output_tokens inclui raciocínio.';

create table public.ai_model_prices (
  model text not null,
  valid_from date not null,
  input_usd_per_million numeric not null check (input_usd_per_million >= 0),
  cached_usd_per_million numeric not null check (cached_usd_per_million >= 0),
  output_usd_per_million numeric not null check (output_usd_per_million >= 0),
  primary key (model, valid_from)
);
insert into public.ai_model_prices values
  ('gemini-3.5-flash-lite', '2026-12-01', 0.30, 0.03, 2.50),
  ('gemini-3.6-flash', '2026-12-01', 0.75, 0.075, 3.75),
  ('gemini-3.6-flash', '2027-01-01', 1.50, 0.15, 7.50);

alter table public.ai_usage_by_model enable row level security;
alter table public.ai_model_prices enable row level security;

create function public.magia_record_ai_usage(p_tenant uuid, p_calls jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_tenant is null or p_calls is null or jsonb_typeof(p_calls) <> 'array' or jsonb_array_length(p_calls) > 200 then
    raise exception 'AI_USAGE_INVALID';
  end if;
  insert into public.ai_usage_by_model as u (tenant_id, usage_date, model, operation, calls, input_tokens, cached_tokens, output_tokens)
  select p_tenant, (now() at time zone 'America/Sao_Paulo')::date, left(c.model, 80), left(coalesce(nullif(c.operation, ''), 'outro'), 60), count(*),
    sum(greatest(coalesce(c.input_tokens, 0), 0)),
    sum(least(greatest(coalesce(c.cached_tokens, 0), 0), greatest(coalesce(c.input_tokens, 0), 0))),
    sum(greatest(coalesce(c.output_tokens, 0), 0))
  from jsonb_to_recordset(p_calls) as c(model text, operation text, input_tokens bigint, cached_tokens bigint, output_tokens bigint)
  where coalesce(c.model, '') <> ''
  group by 3, 4
  -- Ordem fixa: turnos simultâneos do mesmo tenant travam as linhas na mesma sequência.
  order by 3, 4
  on conflict (tenant_id, usage_date, model, operation) do update set
    calls = u.calls + excluded.calls,
    input_tokens = u.input_tokens + excluded.input_tokens,
    cached_tokens = u.cached_tokens + excluded.cached_tokens,
    output_tokens = u.output_tokens + excluded.output_tokens,
    updated_at = now();
end $$;

create view public.ai_cost_daily with (security_invoker = true) as
select t.slug as tenant_slug, u.usage_date, u.model, u.operation, u.calls, u.input_tokens, u.cached_tokens, u.output_tokens,
  ((u.input_tokens - u.cached_tokens) * p.input_usd_per_million + u.cached_tokens * p.cached_usd_per_million
    + u.output_tokens * p.output_usd_per_million) / 1000000 as cost_usd
from public.ai_usage_by_model u
join public.tenants t on t.id = u.tenant_id
left join lateral (
  select * from public.ai_model_prices x where x.model = u.model and x.valid_from <= u.usage_date order by x.valid_from desc limit 1
) p on true;

create view public.ai_cost_monthly with (security_invoker = true) as
select tenant_slug, to_char(usage_date, 'YYYY-MM') as month, sum(calls) as calls, sum(input_tokens) as input_tokens,
  round(100.0 * sum(cached_tokens) / nullif(sum(input_tokens), 0), 1) as cached_percent, sum(output_tokens) as output_tokens,
  round(coalesce(sum(cost_usd), 0), 4) as cost_usd, coalesce(sum(calls) filter (where cost_usd is null), 0) as calls_without_price
from public.ai_cost_daily
group by 1, 2;

revoke all on public.ai_usage_by_model, public.ai_model_prices, public.ai_cost_daily, public.ai_cost_monthly from public, anon, authenticated;
grant select, insert, update, delete on public.ai_usage_by_model, public.ai_model_prices to service_role;
grant select on public.ai_cost_daily, public.ai_cost_monthly to service_role;
revoke all on function public.magia_record_ai_usage(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.magia_record_ai_usage(uuid, jsonb) to service_role;
