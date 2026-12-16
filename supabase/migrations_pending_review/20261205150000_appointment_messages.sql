-- APLICADA em produção em 16/12/2026 (versão 20261216182629), autorizada pelo responsável.
-- Registro: docs/operations/correcoes/publicacao_motor_roteador_2026-12-16.md.
-- Mensagens automáticas ligadas a agendamentos: pós-atendimento (aftercare) e lembrete antes do horário (reminder).
-- Plano: docs/operations/plano_mensagens_agendamento_2026-12-05.md.
-- Rollback: 20261205150000_appointment_messages_rollback.sql.
--
-- O prazo de cada mensagem sai do próprio agendamento, a cada rodada do despachante (nó "Processar Mensagens de
-- Agendamento" do roteador, no gatilho de 1 minuto dos follow-ups). Nada é agendado com antecedência: cancelar,
-- marcar falta ou remarcar vale sozinho, e mensagem vencida não sai.
--
-- appointment_message_jobs é o livro de envios: chave única (agendamento, tipo, horário). A reserva insere com
-- "on conflict do nothing" e só devolve o que inseriu, então duas execuções simultâneas não enviam duas vezes.
-- Lease vencido vira 'uncertain' e nunca é reenviado (mesma regra dos follow-ups).
--
-- Configuração por tenant (tenant_settings.settings.appointment_messages), desligada se ausente:
--   voice:     quem escreve e o tom; sem ela, vale settings.tone.
--   aftercare: enabled, objective, facts, max_chars, questions, delay_minutes (1440), send_window_minutes (720),
--              anchor ('end' | 'start'; 'end'), statuses (["completed", "done"]: "Compareceu" ou encerrado como concluído).
--   reminder:  enabled, objective, facts, max_chars, questions, lead_minutes (1440), min_lead_minutes (120),
--              statuses (["confirmed", "scheduled"]). Sai entre lead e min_lead antes do horário. Não sai quando a
--              aprovação (metadata.confirmed_at; sem ela, a criação) foi depois do início da janela: a confirmação com
--              dia e hora acabou de chegar à cliente.
--   facts:     lista de textos; um item pode ser { text, if_active_for_service: { serviço: item } } (external_id do
--              catálogo): o despachante só o entrega ao Gemini quando um serviço do agendamento leva a um item ativo.
-- Não há texto pronto: o despachante pede ao Gemini, com o modelo do atendimento do tenant (settings.ai_model, senão o
-- primeiro agente Gemini em ai_agents), uma mensagem que cumpra o objetivo só com os fatos dados, e audita antes de enviar.
-- Falha do Gemini ou auditoria reprovada: a linha vai para 'retry' e volta depois de 10, 20, 40 e 80 minutos; a quinta
-- falha, ou o fim da janela, encerra como 'failed' com o motivo. Não há frase de reserva.
-- Horário de silêncio: o mesmo dos follow-ups (settings.follow_up_quiet_hours; padrão 21:00-06:00 no fuso do tenant).
-- Quem está em broadcast_opt_outs não recebe o pós-atendimento (leva o convite de manutenção); o lembrete é
-- transacional e sai normalmente.
-- Custo com tudo desligado: a reserva lê só tenant_settings e volta vazia, sem ler appointments.
-- Reaplicável (if not exists / create or replace). Não altera tabelas, funções ou gatilhos existentes.

begin;

create table if not exists public.appointment_message_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  kind text not null check (kind in ('aftercare', 'reminder')),
  -- starts_at do agendamento no momento da reserva: remarcar gera outro horário, e a conferência recusa o antigo.
  slot_at timestamptz not null,
  status text not null default 'processing'
    check (status in ('processing', 'retry', 'sent', 'cancelled', 'failed', 'uncertain')),
  -- Reservas feitas para esta linha (a primeira conta 1); retry_at é quando a próxima tentativa pode sair.
  attempts integer not null default 1 check (attempts >= 1),
  retry_at timestamptz,
  lease_token uuid,
  locked_until timestamptz,
  sent_event_id uuid references public.channel_events(id) on delete set null,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (appointment_id, kind, slot_at)
);
create index if not exists appointment_message_jobs_processing_idx
  on public.appointment_message_jobs (locked_until) where status = 'processing';
create index if not exists appointment_message_jobs_retry_idx
  on public.appointment_message_jobs (retry_at) where status = 'retry';
create index if not exists appointment_message_jobs_tenant_idx
  on public.appointment_message_jobs (tenant_id, created_at desc);

alter table public.appointment_message_jobs enable row level security;
revoke all on public.appointment_message_jobs from public, anon, authenticated;
grant all on public.appointment_message_jobs to service_role;

-- Mesma regra do despachante de follow-ups: HH:MM válidos em follow_up_quiet_hours, senão 21:00-06:00;
-- início igual ao fim desliga o silêncio; fuso inválido ou ausente vale America/Sao_Paulo.
create or replace function public.magia_quiet_hours_active(p_settings jsonb, p_timezone text, p_now timestamptz)
returns boolean
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_config jsonb := case when jsonb_typeof(p_settings) = 'object' then p_settings->'follow_up_quiet_hours' end;
  v_clock constant text := '^([01][0-9]|2[0-3]):[0-5][0-9]$';
  v_start integer := 21 * 60;
  v_end integer := 6 * 60;
  v_local timestamp;
  v_minute integer;
begin
  if jsonb_typeof(v_config) = 'object'
    and coalesce(v_config->>'start', '') ~ v_clock and coalesce(v_config->>'end', '') ~ v_clock then
    v_start := split_part(v_config->>'start', ':', 1)::integer * 60 + split_part(v_config->>'start', ':', 2)::integer;
    v_end := split_part(v_config->>'end', ':', 1)::integer * 60 + split_part(v_config->>'end', ':', 2)::integer;
  end if;
  if v_start = v_end then return false; end if;
  begin
    v_local := p_now at time zone coalesce(nullif(btrim(p_timezone), ''), 'America/Sao_Paulo');
  exception when others then
    v_local := p_now at time zone 'America/Sao_Paulo';
  end;
  v_minute := extract(hour from v_local)::integer * 60 + extract(minute from v_local)::integer;
  if v_start < v_end then return v_minute >= v_start and v_minute < v_end; end if;
  return v_minute >= v_start or v_minute < v_end;
end $$;

-- Minutos configurados: inteiro de 1 a 10080 (7 dias); qualquer outro valor usa o padrão.
create or replace function public.magia_appointment_message_minutes(p_value jsonb, p_default integer)
returns integer
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare v_number numeric;
begin
  if jsonb_typeof(p_value) is distinct from 'number' then return p_default; end if;
  v_number := (p_value #>> '{}')::numeric;
  if v_number <> trunc(v_number) or v_number < 1 or v_number > 10080 then return p_default; end if;
  return v_number::integer;
end $$;

-- Regra única de elegibilidade, usada pela reserva, pela conferência antes do envio e pela reavaliação das novas
-- tentativas. Devolve null quando a mensagem pode sair agora; senão, o motivo: 'not_due' (ainda não venceu) e 'expired'
-- (a janela acabou) separam a espera do fim do prazo.
create or replace function public.magia_appointment_message_blocker(
  p_kind text,
  p_settings jsonb,
  p_timezone text,
  p_appointment public.appointments,
  p_now timestamptz
) returns text
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_config jsonb := case when jsonb_typeof(p_settings) = 'object' and jsonb_typeof(p_settings->'appointment_messages') = 'object'
    then p_settings->'appointment_messages'->p_kind end;
  v_statuses text[];
  v_anchor timestamptz;
  v_due timestamptz;
  v_lead integer;
  v_min_lead integer;
  v_approved_at timestamptz;
begin
  if p_kind is null or p_kind not in ('aftercare', 'reminder') or jsonb_typeof(v_config) is distinct from 'object'
    or v_config->'enabled' is distinct from 'true'::jsonb then
    return 'disabled';
  end if;
  if p_appointment.id is null or p_appointment.starts_at is null then return 'not_eligible'; end if;
  if coalesce(p_appointment.channel_type, '') <> 'whatsapp'
    or nullif(btrim(coalesce(p_appointment.external_conversation_id, '')), '') is null then
    return 'no_whatsapp';
  end if;

  v_statuses := case when jsonb_typeof(v_config->'statuses') = 'array'
    then array(select lower(btrim(value)) from jsonb_array_elements_text(v_config->'statuses'))
    when p_kind = 'aftercare' then array['completed', 'done']
    else array['confirmed', 'scheduled'] end;
  if not (lower(btrim(coalesce(p_appointment.status, ''))) = any(v_statuses)) then return 'not_eligible'; end if;

  if p_kind = 'aftercare' then
    -- Fim do atendimento; sem fim válido, o início.
    v_anchor := case when v_config->>'anchor' = 'start' or p_appointment.ends_at is null
        or p_appointment.ends_at < p_appointment.starts_at
      then p_appointment.starts_at else p_appointment.ends_at end;
    v_due := v_anchor + make_interval(mins => public.magia_appointment_message_minutes(v_config->'delay_minutes', 1440));
    if p_now < v_due then return 'not_due'; end if;
    if p_now >= v_due + make_interval(mins => public.magia_appointment_message_minutes(v_config->'send_window_minutes', 720)) then
      return 'expired';
    end if;
    -- O pós-atendimento leva o convite de manutenção: respeita quem pediu para não receber divulgação.
    if exists (
      select 1 from public.broadcast_opt_outs o
      where o.tenant_id = p_appointment.tenant_id
        and o.channel_type = p_appointment.channel_type
        and o.contact_key = public.broadcast_contact_key(p_appointment.external_conversation_id)
    ) then
      return 'opted_out';
    end if;
  else
    v_lead := public.magia_appointment_message_minutes(v_config->'lead_minutes', 1440);
    v_min_lead := public.magia_appointment_message_minutes(v_config->'min_lead_minutes', 120);
    -- Janela vazia é configuração inválida: vale como desligado.
    if v_min_lead >= v_lead then return 'disabled'; end if;
    if p_now < p_appointment.starts_at - make_interval(mins => v_lead) then return 'not_due'; end if;
    if p_now > p_appointment.starts_at - make_interval(mins => v_min_lead) then return 'expired'; end if;
    begin
      v_approved_at := coalesce((p_appointment.metadata->>'confirmed_at')::timestamptz, p_appointment.created_at);
    exception when others then
      v_approved_at := p_appointment.created_at;
    end;
    -- Aprovado já dentro da janela: a confirmação, com dia e hora, acabou de chegar à cliente.
    if v_approved_at > p_appointment.starts_at - make_interval(mins => v_lead) then return 'not_due'; end if;
  end if;

  if public.magia_quiet_hours_active(p_settings, p_timezone, p_now) then return 'quiet_hours'; end if;
  return null;
end $$;

-- Contexto fechado que vai ao Gemini: objetivo, fatos e limites do tipo, a voz e o modelo do atendimento do tenant.
-- O modelo segue a regra do motor do salão: settings.ai_model, senão o primeiro agente Gemini do tenant. O prompt
-- completo do tenant não entra: a mensagem só pode usar o que a configuração autorizou.
create or replace function public.magia_appointment_message_context(p_tenant uuid, p_kind text, p_settings jsonb, p_attempt integer)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'objective', nullif(btrim(coalesce(m.config->>'objective', '')), ''),
    'facts', case when jsonb_typeof(m.config->'facts') = 'array' then m.config->'facts' else '[]'::jsonb end,
    'max_chars', m.config->'max_chars',
    'questions', m.config->'questions',
    'voice', coalesce(nullif(btrim(coalesce(m.messages->>'voice', '')), ''), nullif(btrim(coalesce(p_settings->>'tone', '')), '')),
    'ai_model', coalesce(nullif(btrim(coalesce(p_settings->>'ai_model', '')), ''),
      (select nullif(btrim(g.model), '') from public.ai_agents g
       where g.tenant_id = p_tenant and g.provider = 'gemini' order by g.created_at limit 1)),
    'gemini_daily_limit', p_settings->'gemini_daily_limit',
    'attempt', p_attempt)
  from (select p_settings->'appointment_messages' as messages, p_settings->'appointment_messages'->p_kind as config) m
$$;

-- Reserva as mensagens no prazo: até p_limit (no máximo 50) envios novos e outras tantas novas tentativas por rodada.
-- Antes, encerra como incerto o que ficou preso em envio e reavalia cada nova tentativa contra o agendamento atual.
create or replace function public.magia_claim_appointment_messages(p_limit integer default 20)
returns table (
  job_id uuid, lease_token uuid, kind text, tenant_id uuid, tenant_slug text, appointment_id uuid, slot_at timestamptz,
  external_conversation_id text, contact_name text, title text, starts_at timestamptz, ends_at timestamptz,
  services jsonb, timezone text, message_context jsonb
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_now timestamptz := now();
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'APPOINTMENT_MESSAGE_ACCESS_DENIED'; end if;

  update public.appointment_message_jobs
  set status = 'uncertain', error = 'lease_expired', lease_token = null, locked_until = null, updated_at = v_now
  where status = 'processing' and locked_until <= v_now;

  -- Nova tentativa que não vale mais: a janela acabou (failed, com o último motivo) ou o agendamento mudou, foi
  -- desmarcado ou a mensagem foi desligada (cancelled). Ainda não venceu ou horário de silêncio: continua esperando.
  update public.appointment_message_jobs j
  set status = case when r.reason = 'expired' then 'failed' else 'cancelled' end,
      error = left(case when r.reason = 'expired' then 'window_expired:' || coalesce(j.error, '') else r.reason end, 500),
      retry_at = null, updated_at = v_now
  from (
    select w.id as retry_id,
      case when a.id is null then 'appointment_missing'
        when t.deleted_at is not null then 'disabled'
        when a.starts_at is distinct from w.slot_at then 'rescheduled'
        else public.magia_appointment_message_blocker(w.kind, s.settings,
          coalesce(nullif(btrim(s.timezone), ''), nullif(btrim(s.settings->>'timezone'), ''), 'America/Sao_Paulo'), a, v_now)
      end as reason
    from public.appointment_message_jobs w
    join public.tenants t on t.id = w.tenant_id
    left join public.tenant_settings s on s.tenant_id = w.tenant_id
    left join public.appointments a on a.id = w.appointment_id and a.tenant_id = w.tenant_id
    where w.status = 'retry'
  ) r
  where j.id = r.retry_id and j.status = 'retry' and r.reason is not null and r.reason not in ('not_due', 'quiet_hours');

  return query
  with config as (
    select s.tenant_id as config_tenant, t.slug as config_slug, s.settings as config_settings, k.kind as config_kind,
      coalesce(nullif(btrim(s.timezone), ''), nullif(btrim(s.settings->>'timezone'), ''), 'America/Sao_Paulo') as config_tz
    from public.tenant_settings s
    join public.tenants t on t.id = s.tenant_id and t.deleted_at is null
    cross join (values ('aftercare'::text), ('reminder'::text)) as k(kind)
    where s.settings->'appointment_messages'->k.kind->'enabled' = 'true'::jsonb
  ), awake as (
    select * from config c where not public.magia_quiet_hours_active(c.config_settings, c.config_tz, v_now)
  ), retry_due as (
    -- Novas tentativas cuja espera passou e que continuam no prazo, no mesmo horário reservado.
    select c.config_kind, c.config_slug, c.config_tz, c.config_settings, w.id as retry_job,
      a.id as appt_id, a.tenant_id as appt_tenant, a.starts_at as appt_starts, a.ends_at as appt_ends,
      a.external_conversation_id as appt_chat, a.contact_name as appt_contact, a.title as appt_title, a.metadata as appt_metadata
    from public.appointment_message_jobs w
    join awake c on c.config_tenant = w.tenant_id and c.config_kind = w.kind
    join public.appointments a on a.id = w.appointment_id and a.tenant_id = w.tenant_id and a.starts_at = w.slot_at
    where w.status = 'retry' and w.retry_at <= v_now
      and public.magia_appointment_message_blocker(c.config_kind, c.config_settings, c.config_tz, a, v_now) is null
    order by w.retry_at
    limit v_limit
  ), reclaimed as (
    -- status = 'retry' de novo no update: de duas rodadas simultâneas, só uma leva a linha.
    update public.appointment_message_jobs j
    set status = 'processing', lease_token = gen_random_uuid(), locked_until = v_now + interval '5 minutes',
        attempts = j.attempts + 1, retry_at = null, updated_at = v_now
    from retry_due r
    where j.id = r.retry_job and j.status = 'retry'
    returning j.id as got_id, j.lease_token as got_lease, j.kind as got_kind, j.appointment_id as got_appointment,
      j.attempts as got_attempts
  ), due as (
    select c.config_kind, c.config_slug, c.config_tz, c.config_settings, null::uuid as retry_job,
      a.id as appt_id, a.tenant_id as appt_tenant, a.starts_at as appt_starts, a.ends_at as appt_ends,
      a.external_conversation_id as appt_chat, a.contact_name as appt_contact, a.title as appt_title, a.metadata as appt_metadata
    from awake c
    join public.appointments a on a.tenant_id = c.config_tenant
      -- Limites folgados para usar o índice (tenant_id, starts_at): prazo e janela vão a no máximo 7 dias cada.
      and a.starts_at >= v_now - interval '15 days' and a.starts_at <= v_now + interval '8 days'
    where public.magia_appointment_message_blocker(c.config_kind, c.config_settings, c.config_tz, a, v_now) is null
      and not exists (
        select 1 from public.appointment_message_jobs j
        where j.appointment_id = a.id and j.kind = c.config_kind and j.slot_at = a.starts_at
      )
    order by a.starts_at
    limit v_limit
  ), claimed as (
    insert into public.appointment_message_jobs as j (tenant_id, appointment_id, kind, slot_at, status, lease_token, locked_until)
    select d.appt_tenant, d.appt_id, d.config_kind, d.appt_starts, 'processing', gen_random_uuid(), v_now + interval '5 minutes'
    from due d
    on conflict (appointment_id, kind, slot_at) do nothing
    returning j.id as got_id, j.lease_token as got_lease, j.kind as got_kind, j.appointment_id as got_appointment,
      j.attempts as got_attempts
  ), got as (
    select * from reclaimed union all select * from claimed
  ), candidates as (
    select * from retry_due union all select * from due
  )
  select g.got_id, g.got_lease, g.got_kind, d.appt_tenant, d.config_slug, d.appt_id, d.appt_starts,
    d.appt_chat, d.appt_contact, d.appt_title, d.appt_starts, d.appt_ends,
    case when jsonb_typeof(d.appt_metadata->'services') = 'array' then d.appt_metadata->'services' else '[]'::jsonb end,
    d.config_tz, public.magia_appointment_message_context(d.appt_tenant, d.config_kind, d.config_settings, g.got_attempts)
  from got g
  join candidates d on d.appt_id = g.got_appointment and d.config_kind = g.got_kind
  order by d.appt_starts;
end $$;

-- Conferência logo antes do envio, com a mesma regra da reserva e o horário reservado.
create or replace function public.magia_check_appointment_message(p_job uuid, p_lease uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job public.appointment_message_jobs%rowtype;
  v_appointment public.appointments%rowtype;
  v_settings jsonb;
  v_timezone text;
  v_reason text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'APPOINTMENT_MESSAGE_ACCESS_DENIED'; end if;
  select * into v_job from public.appointment_message_jobs
  where id = p_job and lease_token = p_lease and status = 'processing' and locked_until > now();
  if not found then return jsonb_build_object('ok', false, 'reason', 'lease_lost'); end if;

  select * into v_appointment from public.appointments where id = v_job.appointment_id and tenant_id = v_job.tenant_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'appointment_missing'); end if;
  if v_appointment.starts_at is distinct from v_job.slot_at then return jsonb_build_object('ok', false, 'reason', 'rescheduled'); end if;

  select s.settings, coalesce(nullif(btrim(s.timezone), ''), nullif(btrim(s.settings->>'timezone'), ''), 'America/Sao_Paulo')
  into v_settings, v_timezone
  from public.tenant_settings s where s.tenant_id = v_job.tenant_id;
  v_reason := public.magia_appointment_message_blocker(v_job.kind, v_settings, v_timezone, v_appointment, now());
  if v_reason is not null then return jsonb_build_object('ok', false, 'reason', v_reason); end if;
  return jsonb_build_object('ok', true);
end $$;

-- Encerra a reserva: sent, cancelled, failed ou uncertain. Só com o lease vigente.
create or replace function public.magia_finish_appointment_message(
  p_job uuid, p_lease uuid, p_status text, p_event uuid default null, p_error text default null
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'APPOINTMENT_MESSAGE_ACCESS_DENIED'; end if;
  if p_status is null or p_status not in ('sent', 'cancelled', 'failed', 'uncertain') then
    raise exception 'APPOINTMENT_MESSAGE_FINISH_DENIED';
  end if;
  update public.appointment_message_jobs
  set status = p_status, sent_event_id = p_event, error = left(coalesce(p_error, ''), 500),
      lease_token = null, locked_until = null, updated_at = now()
  where id = p_job and status = 'processing' and lease_token = p_lease;
  return found;
end $$;

-- Falha do Gemini ou auditoria reprovada, sem envio: a linha espera 10, 20, 40 e 80 minutos e volta a ser reservada.
-- A quinta falha encerra como 'failed', com o motivo, o que limita o custo de um problema persistente. Não há frase de
-- reserva. Só com o lease vigente.
create or replace function public.magia_retry_appointment_message(p_job uuid, p_lease uuid, p_error text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_attempts integer;
  v_error text := left(coalesce(nullif(btrim(p_error), ''), 'unknown'), 400);
  v_retry_at timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'APPOINTMENT_MESSAGE_ACCESS_DENIED'; end if;
  select attempts into v_attempts from public.appointment_message_jobs
  where id = p_job and status = 'processing' and lease_token = p_lease
  for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'lease_lost'); end if;
  if v_attempts >= 5 then
    update public.appointment_message_jobs
    set status = 'failed', error = left('attempts_exhausted:' || v_error, 500), retry_at = null,
        lease_token = null, locked_until = null, updated_at = now()
    where id = p_job;
    return jsonb_build_object('ok', true, 'status', 'failed');
  end if;
  v_retry_at := now() + make_interval(mins => 10 * (2 ^ (v_attempts - 1))::integer);
  update public.appointment_message_jobs
  set status = 'retry', retry_at = v_retry_at, error = v_error, lease_token = null, locked_until = null, updated_at = now()
  where id = p_job;
  return jsonb_build_object('ok', true, 'status', 'retry', 'retry_at', v_retry_at);
end $$;

-- Devolve a reserva sem envio (o silêncio começou entre a reserva e o envio). A primeira tentativa volta à fila; uma
-- nova tentativa volta à espera, já vencida, sem contar esta reserva e com o motivo anterior.
create or replace function public.magia_release_appointment_message(p_job uuid, p_lease uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'APPOINTMENT_MESSAGE_ACCESS_DENIED'; end if;
  delete from public.appointment_message_jobs
  where id = p_job and status = 'processing' and lease_token = p_lease and attempts = 1;
  if found then return true; end if;
  update public.appointment_message_jobs
  set status = 'retry', retry_at = now(), attempts = attempts - 1, lease_token = null, locked_until = null, updated_at = now()
  where id = p_job and status = 'processing' and lease_token = p_lease;
  return found;
end $$;

revoke all on function public.magia_quiet_hours_active(jsonb, text, timestamptz),
  public.magia_appointment_message_minutes(jsonb, integer),
  public.magia_appointment_message_blocker(text, jsonb, text, public.appointments, timestamptz),
  public.magia_appointment_message_context(uuid, text, jsonb, integer),
  public.magia_claim_appointment_messages(integer),
  public.magia_check_appointment_message(uuid, uuid),
  public.magia_retry_appointment_message(uuid, uuid, text),
  public.magia_finish_appointment_message(uuid, uuid, text, uuid, text),
  public.magia_release_appointment_message(uuid, uuid)
from public, anon, authenticated;
grant execute on function public.magia_claim_appointment_messages(integer),
  public.magia_check_appointment_message(uuid, uuid),
  public.magia_retry_appointment_message(uuid, uuid, text),
  public.magia_finish_appointment_message(uuid, uuid, text, uuid, text),
  public.magia_release_appointment_message(uuid, uuid)
to service_role;

commit;

notify pgrst, 'reload schema';
