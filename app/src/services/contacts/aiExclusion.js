// Contato na lista de exclusão do tenant: a IA não responde a ele, então o painel nunca o mostra com a IA.
// Quais conversas da tela são de contatos excluídos vem da função do painel no Supabase
// (magia_panel_contact_exclusions), que usa a mesma avaliação do motor e devolve só essas conversas,
// nunca a lista de números. Vale para todos os tenants que ligam a exclusão.

export const AI_EXCLUDED_LABEL = 'IA desligada';
export const CONTACT_EXCLUSION_BATCH = 500;

const isExclusionEnabled = (settings) => settings?.contact_exclusion_enabled === true
  || settings?.contact_exclusion_enabled === 'true';
const isAiOwner = (item) => item?.ownerKind === 'ai' || item?.owner === 'Assistente IA';

// Conversas de WhatsApp presentes nos eventos carregados, sem repetir, como estão no banco.
export function whatsappChatIds(events = []) {
  const chats = new Set();
  for (const event of events || []) {
    const chat = event?.external_conversation_id;
    if (event?.channel_type === 'whatsapp' && typeof chat === 'string' && chat) chats.add(chat);
  }
  return [...chats];
}

export async function loadAiExcludedChats(supabase, tenantId, events, tenantSettings) {
  if (!supabase || !tenantId || !isExclusionEnabled(tenantSettings)) return [];
  const chats = whatsappChatIds(events);
  const batches = [];
  for (let start = 0; start < chats.length; start += CONTACT_EXCLUSION_BATCH) {
    batches.push(chats.slice(start, start + CONTACT_EXCLUSION_BATCH));
  }
  const results = await Promise.all(batches.map(async (batch) => {
    const { data, error } = await supabase.rpc('magia_panel_contact_exclusions', { p_tenant: tenantId, p_chats: batch });
    if (error) throw new Error('Não foi possível conferir os contatos sem IA.');
    return Array.isArray(data) ? data : [];
  }));
  return results.flat();
}

export function aiExcludedChatSet(chats) {
  return new Set((Array.isArray(chats) ? chats : []).filter((chat) => typeof chat === 'string' && chat));
}

// Conversa ou card do Kanban de contato excluído: marca a exclusão e tira a IA do controle.
// Atendente humano e encerramento ficam como estão. A marca já gravada vale sem a lista,
// para que a atualização em tempo real não devolva a conversa à IA.
export function applyAiExclusion(item, excludedChats = null) {
  if (!item) return item;
  const excluded = item.aiExcluded === true || Boolean(excludedChats?.has?.(item.externalConversationId));
  if (!excluded) return item;
  const next = { ...item, aiExcluded: true };
  if (isAiOwner(next)) Object.assign(next, { owner: null, ownerId: null, ownerKind: null });
  if (next.status === 'ia_ativa') next.status = 'atendimento_humano';
  return next;
}

export function applyAiExclusionToConversations(conversations, excludedChats) {
  if (!Array.isArray(conversations) || !excludedChats?.size) return conversations;
  return conversations.map((conversation) => applyAiExclusion(conversation, excludedChats));
}

export function applyAiExclusionToColumns(columns, excludedChats) {
  if (!Array.isArray(columns) || !excludedChats?.size) return columns;
  let changed = false;
  const next = columns.map((column) => {
    if (!Array.isArray(column?.cards)) return column;
    const cards = column.cards.map((card) => applyAiExclusion(card, excludedChats));
    if (cards.every((card, index) => card === column.cards[index])) return column;
    changed = true;
    return { ...column, cards };
  });
  return changed ? next : columns;
}
