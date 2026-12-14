-- Dashboard com filtro de período (14/12/2026): Hoje, 7 dias, 14 dias, 30 dias e desde sempre.
-- O painel só carrega os 1.000 eventos mais recentes do tenant (1,8 dia na NB Bronze, 3,3 dias na Joyería), então os
-- números de um período saem daqui. A função conta as conversas que COMEÇARAM no período e devolve, para elas:
--   * conversations: total (sem números comerciais);
--   * ai_handled: nunca passaram pela equipe (Atendido pela IA e o gráfico "Quem atende");
--   * ai_replied: a IA respondeu ao menos uma vez (etapa "Qualificação IA" do funil);
--   * qualified: lead qualificado, regra geral de todos os tenants: foi para "Aguardando humano", tem sinal para
--     verificar ou passou os dados de um pedido. Continua valendo depois que a equipe assume ou finaliza;
--   * scheduled: agendamento confirmado;
--   * first_response_avg_seconds/_samples: da primeira mensagem da cliente até a primeira resposta da IA (sem follow-up);
--   * hours (24 posições, fuso da empresa), series (por dia ou por hora) e first_started_at.
-- Os critérios seguem os do painel (kanban/cardRouting.js, kanban/kanbanRoles.js, contacts/contactCategory.js e
-- timeline/eventClassification.js). Mudou lá, muda aqui.
-- Desempenho: com período, só os eventos do período são lidos; a conversa que já tinha mensagem antes do início é
-- descartada por consulta ao índice (tenant_slug, channel_type, external_conversation_id, created_at). "Desde sempre"
-- lê o histórico inteiro do tenant. Medido na produção em 14/12 (NB Bronze, 37 mil eventos): 30 dias em 1,1 s e desde
-- sempre em 1,6 s.
-- Acesso: SECURITY DEFINER com a conferência feita uma vez, no início (membro ativo do tenant, mesmo critério da
-- política tenant_channel_events_read e de magia_schedule_authorize). Com SECURITY INVOKER, a RLS era avaliada evento
-- por evento (2,3 s para 30 dias da NB Bronze). A leitura fica presa ao tenant conferido (slug e tenant_id).
-- Rollback: drop function public.dashboard_period_metrics(text, timestamptz, text, text);
-- Aplicada na produção em 14/12/2026 (versão 20261214173011), conferida com membros reais das 7 empresas ativas.

create or replace function public.dashboard_period_metrics(
  p_tenant_slug text,
  p_since timestamptz default null,
  p_time_zone text default 'America/Sao_Paulo',
  p_bucket text default 'day'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant_id uuid;
  v_time_zone text := coalesce(nullif(p_time_zone, ''), 'America/Sao_Paulo');
  v_result jsonb;
begin
  select t.id into v_tenant_id
  from public.tenants t
  join public.tenant_members m on m.tenant_id = t.id
  where t.slug = p_tenant_slug and m.user_id = auth.uid() and m.status = 'active'
  limit 1;
  if v_tenant_id is null then
    raise exception 'Dashboard access denied' using errcode = '42501';
  end if;

  -- O fuso vem do navegador. Se o banco não o conhece, vale o de São Paulo, em vez de o painel ficar sem números.
  begin
    perform now() at time zone v_time_zone;
  exception when invalid_parameter_value then
    v_time_zone := 'America/Sao_Paulo';
  end;

  -- Cada evento é lido uma vez: o JSON é aberto uma vez (jsonb_to_record) e o CTE é materializado, para que as
  -- colunas derivadas não sejam recalculadas a cada uso.
  with scoped as materialized (
    select e.channel_type, e.external_conversation_id, e.created_at,
      coalesce(e.direction, '') as direction, coalesce(e.sender_type, '') as sender_type,
      coalesce(e.service, '') as service, coalesce(e.ai_provider, '') as ai_provider,
      coalesce(e.handoff, false) as handoff,
      -- normalizeKey do painel: sem acento, minúsculas, separador "_".
      trim(both '_' from regexp_replace(lower(translate(coalesce(e.stage, ''),
        'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')),
        '[^a-z0-9]+', '_', 'g')) as stage_key,
      case when p.kanban_transition ->> 'to_column' is null then ''
        else trim(both '_' from regexp_replace(lower(p.kanban_transition ->> 'to_column'), '[^a-z0-9]+', '_', 'g'))
      end as target_key,
      -- Valor "verdadeiro" no sentido do painel (Boolean(valor) no JavaScript).
      coalesce(p.payment_signal, 'null') not in ('null', 'false', '0', '""') as payment_signal,
      coalesce(p.assignee, 'null') not in ('null', 'false', '0', '""') as assigned,
      coalesce(p.internal_actions -> 'ready_to_schedule', 'null') not in ('null', 'false', '0', '""')
        or coalesce(p.internal_actions -> 'complaint_handoff', 'null') not in ('null', 'false', '0', '""') as handoff_action,
      coalesce(p.contact_category, '') = 'commercial' as commercial_tag
    from public.channel_events e
    cross join lateral jsonb_to_record(case when jsonb_typeof(e.raw_payload) = 'object' then e.raw_payload else '{}'::jsonb end)
      as p(event_type text, kanban_transition jsonb, payment_signal jsonb, assignee jsonb, internal_actions jsonb, contact_category text)
    where e.tenant_slug = p_tenant_slug
      and (e.tenant_id is null or e.tenant_id = v_tenant_id)
      and e.external_conversation_id is not null
      and (p_since is null or e.created_at >= p_since)
      -- Eventos internos do quadro e tentativas técnicas não são mensagens da conversa (isInternalOperationalEvent).
      and coalesce(e.service, '') not in ('noria_pipeline_pin', 'kanban_move', 'specialist_notice_attempt', 'retail_product_photo_attempt')
      and coalesce(e.ai_provider, '') <> 'kanban_action'
      and coalesce(p.event_type, '') <> 'kanban_stage_changed'
  ),
  -- Com período, a conversa só conta se começou nele. O primeiro evento de cada conversa sai do índice
  -- (tenant_slug, channel_type, external_conversation_id, created_at) em ordem, lendo uma linha por conversa.
  started_before as (
    select s.channel_type, s.external_conversation_id
    from (select distinct channel_type, external_conversation_id from scoped) s
    where p_since is not null and (
      select o.created_at from public.channel_events o
      where o.tenant_slug = p_tenant_slug
        and (o.tenant_id is null or o.tenant_id = v_tenant_id)
        and o.channel_type = s.channel_type
        and o.external_conversation_id = s.external_conversation_id
        and coalesce(o.service, '') not in ('noria_pipeline_pin', 'kanban_move', 'specialist_notice_attempt', 'retail_product_photo_attempt')
        and coalesce(o.ai_provider, '') <> 'kanban_action'
        and coalesce(o.raw_payload ->> 'event_type', '') <> 'kanban_stage_changed'
      order by o.created_at
      limit 1) < p_since
  ),
  classified as (
    select ev.channel_type, ev.external_conversation_id, ev.created_at,
      ev.direction = 'inbound' and ev.sender_type = 'contact' as customer_message,
      ev.direction = 'outbound' and ev.sender_type = 'assistant' as ai_message,
      -- Primeira resposta da IA: follow-up automático não é resposta.
      ev.direction = 'outbound' and ev.sender_type = 'assistant' and ev.service <> 'follow_up'
        and ev.ai_provider <> 'gemini_follow_up' as ai_reply,
      -- Erro técnico e aviso ao especialista (technicalEventPresentation) e contato ignorado não qualificam.
      (ev.sender_type = 'system' and (ev.service = 'technical_error' or ev.ai_provider in ('core_error', 'core_operator_review')))
        or (ev.service = 'specialist_notice' and ev.sender_type = 'system' and ev.ai_provider = 'retail_specialist_notice')
        or ev.service = 'contact_excluded' or ev.ai_provider = 'contact_exclusion' as never_qualifies,
      -- Sinal para verificar (isPaymentReviewEvent).
      ev.stage_key in ('verificar_sinal', 'sinal_pago', 'pagamento_sinal', 'pagamento_reportado', 'sinal_informado')
        or ev.stage_key like '%sinal_informado%'
        or ev.service = 'pagamento_sinal' or ev.ai_provider = 'payment_signal' or ev.payment_signal as payment_review,
      -- Dados do pedido coletados.
      ev.service in ('agendamento_pendente', 'appointment_request_confirmed', 'appointment_deposit_requested', 'appointment_payment_confirmed')
        or ev.stage_key in ('aguardando_confirmacao', 'aguardando_sinal', 'agendamento_confirmado') as data_collected,
      -- Foi para "Aguardando humano" (humanKanbanStage); a conversa puxada pela equipe (human_lock) não conta.
      ev.ai_provider <> 'human_lock' and case
        when ev.target_key in ('aguardando_humano', 'aguardando_atendimento', 'aguardando_atendimento_humano', 'aguardando') then true
        when ev.target_key in ('com_humano', 'em_atendimento_humano', 'conversa_com_humano', 'conversas_com_humano',
          'designado_humano', 'conversas_humanos', 'sales_human') then false
        when ev.sender_type = 'agent' or ev.service in ('manual_reply', 'conversation_assigned') or ev.assigned then false
        else ev.handoff or ev.handoff_action or ev.service = 'handoff_requested' or ev.stage_key like '%human%'
      end as waiting_human,
      -- Passou pela equipe: transferência, atendente, conversa puxada ou contato ignorado.
      ev.handoff or (ev.direction = 'outbound' and ev.sender_type in ('agent', 'human', 'operator', 'atendente'))
        or ev.service in ('manual_reply', 'conversation_assigned', 'atendimento_humano', 'handoff_requested', 'contact_excluded')
        or ev.ai_provider in ('human_lock', 'contact_exclusion') or ev.stage_key like '%human%' as human,
      ev.stage_key like '%agendamento_confirmado%'
        or ev.service in ('appointment_request_confirmed', 'appointment_payment_confirmed') as scheduled,
      -- Número comercial (isCommercialContact) marcado pelo CORE; o telefone fixo é filtrado no cohort.
      ev.service = 'non_customer' or ev.ai_provider = 'non_customer_suppression' or ev.commercial_tag as commercial
    from scoped ev
    where not exists (select 1 from started_before b
      where b.channel_type = ev.channel_type and b.external_conversation_id = ev.external_conversation_id)
  ),
  conversations as (
    select c.channel_type, c.external_conversation_id,
      min(c.created_at) as started_at,
      bool_or(c.commercial) as commercial,
      bool_or(c.human) as human,
      bool_or(c.ai_message) as ai_replied,
      bool_or(not c.never_qualifies and (c.payment_review or c.data_collected or c.waiting_human)) as qualified,
      bool_or(c.scheduled) as scheduled,
      min(c.created_at) filter (where c.customer_message) as first_inbound_at
    from classified c
    group by c.channel_type, c.external_conversation_id
  ),
  replies as (
    select c.channel_type, c.external_conversation_id, min(c.created_at) as first_ai_reply_at
    from classified c
    join conversations v on v.channel_type = c.channel_type and v.external_conversation_id = c.external_conversation_id
    where c.ai_reply and c.created_at >= v.first_inbound_at
    group by c.channel_type, c.external_conversation_id
  ),
  cohort as (
    select c.*,
      c.started_at at time zone v_time_zone as local_start,
      extract(epoch from r.first_ai_reply_at - c.first_inbound_at) as response_seconds
    from conversations c
    left join replies r on r.channel_type = c.channel_type and r.external_conversation_id = c.external_conversation_id
    cross join lateral (
      select regexp_replace(split_part(split_part(c.external_conversation_id, '@', 1), ':', 1), '\D', '', 'g') as digits
    ) phone
    where not c.commercial
      -- Telefone fixo brasileiro (resolveContactCategory): 55 + DDD + 8 dígitos começando em 2 a 5.
      and not (c.external_conversation_id not like '%@lid' and (
        (phone.digits like '55%' and length(phone.digits) = 12 and substr(phone.digits, 5, 1) in ('2', '3', '4', '5'))
        or (length(phone.digits) = 10 and substr(phone.digits, 3, 1) in ('2', '3', '4', '5'))))
  ),
  buckets as (
    select to_char(local_start, case when p_bucket = 'hour' then 'YYYY-MM-DD"T"HH24' else 'YYYY-MM-DD' end) as bucket,
      count(*) as conversations,
      count(*) filter (where not human) as ai_handled,
      count(*) filter (where qualified) as qualified,
      coalesce(round(sum(response_seconds)), 0) as response_total,
      count(response_seconds) as response_samples
    from cohort
    group by 1
  ),
  hours as (
    select extract(hour from local_start)::int as hour, count(*) as conversations from cohort group by 1
  )
  select jsonb_build_object(
    'conversations', (select count(*) from cohort),
    'ai_handled', (select count(*) from cohort where not human),
    'ai_replied', (select count(*) from cohort where ai_replied),
    'qualified', (select count(*) from cohort where qualified),
    'scheduled', (select count(*) from cohort where scheduled),
    'first_response_avg_seconds', (select round(avg(response_seconds))::int from cohort),
    'first_response_samples', (select count(response_seconds) from cohort),
    'first_started_at', (select min(started_at) from cohort),
    'hours', (select jsonb_agg(coalesce(h.conversations, 0) order by g.hour)
      from generate_series(0, 23) as g(hour) left join hours h on h.hour = g.hour),
    'series', coalesce((select jsonb_agg(jsonb_build_object('bucket', b.bucket, 'conversations', b.conversations,
      'ai_handled', b.ai_handled, 'qualified', b.qualified, 'response_total', b.response_total,
      'response_samples', b.response_samples) order by b.bucket) from buckets b), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.dashboard_period_metrics(text, timestamptz, text, text) from public, anon;
grant execute on function public.dashboard_period_metrics(text, timestamptz, text, text) to authenticated;
