// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Leitura do histórico da conversa: deduplicação da mensagem, fronteira
// de encerramento ou reinício e controle humano. Lê do motor: tenantSlug e chatId; usa normalizeText, encodeFilter e
// supabaseGet.
async function alreadyProcessedExternalMessage(externalMessageId) {
  if (!externalMessageId) return false;

  try {
    const path = '/rest/v1/channel_events?select=external_message_id'
      + '&tenant_slug=eq.' + encodeFilter(tenantSlug)
      + '&channel_type=eq.whatsapp'
      + '&external_conversation_id=eq.' + encodeFilter(String(chatId))
      + '&external_message_id=eq.' + encodeFilter(String(externalMessageId))
      + '&limit=1';

    const rows = await supabaseGet(path);
    return Array.isArray(rows) && rows.length > 0;
  } catch (error) {
    // Deduplicação nunca pode derrubar o atendimento.
    return false;
  }
}

function eventTime(event) {
  const value = Date.parse(event?.created_at || '');
  return Number.isFinite(value) ? value : 0;
}

function isHumanOutbound(event) {
  if (!event || event.direction !== 'outbound') return false;
  const senderType = normalizeText(event.sender_type);
  const sentBy = normalizeText(event.sent_by_user);
  if (['human', 'agent', 'operator', 'atendente'].includes(senderType)) return true;
  return Boolean(event.handoff && sentBy && !sentBy.includes('assistente') && !sentBy.includes('bot') && !sentBy.includes('ia'));
}

function isConversationClosedEvent(event) {
  const stage = normalizeText(event?.stage);
  const service = normalizeText(event?.service);
  const provider = normalizeText(event?.ai_provider);
  const message = normalizeText(event?.message_text);

  return stage === 'finalizado'
    || stage === 'finalizada'
    || stage === 'encerrado'
    || stage === 'encerrada'
    || stage === 'fechado'
    || stage === 'fechada'
    || service === 'conversation_closed'
    || provider === 'conversation_closed'
    || message === 'atendimento encerrado pela interface';
}

function historyAfterControlBoundary(history = []) {
  let boundaryIndex = -1;
  history.forEach((event, index) => {
    const stage = normalizeText(event.stage);
    const provider = normalizeText(event.ai_provider);
    if (isConversationClosedEvent(event) || stage === 'reset' || provider === 'conversation_reset') {
      boundaryIndex = index;
    }
  });
  return boundaryIndex >= 0 ? history.slice(boundaryIndex + 1) : history;
}

function conversationControl(history = []) {
  const activeHistory = historyAfterControlBoundary(history);
  const lastResume = activeHistory.findLastIndex(event => event.service === 'resume_ai' || event.ai_provider === 'resume_ai');
  const afterResume = activeHistory.slice(lastResume + 1);
  const event = [...afterResume].reverse().find(item => item.handoff === true || isHumanOutbound(item));
  return { activeHistory, lockedByHuman: !!event, lockEvent: event || null, lockSource: event ? 'human_control' : null };
}
