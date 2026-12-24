// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Trava de laço: conta as respostas da IA na conversa e diz quando parar.
// O que fazer ao disparar é de cada motor. Lê do motor: chatId e turn; usa normalizeText, settingsFor, encodeFilter e
// supabaseGet.

// Repetição de texto do contato na janela: medida técnica (texto idêntico após normalizar espaços e acentos), não semântica.
// Textos curtos ("ok", "sim") e marcadores de mídia não contam: pessoas repetem isso naturalmente. Maior repetição real de
// clientes em 60 dias: 3 mensagens em 30 min; o robô de 25/11 repetiu 79.
function pipelineContactRepetition(history = [], messages = [], windowMinutes = 30) {
  const since = Date.now() - windowMinutes * 60000;
  const key = text => normalizeText(text || '').replace(/\s+/g, ' ').trim();
  const counts = value => value.length >= 20 && !value.startsWith('[');
  const currentIds = new Set(messages.map(item => item.event_id));
  const previous = history.filter(row => row?.direction === 'inbound' && row?.sender_type === 'contact' && !currentIds.has(row.id)
    && Date.parse(row.created_at || '') >= since).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).map(row => key(row.message_text));
  const seen = new Set();
  let repeated = 0;
  for (const value of previous) { if (!counts(value)) continue; if (seen.has(value)) repeated++; else seen.add(value); }
  const current = messages.map(item => key(item.text));
  const currentRepeated = current.length > 0 && current.every(value => counts(value) && seen.has(value));
  for (const value of current) { if (!counts(value)) continue; if (seen.has(value)) repeated++; else seen.add(value); }
  return { repeated_messages: repeated, current_messages_repeated: currentRepeated, window_minutes: windowMinutes };
}

// Se a IA já respondeu muitas vezes na mesma conversa dentro da janela, ela pausa sem gastar tokens e a conversa fica com
// a equipe. É a última proteção (a interpretação pode errar); limites por tenant em settings.conversation_loop_guard. Dois
// limites: com o contato repetindo textos idênticos (robô), 10 respostas bastam; sem repetição, só 30 (acima do maior uso
// real em 60 dias: 21 respostas em 30 min, de clientes de verdade).
function pipelineLoopGuardConfig(context) {
  const defaults = { max_assistant_replies: 30, window_minutes: 30, repeated_max_assistant_replies: 10, min_repeated_messages: 5 };
  const config = settingsFor(context)?.conversation_loop_guard;
  if (config && config.enabled === false) return { enabled: false, ...defaults };
  const intIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  const out = { enabled: true, ...defaults };
  if (config && intIn(config.max_assistant_replies, 5, 200) && intIn(config.window_minutes, 5, 240)) {
    out.max_assistant_replies = config.max_assistant_replies; out.window_minutes = config.window_minutes;
  }
  if (config && intIn(config.repeated_max_assistant_replies, 3, 200)) out.repeated_max_assistant_replies = config.repeated_max_assistant_replies;
  if (config && intIn(config.min_repeated_messages, 2, 50)) out.min_repeated_messages = config.min_repeated_messages;
  out.repeated_max_assistant_replies = Math.min(out.repeated_max_assistant_replies, out.max_assistant_replies);
  return out;
}

async function pipelineLoopGuardTrip(context, history = []) {
  const config = pipelineLoopGuardConfig(context);
  if (!config.enabled) return null;
  const repetition = pipelineContactRepetition(history, turn?.messages || [], config.window_minutes);
  // Depois que a equipe devolve a conversa para a IA ou encerra o atendimento, a contagem recomeça.
  const resumedAt = [...history].reverse().find(row => row?.service === 'resume_ai' || row?.ai_provider === 'resume_ai')?.created_at;
  const windowStart = Date.now() - config.window_minutes * 60000;
  const since = new Date(Math.max(windowStart, Date.parse(resumedAt || '') || 0, Date.parse(turn?.boundary_created_at || '') || 0)).toISOString();
  let rows;
  try {
    // Só respostas de turno contam (grouped_message_ids, gravado por sendChannelMessage): flyers, fotos, follow-ups e
    // mensagens automáticas também são sender_type assistant, mas não são a IA respondendo ao contato.
    rows = await supabaseGet('/rest/v1/channel_events?select=id&tenant_id=eq.' + encodeFilter(context.tenant.id)
      + '&channel_type=eq.whatsapp&external_conversation_id=eq.' + encodeFilter(chatId)
      + '&direction=eq.outbound&sender_type=eq.assistant&raw_payload->>grouped_message_ids=not.is.null&created_at=gte.' + encodeFilter(since)
      + '&limit=' + (config.max_assistant_replies + 1));
  } catch { return null; }
  // Falha aberta: sem contagem confiável, o atendimento segue (as demais salvaguardas continuam valendo).
  if (!Array.isArray(rows)) return null;
  const repeating = repetition.repeated_messages >= config.min_repeated_messages;
  const limit = repeating ? config.repeated_max_assistant_replies : config.max_assistant_replies;
  if (rows.length < limit) return null;
  return { replies_in_window: rows.length, max_assistant_replies: limit, window_minutes: config.window_minutes,
    trigger: repeating && limit < config.max_assistant_replies ? 'repetition' : 'volume', repeated_messages: repetition.repeated_messages };
}
