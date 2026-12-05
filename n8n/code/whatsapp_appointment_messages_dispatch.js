// Mensagens automáticas ligadas a agendamentos (pós-atendimento e lembrete). Roda no gatilho de 1 minuto do roteador, ao lado
// dos follow-ups. A regra de prazo, desfecho, horário de silêncio e opt-out mora no banco
// (supabase/migrations_pending_review/20261205150000_appointment_messages.sql): a reserva só devolve o que está no
// prazo e a conferência repete a mesma regra logo antes do envio. O texto é o modelo aprovado pelo tenant
// (settings.appointment_messages.<tipo>.template), sem Gemini. Toda escrita é cercada pelo lease da reserva.
function env(name, fallback = '') {
  try { return String($env[name] || fallback).trim(); } catch (_) { return fallback; }
}
function suffix(value) { return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '_'); }
async function request(method, url, headers = {}, body = undefined) {
  return this.helpers.httpRequest({ method, url, headers, ...(body === undefined ? {} : { body }), json: true, timeout: 30000 });
}

const supabaseUrl = env('SUPABASE_URL').replace(/\/$/, '');
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
if (!supabaseUrl || !serviceKey) throw new Error('SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente');
const headers = { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' };
const rpc = (name, payload) => request.call(this, 'POST', supabaseUrl + '/rest/v1/rpc/' + name, headers, payload);
const get = path => request.call(this, 'GET', supabaseUrl + '/rest/v1/' + path, headers);
const post = (path, body) => request.call(this, 'POST', supabaseUrl + '/rest/v1/' + path, { ...headers, Prefer: 'return=representation' }, body);
const enc = encodeURIComponent;

const SERVICE_BY_KIND = { aftercare: 'appointment_aftercare', reminder: 'appointment_reminder' };
const MAX_TEXT = 900;

// Mesma regra do despachante de follow-ups: external_id ou aliases de config, sem diferenciar caixa.
function normalizeInstanceKey(value) { return String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, ''); }
function channelMatchesInstance(channel, instance) {
  const expected = normalizeInstanceKey(instance);
  if (!expected) return false;
  const config = channel && channel.config && typeof channel.config === 'object' ? channel.config : {};
  return [channel && channel.external_id, config.instance_name, config.instance, config.evolution_instance, config.instance_id, config.instanceId]
    .filter(Boolean).map(normalizeInstanceKey).includes(expected);
}

class TemplateError extends Error {}
function formatInZone(timeZone, options, date) {
  try { return new Intl.DateTimeFormat('pt-BR', { ...options, timeZone }).format(date); }
  catch (_) { return new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: 'America/Sao_Paulo' }).format(date); }
}
// Marcadores: {nome} (primeiro nome), {servicos}, {data} e {hora} no fuso do tenant, no formato da confirmação do pedido.
function renderMessage(job) {
  const template = String(job.template || '').trim();
  if (!template) throw new TemplateError('empty');
  const start = new Date(job.starts_at);
  const timeZone = String(job.timezone || '').trim() || 'America/Sao_Paulo';
  const services = (Array.isArray(job.services) ? job.services : []).map(item => String(item || '').trim()).filter(Boolean);
  const valid = Number.isFinite(start.getTime());
  const values = {
    nome: String(job.contact_name || '').trim().split(/\s+/)[0] || '',
    servicos: services.length ? services.join(' e ') : String(job.title || '').trim(),
    data: valid ? formatInZone(timeZone, { weekday: 'long', day: 'numeric', month: 'long' }, start) : '',
    hora: valid ? formatInZone(timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, start) : '',
  };
  // Sem nome, o cumprimento fica sem ele: "Oi, {nome}!" vira "Oi!".
  const named = values.nome ? template : template.replace(/,?[ \t]*\{nome\}/g, '');
  const text = named.replace(/\{(nome|servicos|data|hora)\}/g, (_, key) => values[key]).replace(/[ \t]{2,}/g, ' ').trim();
  if (!text) throw new TemplateError('empty');
  if (/[{}]/.test(text)) throw new TemplateError('placeholder');
  if (text.length > MAX_TEXT) throw new TemplateError('too_long');
  // Mensagem automática não cita valor: preço e sinal são assunto da equipe.
  if (/R\$|\breais\b/i.test(text)) throw new TemplateError('currency');
  return text;
}

async function finish(job, status, eventId = null, error = '') {
  return rpc('magia_finish_appointment_message', { p_job: job.job_id, p_lease: job.lease_token, p_status: status, p_event: eventId, p_error: error });
}

// Estágio atual da conversa no tenant: a mensagem automática não move o card no Kanban.
async function currentStage(job) {
  const rows = await get('channel_events?select=stage&tenant_id=eq.' + enc(job.tenant_id) + '&channel_type=eq.whatsapp'
    + '&external_conversation_id=eq.' + enc(job.external_conversation_id) + '&stage=not.is.null&order=created_at.desc&limit=1');
  return Array.isArray(rows) && rows[0]?.stage ? String(rows[0].stage) : null;
}

const jobs = await rpc('magia_claim_appointment_messages', { p_limit: 20 });
const outcome = [];
for (const job of Array.isArray(jobs) ? jobs : []) {
  let sendAttempted = false;
  const report = (status, extra = {}) => outcome.push({ id: job.job_id, kind: job.kind, status, ...extra });
  try {
    let text;
    try { text = renderMessage(job); } catch (error) {
      if (!(error instanceof TemplateError)) throw error;
      await finish(job, 'failed', null, 'template_invalid:' + error.message);
      report('failed', { reason: 'template_invalid:' + error.message });
      continue;
    }
    const service = SERVICE_BY_KIND[job.kind];
    if (!service) throw new Error('Tipo de mensagem de agendamento desconhecido');

    // Credenciais e canal do próprio tenant, como nos follow-ups.
    const tenantSuffix = suffix(job.tenant_slug);
    const base = env('EVOLUTION_API_URL_' + tenantSuffix).replace(/\/$/, '');
    const key = env('EVOLUTION_API_KEY_' + tenantSuffix);
    const instance = env('EVOLUTION_INSTANCE_' + tenantSuffix);
    if (!base || !key || !instance) throw new Error('Credenciais Evolution do tenant nao configuradas');
    const channels = await get('channels?select=external_id,config&tenant_id=eq.' + enc(job.tenant_id) + '&type=eq.whatsapp&status=eq.active&limit=50');
    if (!(Array.isArray(channels) ? channels : []).some(row => channelMatchesInstance(row, instance))) {
      throw new Error('Canal WhatsApp ativo do tenant nao corresponde a instancia configurada');
    }
    const stage = await currentStage(job);

    const check = await rpc('magia_check_appointment_message', { p_job: job.job_id, p_lease: job.lease_token });
    if (check?.ok !== true) {
      const reason = String(check?.reason || 'check_failed').slice(0, 80);
      if (reason === 'quiet_hours') {
        await rpc('magia_release_appointment_message', { p_job: job.job_id, p_lease: job.lease_token });
        report('deferred', { reason });
        continue;
      }
      await finish(job, 'cancelled', null, reason);
      report('cancelled', { reason });
      continue;
    }

    sendAttempted = true;
    const sent = await request.call(this, 'POST', base + '/message/sendText/' + enc(instance), { apikey: key, 'Content-Type': 'application/json' },
      { number: String(job.external_conversation_id).replace(/@s\.whatsapp\.net$/, ''), text });
    const messageId = sent?.key?.id || sent?.message?.key?.id || sent?.id;
    if (!messageId) throw new Error('Evolution nao retornou o id da mensagem');
    // A mensagem já saiu: se o evento não puder ser gravado, a reserva fica incerta (nunca reenvia), com o id do provedor.
    let event = null, eventError = '';
    try {
      const saved = await post('channel_events', {
        tenant_id: job.tenant_id, tenant_slug: job.tenant_slug, channel_type: 'whatsapp', external_conversation_id: job.external_conversation_id,
        external_message_id: String(messageId), direction: 'outbound', sender_type: 'assistant', contact_name: job.contact_name || 'Contato',
        message_text: text, service, stage, handoff: false, ai_provider: 'configured_message', ai_model: null, delivery_status: 'sent',
        raw_payload: { appointment_message: { job_id: job.job_id, kind: job.kind, appointment_id: job.appointment_id, slot_at: job.slot_at } },
      });
      event = Array.isArray(saved) ? saved[0] : saved;
    } catch (error) {
      eventError = 'sent_event_not_recorded:' + String(messageId) + ':' + String(error?.message || error).slice(0, 200);
    }
    if (eventError) {
      await finish(job, 'uncertain', null, eventError).catch(() => {});
      report('uncertain', { error: eventError });
      continue;
    }
    await finish(job, 'sent', event?.id || null);
    report('sent');
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    // Depois de tentar o envio, a entrega é desconhecida: nunca reenviar às cegas.
    const status = sendAttempted ? 'uncertain' : 'failed';
    await finish(job, status, null, message).catch(() => {});
    report(status, { error: message });
  }
}
return outcome.map(item => ({ json: item }));
