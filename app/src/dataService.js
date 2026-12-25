import { loadClientDataWithClient } from './services/clientData/clientDataLoader.js';
import { createClient } from '@supabase/supabase-js';
import { getAuthClient, isAuthRequired } from './services/auth/authService.js';
import { loadUserTenants } from './services/tenants/tenantAccess.js';
import { isConversationClosed, requirePersistedClosure } from './services/conversations/conversationLifecycle.js';
export { isConversationClosed };
import { isEligibleForExternalOutbound } from './services/timeline/eventClassification.js';
import { formatCurrency } from './utils/formatCurrency.js';
export { formatCurrency };
import { TENANT_SCHEDULING_LINKS, getTenantSchedulingLink } from './services/appointments/schedulingLinks.js';
export { TENANT_SCHEDULING_LINKS, getTenantSchedulingLink };
import { canonicalConversationKey, normalizeExternalConversationId } from './services/identity/conversationIdentity.js';
export { canonicalConversationKey, normalizeExternalConversationId };
import { contactAvatarKey, normalizeAvatarUrl } from './services/contacts/contactIdentity.js';
export { contactAvatarKey, normalizeAvatarUrl };
import { buildContactAvatarIndex, buildContactDirectory } from './services/contacts/contactDirectory.js';
export { buildContactAvatarIndex, buildContactDirectory };
import {
  applyContactAvatars,
  applyContactAvatarsToBroadcastContacts,
  applyContactDirectory,
  resolveContactAvatarState,
} from './services/contacts/contactApplication.js';
export {
  applyContactAvatars,
  applyContactAvatarsToBroadcastContacts,
  applyContactDirectory,
  resolveContactAvatarState,
};
import { getTrustedContactName, getUsefulTrustedContactName, isUsefulContactName } from './services/contacts/contactNames.js';
export { getTrustedContactName, getUsefulTrustedContactName, isUsefulContactName };
import { conversationPhoneFallback, formatWhatsAppPhone } from './services/contacts/contactPhones.js';
export { conversationPhoneFallback, formatWhatsAppPhone };
import { applyContactUpdateToConversations } from './services/contacts/contactUpdates.js';
export { applyContactUpdateToConversations };
import { extractAvatarUrlFromEvent, extractPayloadAvatar } from './services/contacts/contactPayload.js';
export { extractAvatarUrlFromEvent, extractPayloadAvatar };
import { resolveConversationDisplayName } from './services/contacts/contactDisplayName.js';
export { resolveConversationDisplayName };
import { cleanAgentName } from './services/agents/agentNames.js';
export { cleanAgentName };
import { loadTeamAgents as loadTeamAgentsWithDependencies } from './services/agents/teamAgentReads.js';
import { createSaveAppointment } from './services/appointments/saveAppointment.js';
import { createAppointmentDataService } from './services/appointments/appointmentDataService.js';
import { createBroadcastOperations } from './services/broadcasts/broadcastOperations.js';
import { createTeamAgentManagement } from './services/agents/teamAgentManagement.js';
import {
  normalizeAudioTranscription,
  normalizeLocation,
  normalizeStage,
  resolveConversationHeaderOwner,
  resolveConversationOwner,
  resolveConversationOwnerDetails,
  resolveEventMessagePreview,
  resolveMessageSender,
} from './services/conversations/conversationPresentation.js';
export {
  normalizeAudioTranscription,
  normalizeLocation,
  normalizeStage,
  resolveConversationHeaderOwner,
  resolveConversationOwner,
  resolveConversationOwnerDetails,
  resolveEventMessagePreview,
  resolveMessageSender,
};
import {
  conversationReadKey,
  isUnreadInboundEvent,
  getLatestReadableEvent,
  shouldAdvanceConversationRead,
  upsertConversationReadMarker,
  applyConversationReadState,
} from './services/reads/readsService.js';
export {
  conversationReadKey,
  isUnreadInboundEvent,
  getLatestReadableEvent,
  shouldAdvanceConversationRead,
  upsertConversationReadMarker,
  applyConversationReadState,
};
import {
  isConversationWaitingForFollowUp,
  formatWaitingDuration,
  matchesResponsibleFilter,
  matchesConversationTab,
  sortConversationsForTab,
  getConversationTabCounts,
  formatConversationCardOrigin,
  formatMediaPreviewWithIcon,
} from './services/timeline/conversationFilters.js';
export {
  isConversationWaitingForFollowUp,
  formatWaitingDuration,
  matchesResponsibleFilter,
  matchesConversationTab,
  sortConversationsForTab,
  getConversationTabCounts,
  formatConversationCardOrigin,
  formatMediaPreviewWithIcon,
};
import { getConversationActivityEpoch, sortConversationsByRecentActivity } from './services/timeline/conversationOrdering.js';
export { getConversationActivityEpoch, sortConversationsByRecentActivity };
import {
  emptyKanban,
  getKanbanColumnKind,
} from './services/kanban/kanbanHelpers.js';
export { emptyKanban, getKanbanColumnKind };
import { validateKanbanOrderProposal } from './services/kanban/kanbanOrderValidation.js';
export { validateKanbanOrderProposal };
import { getStageTone } from './services/kanban/stageTone.js';
export { getStageTone };
import { isTransientStorageError } from './services/media/storageErrors.js';
export { isTransientStorageError };
import { normalizeMedia, hasStoredMediaNeedingUrl } from './services/media/mediaNormalization.js';
export { normalizeMedia, hasStoredMediaNeedingUrl };
import { clearMediaUrlCache, enrichMediaUrls } from './services/media/mediaUrlService.js';
export { clearMediaUrlCache, enrichMediaUrls };
import { enrichSingleMediaEvent as enrichSingleMediaEventWithClient } from './services/media/singleMediaEvent.js';
import { findTenantBySlug } from './services/tenants/tenantDataReads.js';
import { markConversationRead as markConversationReadWithClient } from './services/reads/conversationDataReads.js';
import { resolveSalesControlMode } from './services/leads/leadDataReads.js';
export { resolveSalesControlMode };
import { GENESIS_SALES_STAGE_DEFAULT_NAMES, isGenesisSalesTenant } from './services/kanban/commercialStages.js';
export { GENESIS_SALES_STAGE_DEFAULT_NAMES, isGenesisSalesTenant };
import { getStageLabel } from './services/kanban/stageResolution.js';
export { getStageLabel };
import { eventsToConversations } from './services/conversations/eventsToConversations.js';
export { eventsToConversations };
import { applyIncomingEventToConversations } from './services/conversations/applyIncomingEvent.js';
export { applyIncomingEventToConversations };
import { applyIncomingEventToKanban, sortKanbanCardsByConversationActivity } from './services/kanban/applyIncomingEvent.js';
export { applyIncomingEventToKanban, sortKanbanCardsByConversationActivity };
import { eventsToKanban, orderKanbanColumnsForTenant, resolveTenantKanbanStage } from './services/kanban/eventsToKanban.js';
export { eventsToKanban, orderKanbanColumnsForTenant, resolveTenantKanbanStage };
import { buildGenesisSalesMovePayload, createMoveKanbanCard } from './services/kanban/kanbanCardMovement.js';
export { buildGenesisSalesMovePayload };

const runtimeEnv = (typeof import.meta !== 'undefined' && import.meta.env) || {};
const supabaseUrl = runtimeEnv.VITE_SUPABASE_URL || '';
const supabaseAnonKey = runtimeEnv.VITE_SUPABASE_ANON_KEY || '';
export function hasSupabaseConfig() {
  return checkSupabaseConfig(supabaseUrl, supabaseAnonKey);
}

function getClient() {
  if (!hasSupabaseConfig()) return null;
  return getAuthClient() || createClient(supabaseUrl, supabaseAnonKey);
}

import {
  hasSupabaseConfig as checkSupabaseConfig,
  getInitialTenantSlug,
  persistTenantSlug,
} from './services/tenants/tenantStorage.js';
export { getInitialTenantSlug, persistTenantSlug };

export async function loadAvailableTenants(fallbackTenants = []) {
  const supabase = getClient();
  if (!supabase) return isAuthRequired() ? [] : fallbackTenants;
  return loadUserTenants(supabase);
}

export function subscribeToClientEvents(onChange, activeTenantSlug, activeTenantId) {
  const supabase = getClient();
  if (!supabase || !activeTenantSlug || !activeTenantId) return () => { };

  const channel = supabase
    .channel(`tenant-events:${activeTenantSlug}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'channel_events',
        filter: `tenant_slug=eq.${activeTenantSlug}`,
      },
      (payload) => onChange?.({ table: 'channel_events', ...payload }),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'appointments',
        filter: `tenant_id=eq.${activeTenantId}`,
      },
      (payload) => onChange?.({ table: 'appointments', ...payload }),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'broadcast_campaigns',
        filter: `tenant_id=eq.${activeTenantId}`,
      },
      (payload) => onChange?.({ table: 'broadcast_campaigns', ...payload }),
    );

  channel.subscribe((status, err) => {
    if (status === 'CHANNEL_ERROR') {
      console.warn(`[Realtime] Erro no canal tenant-events:${activeTenantSlug}`, err);
    }
  });

  // Canal secundário opcional para sales_leads: isolado para não degradar channel_events
  // caso a tabela sales_leads ainda não esteja incluída na publicação supabase_realtime.
  let leadsChannel = null;
  if (activeTenantId) {
    leadsChannel = supabase
      .channel(`tenant-leads:${activeTenantSlug}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'sales_leads',
          filter: `tenant_id=eq.${activeTenantId}`,
        },
        (payload) => onChange?.({ table: 'sales_leads', ...payload }),
      );

    leadsChannel.subscribe((status) => {
      if (status === 'CHANNEL_ERROR') {
        // Falha tolerada e silenciosa se a tabela não estiver na publicação do banco
      }
    });
  }

  return () => {
    supabase.removeChannel(channel);
    if (leadsChannel) {
      supabase.removeChannel(leadsChannel);
    }
  };
}

import { shouldRefreshConversationState, createDebouncedRealtimeRefresh } from './services/timeline/realtimeRefresh.js';
export { shouldRefreshConversationState, createDebouncedRealtimeRefresh };

export function subscribeToConversationReads(onChange, userId) {
  const supabase = getClient();
  if (!supabase || !userId) return () => {};

  const channel = supabase
    .channel(`conversation-reads:${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'conversation_reads',
        filter: `user_id=eq.${userId}`,
      },
      (payload) => onChange?.(payload),
    )
    .subscribe((status, err) => {
      if (status === 'CHANNEL_ERROR') {
        console.warn(`[Realtime] Erro no canal conversation-reads:${userId}`, err);
      }
    });

  return () => {
    supabase.removeChannel(channel);
  };
}

export async function loadClientData(fallback, activeTenantSlug, userId = null, options = {}) {
  return loadClientDataWithClient(getClient(), fallback, activeTenantSlug, userId, options);
}


async function loadTenant(activeTenantSlug) {
  return findTenantBySlug(getClient(), activeTenantSlug);
}

async function currentUserId() {
  const supabase = getClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  return data?.user?.id || null;
}

export async function markConversationRead(params) {
  return markConversationReadWithClient(getClient(), params);
}

export const saveAppointment = createSaveAppointment({ getClient, loadTenant, currentUserId });

export async function enrichSingleMediaEvent(event, client, { force = false } = {}) {
  if (!event) return event;
  return enrichSingleMediaEventWithClient(event, client || getClient(), { force });
}

// A identidade do contato pertence ao remetente inbound. Eventos outbound podem
// carregar o nome salvo no momento do envio, mas esse valor descreve o contexto
// da mensagem e nunca deve substituir a identidade do cliente.
export function subscribeToContacts(onChange, tenantId) {
  const supabase = getClient();
  if (!supabase || !tenantId) return () => {};
  const channel = supabase
    .channel(`tenant-contacts:${tenantId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'contacts', filter: `tenant_id=eq.${tenantId}` },
      (payload) => onChange?.({ table: 'contacts', ...payload }),
    )
    .subscribe((status, err) => {
      if (status === 'CHANNEL_ERROR') console.warn(`[Realtime] Erro no canal tenant-contacts:${tenantId}`, err);
    });
  return () => { supabase.removeChannel(channel); };
}


export async function loadTeamAgents(tenantSlug) {
  return loadTeamAgentsWithDependencies(tenantSlug, { getClient, isAuthRequired });
}

const appointmentDataService = createAppointmentDataService({ getClient, loadTenant });
export const { loadAppointmentScheduling, loadAppointmentAvailability, loadTenantSettings } = appointmentDataService;
const broadcastOperations = createBroadcastOperations({ getClient, loadTenant, currentUserId });
export const { upsertBroadcastContacts, createBroadcastCampaign } = broadcastOperations;
export const updateBroadcastCampaign = (campaignId, patch, tenantSlug) =>
  createBroadcastOperations({ getClient, loadTenant, currentUserId, getTenantSlug: () => tenantSlug }).updateBroadcastCampaign(campaignId, patch);
export const updateBroadcastRecipient = (campaignId, externalConversationId, patch, tenantSlug) =>
  createBroadcastOperations({ getClient, loadTenant, currentUserId, getTenantSlug: () => tenantSlug }).updateBroadcastRecipient(campaignId, externalConversationId, patch);
const teamAgentManagement = createTeamAgentManagement({ getClient });
export const { saveTeamAgent, updateTeamAgentStatus, removeTeamAgent } = teamAgentManagement;

// Mesmo encerramento do botão Encerrar das Conversas: passa pelo roteador do n8n, que registra o
// controle do atendimento no banco e libera a IA. Import tardio: integration.js lê variáveis do Vite.
async function closeConversationFromKanban({ tenantSlug, channelType, externalConversationId, contactName, sentByUser }) {
  const { sendN8nCommand } = await import('./services/integration.js');
  const result = await sendN8nCommand('close_conversation', {
    channel_type: channelType,
    external_conversation_id: externalConversationId,
    contact_name: contactName,
    message_text: 'Atendimento encerrado pela interface',
    sent_by_user: sentByUser,
    reason: 'Atendimento finalizado pelo Kanban',
  }, tenantSlug);
  return { event: requirePersistedClosure(result) };
}

export const moveKanbanCard = createMoveKanbanCard({ getClient, loadTenant, closeConversation: closeConversationFromKanban });

export { isEligibleForExternalOutbound };
