// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Eventos do canal e controle do contato: grava o turno em channel_events
// (com sales_media), lê o contato, renova as evidências de supressão do turno, mescla o raw_payload, monta o payload de
// auditoria da resposta em texto, aplica a exclusão de contatos e cancela follow-ups pendentes. Usa turn, inputJson,
// chatId, settingsFor, supabaseRaisedToken e o módulo supabase_rest.
async function saveEvent(event, context = null) {
  if (!turn?.messages?.length) return [];
  const ids = turn.messages.map(item => item.event_id).filter(Boolean);
  if (!ids.length) return [];

  const tenantId = context?.tenant?.id || inputJson.tenant_id;
  // 1. Atualização dos campos top-level legítimos do turno nas mensagens inbound.
  // CRÍTICO: NUNCA incluir raw_payload aqui, preservando o envelope e a identidade original de cada mensagem.
  // CRÍTICO: NUNCA incluir ai_error top-level em mensagens inbound!
  // O ai_error canônico top-level pertence exclusivamente ao evento OUTBOUND (ou technical_error).
  // 1 falha lógica = exatamente 1 registro no banco com ai_error top-level preenchido.
  const batchPayload = {
    service: event.service || 'geral',
    stage: event.stage || 'Conversas IA',
    handoff: Boolean(event.handoff),
    ai_provider: event.ai_provider || 'rules',
    ai_model: event.ai_model || null,
    response_text: null,
  };

  const saved = await supabasePatch(
    '/rest/v1/channel_events?tenant_id=eq.' + encodeFilter(tenantId)
    + '&id=in.(' + ids.map(encodeFilter).join(',') + ')',
    batchPayload
  );

  // 2. Persistência individual de sales_media: cada mídia classificada fica
  // estritamente no evento daquela mídia (foto ou documento), sem poluir mensagens de texto vizinhas.
  // CRÍTICO: sales_media NÃO PODE FALHAR SILENCIOSAMENTE.
  // Se a persistência falhar, lança SALES_MEDIA_PERSISTENCE_FAILED antes de responder ao cliente,
  // impedindo falsas confirmações, impedindo avanço indevido de avaliação e acionando o fallback seguro.
  const salesMedia = Array.isArray(event.raw_payload?.sales_media) ? event.raw_payload.sales_media : [];
  for (const item of salesMedia) {
    if (!item?.event_id) continue;
    let externalMessageId = item.id || turn?.messages?.find(m => m.event_id === item.event_id)?.id || null;
    if (!externalMessageId) {
      try {
        const rows = await supabaseGet('/rest/v1/channel_events?select=id,external_message_id&tenant_id=eq.'
          + encodeFilter(tenantId) + '&id=eq.' + encodeFilter(item.event_id) + '&limit=1');
        externalMessageId = rows?.[0]?.external_message_id || null;
      } catch (err) {
        // Will throw below if still unresolved
      }
    }
    if (!externalMessageId) {
      throw new Error('SALES_MEDIA_PERSISTENCE_FAILED');
    }
    const entry = {
      event_id: item.event_id,
      kind: item.kind,
      readable: Boolean(item.readable),
      document_type: item.document_type || (item.extracted?.cnh ? 'cnh' : (item.extracted?.cpf ? 'cpf' : (item.extracted?.birth_date ? 'birth_date' : (item.kind === 'document' ? 'document' : null)))),
      has_cpf: Boolean(item.has_cpf || item.extracted?.cpf),
      has_birth_date: Boolean(item.has_birth_date || item.extracted?.birth_date),
      has_cnh: Boolean(item.has_cnh || item.extracted?.cnh),
      has_name: Boolean(item.has_name || item.extracted?.name),
    };
    await patchSalesMedia(context, item.event_id, externalMessageId, entry);
  }

  return saved;
}

async function loadContact(context) {
  try {
    const rows = await supabaseGet('/rest/v1/contacts?select=id,name,phone,external_handle,metadata&tenant_id=eq.'
      + encodeFilter(context.tenant.id) + '&external_handle=eq.' + encodeFilter(chatId) + '&limit=1');
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

function isCommercialContact(contact, turn = null) {
  return !!turn?.suppression_evidence?.commercial_contact;
}

function shouldIgnoreBecauseOwnerSavedContact(contact, turn = null) {
  return !!turn?.suppression_evidence?.owner_saved_contact;
}

// Número comercial ou contato salvo pelo dono: a IA não responde. Registra o motivo, cancela as retomadas e encerra o turno.
// Devolve null quando a conversa segue. Lê do motor: turn, commit e complete.
async function suppressExcludedContact(context, contact, event) {
  let excluded = null;
  if (isCommercialContact(contact, turn)) {
    excluded = { reason: 'commercial_number', provider: 'non_customer_suppression', stage: 'Número comercial', service: 'non_customer',
      payload: { is_commercial: true, contact_category: 'commercial', contact_category_label: 'Número comercial' } };
  } else if (shouldIgnoreBecauseOwnerSavedContact(contact, turn)) {
    const authority = turn.suppression_evidence.owner_saved_contact;
    excluded = { reason: 'owner_saved_contact', provider: 'owner_saved_suppression', stage: 'Atendimento humano', service: 'atendimento_humano',
      payload: { is_owner_saved: true, contact_category: 'saved', contact_category_label: 'Contato salvo',
        owner_saved_source: authority.source, owner_saved_authority: authority } };
  }
  if (!excluded) return null;
  if (!await commit()) return { ok: true, skipped: true };
  Object.assign(event, { ai_provider: excluded.provider, handoff: false, stage: excluded.stage, service: excluded.service,
    raw_payload: { ...(event.raw_payload || {}), ai_suppressed: true, ai_suppressed_reason: excluded.reason, ...excluded.payload } });
  await cancelPendingFollowUps(context, excluded.reason);
  await saveEvent(event);
  await complete('done');
  return { ok: true, skipped: true, ai_suppressed: true, reason: excluded.reason };
}

async function refreshTurnSuppressionEvidence() {
  let result;
  try {
    result = await supabasePost('/rest/v1/rpc/magia_turn_suppression_status', {
      p_tenant: inputJson.tenant_id, p_chat: chatId, p_token: turn.token,
    });
  } catch (error) {
    // The latest control is an agent reply whose origin is not attested yet: who holds the conversation is
    // unknown, so the turn waits for the proof (pre-send retry) instead of becoming a technical failure.
    if (supabaseRaisedToken(error) === 'TURN_CONTROL_ORIGIN_REQUIRED') throw new Error('TURN_CONTROL_ORIGIN_REQUIRED');
    throw error;
  }
  if (result?.contract !== 'noria_turn_lifecycle_v1' || !result.evidence || typeof result.evidence !== 'object') {
    throw new Error('TURN_SUPPRESSION_AUTHORITY_UNAVAILABLE');
  }
  // Always overwrite any copy that arrived through prepare/EXT/input flags.
  turn.suppression_evidence = result.evidence;
  return result.evidence;
}

async function mergeChannelEventRaw(context, eventId, externalMessageId, patch, failureCode) {
  const tenantId = context?.tenant?.id || inputJson.tenant_id;
  if (!tenantId || !eventId || !externalMessageId || !chatId) throw new Error(failureCode);
  let result;
  try {
    result = await supabasePost('/rest/v1/rpc/magia_merge_channel_event_raw', {
      p_tenant: tenantId,
      p_event: eventId,
      p_channel: 'whatsapp',
      p_conversation: chatId,
      p_external_message: externalMessageId,
      p_patch: patch,
    });
  } catch {
    throw new Error(failureCode);
  }
  const merged = Array.isArray(result) ? result[0] : result;
  if (!merged || (merged.applied !== true && merged.reason !== 'already_applied')) throw new Error(failureCode);
  return merged;
}

async function patchSalesMedia(context, eventId, externalMessageId, entry) {
  return mergeChannelEventRaw(context, eventId, externalMessageId, { sales_media: [entry] }, 'SALES_MEDIA_PERSISTENCE_FAILED');
}

function textReplyAuditPayload(rawPayload = {}) {
  // A text reply must never inherit the inbound channel envelope. In particular,
  // copying `media` or the Evolution message body turns a customer photo into an
  // attachment on the assistant event when the frontend materializes history.
  const payload = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
    ? rawPayload
    : {};
  const {
    media,
    magia_normalized,
    magia_operator,
    data,
    message,
    messageType,
    message_type,
    imageMessage,
    audioMessage,
    videoMessage,
    documentMessage,
    stickerMessage,
    media_processing,
    sales_media,
    audio_transcriptions,
    audio_processing,
    ...audit
  } = payload;
  return {
    ...audit,
    message_origin: 'assistant_text_reply',
  };
}

async function contactExclusionStatus(context) {
  const settings = settingsFor(context);
  if (settings.contact_exclusion_enabled !== true && settings.contact_exclusion_enabled !== 'true') {
    return { blocked: false, reason: 'disabled' };
  }
  try {
    const result = await supabasePost('/rest/v1/rpc/magia_contact_exclusion_status', {
      p_tenant: context.tenant.id,
      p_chat: chatId,
    });
    if (typeof result?.blocked !== 'boolean') throw new Error('Invalid exclusion response');
    if (result.resolved_phone && turn) turn.exclusion_phone = result.resolved_phone;
    return result;
  } catch (_) {
    // A failed guard is not permission to contact a protected number.
    return { blocked: true, reason: 'contact_exclusion_unavailable' };
  }
}

async function recordContactExclusion(context, decision) {
  await saveEvent({
    service: 'contact_excluded',
    stage: 'Atendimento humano',
    handoff: true,
    ai_provider: 'contact_exclusion',
    ai_error: decision.reason === 'contact_excluded' ? '' : decision.reason,
    raw_payload: { contact_exclusion: { blocked: true, reason: decision.reason } },
  });
  await cancelPendingFollowUps(context, 'contact_excluded');
  if (turn?.messages?.length) {
    for (const item of turn.messages) {
      if (!item?.event_id) continue;
      try {
        await mergeChannelEventRaw(context, item.event_id, item.id, {
          ...(turn.exclusion_phone ? { exclusion_phone: turn.exclusion_phone } : {}),
          contact_exclusion: { blocked: true, reason: decision.reason },
        }, 'CONTACT_EXCLUSION_PERSISTENCE_FAILED');
      } catch { }
    }
  }
}

async function cancelPendingFollowUps(context, reason = 'customer_disposition_not_awaiting') {
  try {
    await supabasePatch('/rest/v1/follow_up_jobs?tenant_id=eq.' + encodeFilter(context.tenant.id)
      + '&channel_type=eq.whatsapp&external_conversation_id=eq.' + encodeFilter(chatId)
      + '&status=eq.pending', {
      status: 'cancelled',
      updated_at: new Date().toISOString(),
      error: reason,
    });
  } catch { }
}
