-- C1 (auditoria de 27/11/2026): um usuário autenticado conseguia parar ou desviar o WhatsApp de outro tenant.
-- 1) canais passam a ser criados e alterados só por service_role/administrador;
-- 2) uma instância WhatsApp não pode pertencer a dois tenants (em nenhum dos campos que a entrada reconhece);
-- 3) a entrada resolve somente a instância recebida (RPC exclusiva do service_role);
-- 4) o onboarding self-service deixa de estar liberado a usuários comuns.
-- Aplicar ANTES de publicar o roteador que chama magia_resolve_whatsapp_channel.
begin;

-- Mesma normalização de normalizeSlug em n8n/sources/whatsapp_normalize_entry.js, sobre os mesmos seis campos.
create function public.magia_channel_instance_keys(p_external_id text, p_config jsonb)
returns text[] language sql immutable set search_path = pg_catalog as $$
  select coalesce(array_agg(distinct k), '{}')
  from (
    select regexp_replace(lower(btrim(v)), '[^a-z0-9_-]', '', 'g') as k
    from unnest(array[p_external_id, p_config->>'instance_name', p_config->>'instance',
      p_config->>'evolution_instance', p_config->>'instance_id', p_config->>'instanceId']) as v
  ) s
  where k <> ''
$$;
-- Função auxiliar: não deve aparecer como RPC para usuários.
revoke all on function public.magia_channel_instance_keys(text, jsonb) from public, anon, authenticated;

do $$
begin
  if exists (
    select 1 from public.channels c, unnest(public.magia_channel_instance_keys(c.external_id, c.config)) as k
    where c.type = 'whatsapp' group by k having count(distinct c.tenant_id) > 1
  ) then
    raise exception 'CHANNEL_INSTANCE_DUPLICATED_BEFORE_MIGRATION';
  end if;
end $$;

create function public.magia_guard_channel_instance()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare keys text[]; k text;
begin
  if new.type <> 'whatsapp' then return new; end if;
  keys := public.magia_channel_instance_keys(new.external_id, new.config);
  -- Trava por chave, em ordem fixa: duas gravações simultâneas não passam juntas pela checagem.
  for k in select x from unnest(keys) as x order by x loop
    perform pg_advisory_xact_lock(hashtextextended('channel_instance:' || k, 0));
  end loop;
  if exists (
    select 1 from public.channels c
    where c.type = 'whatsapp' and c.tenant_id <> new.tenant_id
      and public.magia_channel_instance_keys(c.external_id, c.config) && keys
  ) then
    raise exception 'CHANNEL_INSTANCE_TAKEN' using errcode = 'unique_violation';
  end if;
  return new;
end $$;
revoke all on function public.magia_guard_channel_instance() from public, anon, authenticated;

create trigger channels_guard_instance
  before insert or update of tenant_id, type, external_id, config on public.channels
  for each row execute function public.magia_guard_channel_instance();

-- Mesmo formato da consulta anterior da entrada (external_id, status, config, tenants{slug,status}).
create function public.magia_resolve_whatsapp_channel(p_instance text)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(row), '[]'::jsonb)
  from (
    select jsonb_build_object('external_id', c.external_id, 'status', c.status, 'config', c.config,
      'tenants', jsonb_build_object('slug', t.slug, 'status', t.status)) as row
    from public.channels c
    join public.tenants t on t.id = c.tenant_id
    where c.type = 'whatsapp'
      and public.magia_channel_instance_keys(c.external_id, c.config)
        && public.magia_channel_instance_keys(p_instance, '{}'::jsonb)
    limit 3
  ) s
$$;
revoke all on function public.magia_resolve_whatsapp_channel(text) from public, anon, authenticated;
grant execute on function public.magia_resolve_whatsapp_channel(text) to service_role;
grant execute on function public.magia_channel_instance_keys(text, jsonb) to service_role;

-- O painel só lê channels. A leitura (RLS) não muda.
revoke insert, update, truncate, references, trigger on public.channels from anon, authenticated;

-- Nenhuma tela usa o onboarding self-service; empresas novas passam a ser criadas pela operação.
revoke execute on function public.magia_create_tenant_onboarding(text,text,text,text,text,text,text) from authenticated;

notify pgrst, 'reload schema';
commit;
