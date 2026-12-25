import { formatDate } from '../../utils/dateFormatting.js';
import { normalizeChannel } from '../identity/conversationIdentity.js';
import { eventsToConversations } from '../conversations/eventsToConversations.js';
import { eventsToKanban } from '../kanban/eventsToKanban.js';
import { applyConversationReadState } from '../reads/readsService.js';
import { aiExcludedChatSet, applyAiExclusionToColumns, applyAiExclusionToConversations } from '../contacts/aiExclusion.js';

export function buildStatus({ source, events, error, tenantSlug }) {
  const latest = events?.[0];
  const human = events?.filter((event) => event.handoff).length || 0;
  const latestProvider = latest?.ai_provider || (source === 'supabase' ? 'regras/n8n' : 'mock');
  const channels = Array.from(new Set((events || []).map((event) => normalizeChannel(event.channel_type).label)));

  const rawBot = events?.find((e) => e.raw_payload?.sent?.raw?.result?.from?.username)?.raw_payload?.sent?.raw?.result?.from?.username
    || (tenantSlug === 'clinica_nubia' ? 'clinica_nubia_bot' : `${tenantSlug}_bot`);
  const botUsername = `@${rawBot.replace(/^@/, '')}`;

  return {
    source,
    error,
    botUsername,
    channel: channels.length ? channels.join(', ') : 'Telegram',
    telegram: channels.includes('Telegram') ? 'conectado' : 'sem eventos',
    instagram: channels.includes('Instagram') ? 'conectado' : 'preparado',
    webhook: channels.includes('Instagram') ? `telegram/${tenantSlug} / instagram` : `telegram/${tenantSlug}`,
    supabase: source === 'supabase' || source === 'supabase_empty',
    ai: latestProvider.includes('gemini') ? 'Gemini' : 'Regras e automações',
    latestAt: latest ? formatDate(latest.created_at) : 'Sem eventos',
    totalEvents: events?.length || 0,
    humanQueue: human,
  };
}

// Opções do tenant que o Kanban usa, levadas junto da configuração do quadro (sem alterar o kanbanConfig guardado).
function kanbanOptions(kanbanConfig, tenantSettings) {
  return { ...(kanbanConfig || {}), appointmentOutcomeTracking: tenantSettings?.appointment_outcome_tracking === true };
}

export function buildEmptyClientData({ fallback, tenantId, enabledChannels, activeTenantSlug, appointments, broadcastContacts, broadcastCampaigns, conversationReads, teamAgents, kanbanConfig, followUpJobs, salesLeads, tenantSettings = null }) {
  return { ...fallback, tenantId, source: 'supabase_empty', enabledChannels, conversations: [], kanbanColumns: eventsToKanban([], activeTenantSlug, appointments, kanbanOptions(kanbanConfig, tenantSettings), followUpJobs, salesLeads, teamAgents, tenantSettings), status: buildStatus({ source: 'supabase_empty', events: [], tenantSlug: activeTenantSlug }), appointments, broadcastContacts, broadcastCampaigns, conversationReads, teamAgents, tenantSettings };
}

export function buildLoadedClientData({ fallback, tenantId, enabledChannels, activeTenantSlug, userId, events, appointments, broadcastContacts, broadcastCampaigns, conversationReads, teamAgents, kanbanConfig, followUpJobs, salesLeads, tenantSettings, aiExcludedChats = [] }) {
  // Contatos sem IA (lista de exclusão do tenant) entram por último, depois do controle comercial e do Kanban.
  const excludedChats = aiExcludedChatSet(aiExcludedChats);
  const kanbanColumns = applyAiExclusionToColumns(eventsToKanban(events, activeTenantSlug, appointments, kanbanOptions(kanbanConfig, tenantSettings), followUpJobs, salesLeads, teamAgents, tenantSettings), excludedChats);
  const conversations = applyConversationReadState(applyAiExclusionToConversations(eventsToConversations(events, activeTenantSlug, teamAgents, kanbanColumns), excludedChats), conversationReads, tenantId, userId);
  return { ...fallback, tenantId, source: 'supabase', enabledChannels, conversations, kanbanColumns, status: buildStatus({ source: 'supabase', events, tenantSlug: activeTenantSlug }), appointments, broadcastContacts, broadcastCampaigns, conversationReads, teamAgents, tenantSettings, kanbanConfig, aiExcludedChats: [...excludedChats] };
}
