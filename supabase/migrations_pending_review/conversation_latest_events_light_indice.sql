-- PROPOSTA, NÃO APLICADA (25/12/2026). Mesma função, mesmo contrato, mesmo resultado; muda só como o banco procura.
-- Em 25/12 a lista de conversas da NB Bronze passou do limite de 8 s (erro 500). A versão no ar lê todas as mensagens
-- do cliente (37.226) para achar a última de cada conversa (1.888): 4,6 s sem contar a RLS. Aqui o banco pula de uma
-- conversa para a próxima pelo índice e busca só a última mensagem de cada uma: 0,09 s na mesma base.
-- Usa índices que já existem (channel_events_external_conversation_idx e channel_events_conversation_latest_idx).
-- SECURITY INVOKER: a RLS de channel_events continua valendo.
-- Desfazer: rodar de novo supabase/migrations/20261119143447_conversation_latest_events_light_lateral.sql.
create or replace function public.conversation_latest_events_light(
  p_tenant_slug text,
  p_limit integer default 500,
  p_since timestamptz default null,
  p_before timestamptz default null
)
returns setof public.channel_events
language sql
stable
security invoker
set search_path = public
as $$
  with recursive conversas as (
    (select e.channel_type, e.external_conversation_id
     from public.channel_events e
     where e.tenant_slug = p_tenant_slug and e.external_conversation_id is not null
     order by e.channel_type, e.external_conversation_id
     limit 1)
    union all
    select proxima.*
    from conversas c
    cross join lateral (
      select e.channel_type, e.external_conversation_id
      from public.channel_events e
      where e.tenant_slug = p_tenant_slug and e.external_conversation_id is not null
        and (e.channel_type, e.external_conversation_id) > (c.channel_type, c.external_conversation_id)
      order by e.channel_type, e.external_conversation_id
      limit 1
    ) proxima
  ),
  -- A janela e o limite entram antes de montar o JSON, que é a parte cara de cada linha.
  escolhidas as materialized (
    select ultima.*
    from conversas c
    cross join lateral (
      select e.*
      from public.channel_events e
      where e.tenant_slug = p_tenant_slug
        and e.channel_type = c.channel_type
        and e.external_conversation_id = c.external_conversation_id
        and coalesce(e.service, '') not in ('noria_pipeline_pin', 'kanban_move')
        and coalesce(e.ai_provider, '') <> 'kanban_action'
      order by e.created_at desc, e.id desc
      limit 1
    ) ultima
    where (p_since is null or ultima.created_at >= p_since)
      and (p_before is null or ultima.created_at < p_before)
    order by ultima.created_at desc, ultima.id desc
    limit greatest(1, least(coalesce(p_limit, 500), 2000))
  )
  -- LATERAL: "(jsonb_populate_record(...)).*" executaria a função uma vez por coluna.
  select trimmed.*
  from escolhidas
  cross join lateral jsonb_populate_record(null::public.channel_events,
    to_jsonb(escolhidas) || jsonb_build_object(
      'raw_payload', coalesce(escolhidas.raw_payload, '{}'::jsonb)
        - array['grounding', 'services_pipeline', 'core_revision', 'conversation_state', 'grouped_message_ids', 'catalog_lookup', 'source_media'],
      'ai_usage', null)) trimmed
  order by escolhidas.created_at desc, escolhidas.id desc;
$$;

revoke all on function public.conversation_latest_events_light(text, integer, timestamptz, timestamptz) from public, anon;
grant execute on function public.conversation_latest_events_light(text, integer, timestamptz, timestamptz) to authenticated;
