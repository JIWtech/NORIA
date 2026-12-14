import { asObject } from '../../utils/asObject.js';
import { normalizeStage } from '../conversations/conversationPresentation.js';
import { technicalEventPresentation } from '../conversations/technicalEventPresentation.js';
import { canonicalKanbanKey, normalizeKey } from './kanbanHelpers.js';
import { findKanbanColumn } from './stageResolution.js';
import { boardRolesFromColumns, candidatesForRole, detectKanbanRole, isClosedEvent, isPaymentReviewEvent } from './kanbanRoles.js';

export const HUMAN_KANBAN_COLUMNS = new Set(['aguardando_humano', 'com_humano', 'conversas_humanos', 'sales_human']);
export const AI_KANBAN_COLUMNS = new Set(['conversas_ia', 'novas_conversas', 'conversas_andamento']);

export function followUpStepLabel(stepKey) {
  const key = String(stepKey || '').trim().toLowerCase();
  if (!key) return '';
  if (key === '3h') return '3h';
  if (key === '24h' || key === '1d' || key === '1dia') return '1 dia';
  if (key === '15d' || key === '15dias') return '15 dias';
  return String(stepKey).trim();
}

export function extractFollowUpStepKey(event = {}) {
  const payloadStep = asObject(event?.raw_payload)?.follow_up?.step_key;
  if (payloadStep) return String(payloadStep).trim();
  const stageMatch = String(event?.stage || '').trim().match(/^follow[\s_-]*up\s+(.+)$/i);
  return stageMatch ? stageMatch[1].trim() : '';
}

export function followUpCardReason(stepLabel = '') {
  return stepLabel ? 'Aguardando retorno do cliente' : 'Follow-up enviado · aguardando retorno';
}

export function nextTeamReviewRequestedAt(previous, event) {
  const manualSent = event.direction === 'outbound' && event.service === 'manual_reply'
    && ['sent', 'delivered', 'read'].includes(event.delivery_status);
  if (isKanbanClosed(event) || manualSent) return null;
  if (event.direction === 'outbound' && asObject(event.raw_payload).team_review_requested === true) return previous || event.created_at || null;
  return previous || null;
}

export function isKanbanClosed(event) {
  return isClosedEvent(event);
}

export function isKanbanAssignedToHuman(event) {
  const payload = asObject(event?.raw_payload);
  return event?.sender_type === 'agent' || event?.service === 'manual_reply'
    || event?.service === 'conversation_assigned' || Boolean(payload.assignee);
}

export function isKanbanWaitingHuman(event) {
  const actions = asObject(event?.raw_payload).internal_actions;
  return Boolean(event?.handoff || actions?.ready_to_schedule || actions?.complaint_handoff)
    || event?.service === 'handoff_requested'
    || event?.ai_provider === 'human_lock'
    || normalizeStage(event?.stage) === 'Atendimento humano';
}

export function humanKanbanStage(event) {
  const target = canonicalKanbanKey(asObject(event?.raw_payload).kanban_transition?.to_column);
  if (HUMAN_KANBAN_COLUMNS.has(target)) return target;
  if (isKanbanAssignedToHuman(event)) return 'com_humano';
  if (isKanbanWaitingHuman(event)) return 'aguardando_humano';
  return '';
}

// Lead qualificado (card do Dashboard, regra geral de todos os tenants, 14/12/2026): a conversa foi para "Aguardando
// humano", tem sinal para verificar ou já passou os dados de um pedido. É um fato da conversa: continua valendo depois
// que a equipe assume ou finaliza.
const COLLECTED_DATA_SERVICES = new Set([
  'agendamento_pendente', 'appointment_request_confirmed', 'appointment_deposit_requested', 'appointment_payment_confirmed',
]);
const COLLECTED_DATA_STAGES = new Set(['aguardando_confirmacao', 'aguardando_sinal', 'agendamento_confirmado']);

export function isQualifiedLeadEvent(event) {
  if (!event || typeof event !== 'object' || technicalEventPresentation(event)) return false;
  if (event.service === 'contact_excluded' || event.ai_provider === 'contact_exclusion') return false;
  if (isPaymentReviewEvent(event)) return true;
  if (COLLECTED_DATA_SERVICES.has(event.service) || COLLECTED_DATA_STAGES.has(normalizeKey(event.stage))) return true;
  // Mensagem da cliente com a conversa já travada no humano (a equipe puxou a conversa): não é um encaminhamento.
  return event.ai_provider !== 'human_lock' && humanKanbanStage(event) === 'aguardando_humano';
}

export function findKanbanDestination(columns, candidates) {
  for (const candidate of candidates) {
    const column = findKanbanColumn(columns, candidate);
    if (column) return column;
  }
  return null;
}

// Candidatos de coluna para um evento: o papel vem do evento e a coluna do mapa do quadro (boardRoles).
// Sem mapa, o resultado é o mesmo do roteamento anterior (ver kanbanRoles.js).
export function conversationKanbanCandidates(event, context = {}) {
  return candidatesForRole(detectKanbanRole(event, context), context.boardRoles || boardRolesFromColumns(context.columns));
}

export function kanbanMoveBlockReason(card, target) {
  if (card?.isFollowUp || target === 'follow_ups') return 'As conversas em follow-up são movidas automaticamente após resposta, encaminhamento ou encerramento.';
  const closed = card?.isClosed || ['finalizadas', 'nao_compareceu'].includes(card?.targetColumnId);
  if (closed && target !== card.targetColumnId && !target.startsWith('sales_')) {
    return 'O atendimento está encerrado. Um novo contato reabre a conversa.';
  }
  const status = card?.appointmentStatus;
  if (target === 'verificar_sinal' && status !== 'payment_reported' && status !== 'aguardando_verificacao') {
    return 'Verificar sinal exige um pagamento informado para este agendamento.';
  }
  if (target === 'confirmar_agendamento' && status !== 'pending_confirmation') return 'Esta coluna exige um pedido de agendamento pendente.';
  if (target === 'agendamentos' && !['scheduled', 'confirmed', 'reserved', 'pending_payment'].includes(status)) {
    return 'Crie um agendamento pelo botão Agendar.';
  }
  if (target === 'nao_compareceu' && status !== 'no_show') return 'Use Registrar falta no agendamento.';
  return '';
}
