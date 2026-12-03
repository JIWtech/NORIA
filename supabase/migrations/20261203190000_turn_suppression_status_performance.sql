-- Migração 20261203190000: desempenho de public.magia_turn_suppression_status e public.magia_turn_control_evidence.
--
-- Incidente (03/12/2026): 5 HTTP 500 por statement_timeout na RPC public.magia_turn_suppression_status (NB Bronze).
-- Causas confirmadas no código SQL (definição vigente em supabase/migrations_pending_review/turn_control_fromme_manual_reply_v1.sql):
--   1. public.magia_turn_control_evidence fazia `c.id::text = m->>'event_id'` sem filtro de tenant_id/chat no
--      `perform c.id ... for share of c` e na subconsulta de `conversation_closed`, forçando Seq Scan global
--      em public.channel_events a cada chamada da RPC.
--   2. public.conversation_turn_ingress_facts só tinha PK (source_id, external_message_id), e o filtro usava
--      `exists(select 1 from jsonb_array_elements(q.claimed) ...)` sem índice por (tenant_id, chat_id, external_message_id).
--   3. public.conversation_turn_delivery_attempts não tinha índice para (tenant_id, chat_id, outbound_event_id),
--      gerando Seq Scan em 4 subconsultas por chamada.
--   4. Busca do último evento outbound de controle em public.channel_events percorria todas as mensagens da conversa
--      por falta de índice parcial dedicado.
--
-- Contrato preservado: assinaturas, retorno JSONB ('noria_turn_lifecycle_v1'), regras de segurança, regra de 7 dias,
-- SECURITY DEFINER, search_path e permissões (REVOKE/GRANT) permanecem idênticos.
--
-- ATENÇÃO OPERACIONAL ANTES DE APLICAR EM PRODUÇÃO:
--   1. Conferir `pg_get_functiondef` de `public.magia_turn_control_evidence` e `public.magia_turn_suppression_status`
--      em produção antes de rodar o `create or replace`, para garantir que não existe hotfix não versionado.
--   2. Em horário de pico com `channel_events` grande, considerar criar os índices fora de transação com
--      `CREATE INDEX CONCURRENTLY IF NOT EXISTS` antes de executar o restante da migração.
--
-- NÃO aplicar automaticamente. Teste local (PGlite):
--   node --test scripts/test_turn_suppression_status_performance.cjs

begin;

create index if not exists conversation_turn_ingress_facts_tenant_chat_msg_idx
  on public.conversation_turn_ingress_facts (tenant_id, chat_id, external_message_id, received_at desc);

create index if not exists conversation_turn_delivery_attempts_tenant_chat_outbound_idx
  on public.conversation_turn_delivery_attempts (tenant_id, chat_id, outbound_event_id)
  where outbound_event_id is not null;

create index if not exists channel_events_turn_control_outbound_idx
  on public.channel_events (tenant_id, channel_type, external_conversation_id, created_at desc, id desc)
  where direction = 'outbound'
    and (
      sender_type = 'human'
      or service in (
        'conversation_assigned',
        'conversation_closed',
        'resume_ai',
        'appointment_payment_confirmed',
        'handoff_requested',
        'manual_reply',
        'conversation_reset'
      )
      or ai_provider = 'conversation_reset'
      or handoff is true
    );

create or replace function public.magia_turn_control_evidence(p_tenant uuid, p_chat text, p_token uuid, p_outcome text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  q public.conversation_turn_queue%rowtype;
  e public.channel_events%rowtype;
  ids jsonb;
  claimed_uuids uuid[];
begin
  select * into q from public.conversation_turn_queue where tenant_id=p_tenant
    and channel_type='whatsapp' and chat_id=p_chat for update;
  if not found or p_token is null or q.token is distinct from p_token
    or jsonb_array_length(q.claimed)=0 or p_outcome is null or p_outcome not in ('done','cancelled') then return null; end if;

  -- Preserva a semântica exata de `c.id::text = m->>'event_id'` (UUID canônico em minúsculas) sem cast em c.id.
  if exists(
    select 1 from jsonb_array_elements(q.claimed) m
    where coalesce(m->>'event_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then return null; end if;

  -- Todos os IDs em q.claimed devem identificar o inbound original exatamente neste tenant/chat (usa PK channel_events_pkey).
  if exists(select 1 from jsonb_array_elements(q.claimed) m where not exists (
    select 1 from public.channel_events c where c.id=(m->>'event_id')::uuid
      and c.tenant_id=p_tenant and c.channel_type='whatsapp' and c.external_conversation_id=p_chat
      and c.external_message_id=m->>'id' and c.direction='inbound'
  )) then return null; end if;

  select array_agg(distinct (m->>'event_id')::uuid), jsonb_agg(m->>'event_id')
    into claimed_uuids, ids
  from jsonb_array_elements(q.claimed) m;

  perform c.id from public.channel_events c
    where c.id=any(claimed_uuids)
      and c.tenant_id=p_tenant and c.channel_type='whatsapp' and c.external_conversation_id=p_chat
    order by c.id for share of c;

  select * into e from public.channel_events c where c.tenant_id=p_tenant and c.channel_type='whatsapp'
    and c.external_conversation_id=p_chat and c.direction='outbound' and c.sender_type='system'
    and exists(select 1 from public.conversation_turn_control_origins o where o.event_id=c.id and o.tenant_id=p_tenant
      and o.event_snapshot=public.magia_control_event_projection(to_jsonb(c)))
    and c.service='conversation_closed'
    and ((c.raw_payload->>'command'='close_conversation' and nullif(c.raw_payload->>'closed_by','') is not null)
      or (c.ai_provider='sales_operator'
        and coalesce(c.raw_payload->>'operator_id','') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and exists(select 1 from public.tenant_members tm where tm.tenant_id=p_tenant
          and tm.user_id=(c.raw_payload->>'operator_id')::uuid and tm.status='active'
          and tm.role in ('owner','admin','manager','operator','agent'))))
    and (c.created_at>=q.claimed_at or c.id::text=q.boundary_id)
    and not exists(select 1 from public.channel_events i
      where i.id=any(claimed_uuids)
        and i.tenant_id=p_tenant and i.channel_type='whatsapp' and i.external_conversation_id=p_chat
        and i.created_at>c.created_at)
    order by c.created_at desc,c.id desc limit 1 for share;
  if found then return jsonb_build_object('kind','conversation_closed','event_id',e.id,'claimed_event_ids',ids); end if;

  -- Inspeciona o evento explícito de controle mais recente; repete o predicado do índice parcial
  -- `channel_events_turn_control_outbound_idx` para garantir Index Scan direto.
  select * into e from public.channel_events c where c.tenant_id=p_tenant and c.channel_type='whatsapp'
    and c.external_conversation_id=p_chat and c.direction='outbound'
    and (c.sender_type='human' or c.service in
      ('conversation_assigned','conversation_closed','resume_ai','appointment_payment_confirmed','handoff_requested','manual_reply','conversation_reset')
      or c.ai_provider='conversation_reset' or c.handoff is true)
    and (((c.sender_type='human' or c.service in ('conversation_assigned','conversation_closed','resume_ai','appointment_payment_confirmed','handoff_requested','manual_reply'))
      and exists(select 1 from public.conversation_turn_control_origins o where o.event_id=c.id and o.tenant_id=p_tenant
        and o.event_snapshot=public.magia_control_event_projection(to_jsonb(c))))
       or ((c.service='conversation_reset' or c.ai_provider='conversation_reset')
         and exists(select 1 from public.conversation_turn_delivery_attempts da where da.tenant_id=p_tenant
           and da.chat_id=p_chat and da.status='confirmed' and da.outbound_event_id=c.id
           and da.provider_message_id=c.external_message_id))
       or (c.handoff is true and exists(select 1 from public.conversation_turn_delivery_attempts da
         where da.tenant_id=p_tenant and da.chat_id=p_chat and da.session_id=q.boundary_id
           and da.status='confirmed' and da.outbound_event_id=c.id and da.provider_message_id=c.external_message_id)))
    order by c.created_at desc,c.id desc limit 1 for share;

  if found and (p_outcome='done' or e.created_at>=q.claimed_at)
    and exists(select 1 from public.conversation_turn_control_origins o where o.event_id=e.id and o.tenant_id=p_tenant
      and o.event_snapshot=public.magia_control_event_projection(to_jsonb(e)))
    -- Resposta manual com origem comprovada (operador no painel ou eco fromMe autenticado) é controle humano.
    and (e.sender_type='human' or e.service='manual_reply' or (e.sender_type='system' and e.service in ('conversation_assigned','handoff_requested')
      and ((e.raw_payload->>'command'='assign_conversation' and nullif(e.raw_payload->>'assigned_by','') is not null)
        or (e.ai_provider='sales_operator'
          and coalesce(e.raw_payload->>'operator_id','') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          and exists(select 1 from public.tenant_members tm where tm.tenant_id=p_tenant
            and tm.user_id=(e.raw_payload->>'operator_id')::uuid and tm.status='active'
            and tm.role in ('owner','admin','manager','operator','agent')))))) then
    return jsonb_build_object('kind','human_control','event_id',e.id,'claimed_event_ids',ids);
  end if;

  if e.id is not null and p_outcome='cancelled' and e.created_at>=q.claimed_at and e.ai_provider='sales_operator'
    and exists(select 1 from public.conversation_turn_control_origins o where o.event_id=e.id and o.tenant_id=p_tenant
      and o.event_snapshot=public.magia_control_event_projection(to_jsonb(e)))
    and coalesce(e.raw_payload->>'operator_id','') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists(select 1 from public.tenant_members tm where tm.tenant_id=p_tenant and tm.status='active'
      and tm.user_id=(e.raw_payload->>'operator_id')::uuid and tm.role in ('owner','admin','manager','operator','agent')) then
    return jsonb_build_object('kind','operator_control_changed','event_id',e.id,'claimed_event_ids',ids);
  end if;

  if e.id is not null and (p_outcome='done' or e.created_at>=q.claimed_at) and (
    (e.handoff is true and exists(select 1 from public.conversation_turn_delivery_attempts da
      where da.tenant_id=p_tenant and da.chat_id=p_chat and da.session_id=q.boundary_id
        and da.status='confirmed' and da.outbound_event_id=e.id and da.provider_message_id=e.external_message_id))
    or (e.service='appointment_payment_confirmed' and e.raw_payload->>'command'='confirm_payment_signal'
      and exists(select 1 from public.conversation_turn_control_origins o where o.event_id=e.id and o.tenant_id=p_tenant
        and o.event_snapshot=public.magia_control_event_projection(to_jsonb(e)))
      and nullif(e.raw_payload->>'confirmed_by','') is not null
      and coalesce(e.raw_payload->>'appointment_id','') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and exists(select 1 from public.appointments ap
        where ap.id=(e.raw_payload->>'appointment_id')::uuid and ap.tenant_id=p_tenant and ap.channel_type='whatsapp'
          and ap.external_conversation_id=p_chat and ap.status='confirmed'
          and ap.metadata->>'signal_confirmation_state'='sent' and ap.metadata->>'confirmation_message_id'=e.external_message_id))
  ) then return jsonb_build_object('kind','persisted_handoff','event_id',e.id,'claimed_event_ids',ids); end if;

  return jsonb_build_object('kind','unproven');
end $$;

create or replace function public.magia_turn_suppression_status(p_tenant uuid, p_chat text, p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  q public.conversation_turn_queue%rowtype;
  cfg jsonb;
  l public.sales_leads%rowtype;
  f public.conversation_turn_ingress_facts%rowtype;
  a public.conversation_turn_suppression_authorizations%rowtype;
  facts jsonb := '{}';
  candidates text[];
  claimed_msg_ids text[];
  excluded text;
  control_proof jsonb;
  latest_control public.channel_events%rowtype;
begin
  select * into q from public.conversation_turn_queue where tenant_id=p_tenant and channel_type='whatsapp' and chat_id=p_chat for update;
  if not found or p_token is null or q.token is distinct from p_token then raise exception 'STALE_SUPPRESSION_TURN'; end if;

  select settings into cfg from public.tenant_settings where tenant_id=p_tenant for share;
  if not found then raise exception 'TENANT_CONFIGURATION_MISSING'; end if;
  if cfg->>'ai_enabled'='false' then facts:=facts||jsonb_build_object('ai_disabled',jsonb_build_object('source','tenant_settings','enabled',false)); end if;

  select * into l from public.sales_leads where tenant_id=p_tenant and channel_type='whatsapp'
    and chat_id=p_chat and session_id=q.boundary_id for share;
  if found and l.ai_locked and cfg#>'{sales,stages}' ? l.stage_key
    and cfg#>>array['sales','stages',l.stage_key,'allow_ai'] is distinct from 'true' then
    facts:=facts||jsonb_build_object('lead_locked',jsonb_build_object('source','sales_leads+tenant_settings','lead_id',l.id,'revision',l.revision,'stage_key',l.stage_key));
  end if;

  -- Extrai os IDs das mensagens do lote para permitir Index Scan em `conversation_turn_ingress_facts`.
  select coalesce(array_agg(m->>'id') filter (where m->>'id' is not null), array[]::text[])
    into claimed_msg_ids
  from jsonb_array_elements(coalesce(q.claimed, '[]'::jsonb)) m;

  select x.* into f from public.conversation_turn_ingress_facts x join public.conversation_turn_ingress_sources s on s.id=x.source_id
    where x.tenant_id=p_tenant and x.chat_id=p_chat and x.instance_name=q.instance_name and s.enabled and not x.from_me
      and s.tenant_id=x.tenant_id and s.instance_name=x.instance_name
      and x.external_message_id=any(claimed_msg_ids)
    order by x.received_at desc,x.external_message_id desc limit 1 for share of x,s;
  if found then
    if f.owner_saved is true then facts:=facts||jsonb_build_object('owner_saved_contact',jsonb_build_object('source','authenticated_ingress','source_id',f.source_id,'message_id',f.external_message_id,'digest',f.body_sha256)); end if;
    if f.business_account is true then facts:=facts||jsonb_build_object('commercial_contact',jsonb_build_object('source','authenticated_ingress','source_id',f.source_id,'message_id',f.external_message_id,'digest',f.body_sha256)); end if;
  end if;

  if cfg->'contact_exclusion_enabled'='true'::jsonb or cfg->>'contact_exclusion_enabled'='true' then
    -- Alias @lid somente a partir do ingresso autenticado, nunca de raw_payload mutável.
    candidates:=public.magia_exclusion_phone_candidates(case when p_chat like '%@lid' then f.phone_jid else p_chat end);
    select phone into excluded from public.tenant_ai_excluded_contacts where tenant_id=p_tenant and phone=any(candidates) order by phone limit 1 for share;
    if found then facts:=facts||jsonb_build_object('contact_excluded',jsonb_build_object('source','tenant_ai_excluded_contacts','phone',excluded)); end if;
  end if;

  for a in select * from public.conversation_turn_suppression_authorizations where tenant_id=p_tenant
    and chat_id=p_chat and turn_token=p_token and claimed=q.claimed for share loop
    facts:=facts||jsonb_build_object(a.kind,jsonb_build_object('source','authenticated_operator','actor_id',a.actor_id,'created_at',a.created_at));
  end loop;

  control_proof:=public.magia_turn_control_evidence(p_tenant,p_chat,p_token,'done');

  -- Controle legado sem prova com até 7 dias mantém retenção (TURN_CONTROL_ORIGIN_REQUIRED);
  -- acima de 7 dias deixa de reter a conversa (decisão de produto, 2026-10-21).
  select c.* into latest_control from public.channel_events c
    where c.tenant_id=p_tenant and c.channel_type='whatsapp'
      and c.external_conversation_id=p_chat and c.direction='outbound'
      and (c.sender_type='human' or c.service in
        ('conversation_assigned','conversation_closed','resume_ai','appointment_payment_confirmed','handoff_requested','manual_reply','conversation_reset')
        or c.ai_provider='conversation_reset' or c.handoff is true)
    order by c.created_at desc,c.id desc limit 1 for share;
  if found and facts='{}'::jsonb
    and latest_control.created_at > clock_timestamp() - interval '7 days'
    and (latest_control.sender_type='human' or latest_control.service in
      ('conversation_assigned','handoff_requested','manual_reply') or latest_control.handoff is true)
    and not exists(select 1 from public.conversation_turn_control_origins o
      where o.event_id=latest_control.id and o.tenant_id=p_tenant
        and o.event_snapshot=public.magia_control_event_projection(to_jsonb(latest_control)))
    and not exists(select 1 from public.conversation_turn_delivery_attempts da
      where da.tenant_id=p_tenant and da.chat_id=p_chat and da.session_id=q.boundary_id
        and da.status='confirmed' and da.outbound_event_id=latest_control.id
        and da.provider_message_id=latest_control.external_message_id) then
    raise exception 'TURN_CONTROL_ORIGIN_REQUIRED';
  end if;

  if control_proof->>'kind' in ('human_control','persisted_handoff') then
    facts:=facts||jsonb_build_object('human_control',control_proof);
  elsif control_proof->>'kind'='conversation_closed' then
    facts:=facts||jsonb_build_object('conversation_closed',control_proof);
  end if;

  return jsonb_build_object('contract','noria_turn_lifecycle_v1','evidence',facts);
end $$;

revoke all on function public.magia_turn_control_evidence(uuid, text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.magia_turn_suppression_status(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.magia_turn_suppression_status(uuid, text, uuid) to service_role;

commit;

notify pgrst, 'reload schema';

-- =============================================================================
-- ROLLBACK (executar manualmente apenas se necessário reverter esta migração):
--
--   begin;
--   drop index if exists public.channel_events_turn_control_outbound_idx;
--   drop index if exists public.conversation_turn_delivery_attempts_tenant_chat_outbound_idx;
--   drop index if exists public.conversation_turn_ingress_facts_tenant_chat_msg_idx;
--   -- Restaurar as definições anteriores de public.magia_turn_control_evidence(uuid, text, uuid, text)
--   -- e public.magia_turn_suppression_status(uuid, text, uuid) a partir do backup de pg_get_functiondef
--   -- (ou de supabase/migrations_pending_review/turn_control_fromme_manual_reply_v1.sql), mantendo:
--   --   revoke all on function public.magia_turn_control_evidence(uuid, text, uuid, text) from public, anon, authenticated, service_role;
--   --   revoke all on function public.magia_turn_suppression_status(uuid, text, uuid) from public, anon, authenticated, service_role;
--   --   grant execute on function public.magia_turn_suppression_status(uuid, text, uuid) to service_role;
--   commit;
--   notify pgrst, 'reload schema';
-- =============================================================================
