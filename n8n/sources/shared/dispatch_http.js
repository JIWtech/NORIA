// Acesso HTTP dos disparadores agendados: chamada genérica e atalhos do Supabase. Usa o env e o this do nó e o
// módulo http_exchange.
async function request(method, url, headers = {}, body = undefined) {
  return httpExchange(this.helpers, { method, url, headers, ...(body === undefined ? {} : { body }), json: true, timeout: 30000 });
}

const supabaseUrl = env('SUPABASE_URL').replace(/\/$/, '');
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
if (!supabaseUrl || !serviceKey) throw new Error('SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente');
const headers = { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' };
const rpc = (name, payload) => request.call(this, 'POST', supabaseUrl + '/rest/v1/rpc/' + name, headers, payload);
const get = path => request.call(this, 'GET', supabaseUrl + '/rest/v1/' + path, headers);
const post = (path, body) => request.call(this, 'POST', supabaseUrl + '/rest/v1/' + path, { ...headers, Prefer: 'return=representation' }, body);

// WhatsApp do cliente do job: credencial completa e canal ativo da mesma instância (external_id ou alias em config).
// Conferido antes do Gemini, para não gastar chamada. Usa os módulos tenant_credentials e tenant_identity.
const whatsappSender = async job => {
  const sender = evolutionFor(job.tenant_slug);
  if (!sender.baseUrl || !sender.apiKey || !sender.instance) return { error: 'evolution_credentials' };
  const channels = await get('channels?select=external_id,config&tenant_id=eq.' + encodeURIComponent(job.tenant_id) + '&type=eq.whatsapp&status=eq.active&limit=50');
  const active = (Array.isArray(channels) ? channels : []).some(row => channelMatchesInstance(row, sender.instance));
  return active ? sender : { error: 'channel_mismatch' };
};
const sendWhatsappText = async (sender, job, text) => {
  const sent = await request.call(this, 'POST', sender.baseUrl + '/message/sendText/' + encodeURIComponent(sender.instance),
    { apikey: sender.apiKey, 'Content-Type': 'application/json' },
    { number: String(job.external_conversation_id).replace(/@s\.whatsapp\.net$/, ''), text });
  const messageId = sent?.key?.id || sent?.message?.key?.id || sent?.id;
  if (!messageId) throw new Error('Evolution nao retornou o id da mensagem');
  return String(messageId);
};
// A mensagem já saiu: se o evento não puder ser gravado, devolve o erro com o id do provedor, para quem chama marcar
// o job como incerto (nunca reenvia).
const recordSentMessage = async (job, messageId, fields) => {
  try {
    const saved = await post('channel_events', {
      tenant_id: job.tenant_id, tenant_slug: job.tenant_slug, channel_type: 'whatsapp', external_conversation_id: job.external_conversation_id,
      external_message_id: messageId, direction: 'outbound', sender_type: 'assistant', contact_name: job.contact_name || 'Contato',
      handoff: false, delivery_status: 'sent', ...fields,
    });
    return { eventId: (Array.isArray(saved) ? saved[0] : saved)?.id || null, error: '' };
  } catch (error) {
    return { eventId: null, error: 'sent_event_not_recorded:' + messageId + ':' + String(error?.message || error).slice(0, 200) };
  }
};
