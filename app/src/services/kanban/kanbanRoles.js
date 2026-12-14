import { asObject } from '../../utils/asObject.js';
import { normalizeStage } from '../conversations/conversationPresentation.js';
import { isExplicitAiOwnershipTransition } from '../conversations/ownershipEvidence.js';
import { technicalEventPresentation } from '../conversations/technicalEventPresentation.js';
import { canonicalKanbanKey, normalizeKey } from './kanbanHelpers.js';
import { findKanbanColumn } from './stageResolution.js';
import { isClosedKanbanColumn } from './kanbanCardReason.js';

// Papel operacional do card: o que aconteceu na conversa, lido dos campos técnicos do evento
// (service, handoff, sender_type, ai_provider, close_reason, payment_signal). A coluna de cada papel é do
// tenant: vem de kanban_boards.settings.kanban_roles. Sem mapa, valem as listas abaixo, que reproduzem
// exatamente o roteamento anterior (tests/features/kanbanPlacementCharacterization.test.js).
// Contrato: docs/architecture/contrato_kanban_core_ext.md.

const AI_COLUMNS = new Set(['conversas_ia', 'novas_conversas', 'conversas_andamento']);
const OPERATIONAL_COLUMNS = new Set(['confirmar_agendamento', 'agendamentos', 'nao_compareceu', 'follow_ups']);
const DEFAULT_ABANDONED_AFTER_HOURS = 24;

const DEFAULT_CANDIDATES = Object.freeze({
  closed: ['finalizadas', 'conversas_andamento'],
  no_show: ['nao_compareceu', 'finalizadas', 'conversas_andamento'],
  payment_review: ['verificar_sinal', 'aguardando_humano'],
  ai_resumed: ['conversas_ia', 'conversas_andamento', 'novas_conversas'],
  human_waiting: ['aguardando_humano', 'com_humano', 'conversas_humanos'],
  human_assigned: ['com_humano', 'conversas_humanos', 'aguardando_humano'],
  technical_review: ['aguardando_humano', 'conversas_humanos', 'com_humano'],
  sale_completed: ['finalizadas', 'conversas_andamento'],
  appointment_confirmed: ['agendamentos'],
  follow_up_waiting: ['follow_ups'],
  abandoned: ['conversas_abandonadas'],
  in_progress: ['conversas_andamento', 'conversas_ia'],
  first_contact: ['conversas_ia', 'novas_conversas', 'conversas_andamento'],
  ai_active: ['conversas_ia', 'conversas_andamento', 'novas_conversas'],
});

const AI_INHERITS_ACTIVE = new Set(['ai_resumed', 'first_contact', 'in_progress']);

// Papéis que o quadro pode configurar. "keep" (não mover) e "labelled_stage" (etapa com nome próprio) não entram.
export const KANBAN_ROLES = new Set(Object.keys(DEFAULT_CANDIDATES));

// Sinal para verificar: a cliente informou o pagamento do sinal (coluna "Verificar Sinal").
export function isPaymentReviewEvent(event) {
  return canonicalKanbanKey(event?.stage) === 'verificar_sinal' || normalizeStage(event?.stage) === 'Sinal informado'
    || event?.service === 'pagamento_sinal' || event?.ai_provider === 'payment_signal'
    || Boolean(asObject(event?.raw_payload).payment_signal);
}

export function detectKanbanRole(event, {
  humanStage, isFirstContact, direction, paymentResolved, columns, live = false, waitingForFollowUp = false, resumedFromFollowUp = false,
} = {}) {
  const payload = asObject(event?.raw_payload);
  const stage = normalizeStage(event?.stage);
  const key = canonicalKanbanKey(event?.stage);
  if (isClosedEvent(event)) return { role: payload.close_reason === 'no_show' ? 'no_show' : 'closed' };
  const paymentEvent = isPaymentReviewEvent(event);
  if (paymentEvent && !paymentResolved) return { role: 'payment_review' };
  if (isExplicitAiOwnershipTransition(event)) return { role: 'ai_resumed' };
  if (humanStage) return humanStage === 'aguardando_humano' ? { role: 'human_waiting' } : { role: 'human_assigned', humanStage };
  if (technicalEventPresentation(event)) return { role: 'technical_review' };
  if (stage === 'Venda concluida') return { role: 'sale_completed' };
  if (stage === 'Agendamento confirmado') return { role: 'appointment_confirmed' };
  if (waitingForFollowUp && findKanbanColumn(columns, 'follow_ups')) return { role: 'follow_up_waiting' };
  const createdAt = Date.parse(event?.created_at || '');
  const configuredHours = Number(payload.kanban_abandoned_after_hours);
  const idleHours = Number.isFinite(configuredHours) && configuredHours > 0 ? configuredHours : DEFAULT_ABANDONED_AFTER_HOURS;
  if (!live && ['inbound', 'outbound'].includes(direction) && (!key || AI_COLUMNS.has(key))
    && findKanbanColumn(columns, 'conversas_abandonadas') && Date.now() - createdAt > idleHours * 3600000) {
    return { role: 'abandoned' };
  }
  if (normalizeKey(event?.stage) === 'conversas_andamento') return { role: 'in_progress' };
  if (key && !paymentEvent && !OPERATIONAL_COLUMNS.has(key) && key !== 'conversas_andamento') {
    // Etiqueta de coluna da IA ("Conversas IA") ou etiqueta técnica sem coluna no quadro ("Pipeline", "Buffering"):
    // é o papel da IA. labelledKey guarda a etiqueta para que, sem mapa, os candidatos sejam os mesmos de antes.
    // Sem a lista de colunas não dá para saber se a etiqueta tem coluna própria: mantém a regra antiga.
    const knownBoard = Array.isArray(columns) && columns.length > 0;
    const aiLabel = AI_COLUMNS.has(key) || (knownBoard && !findKanbanColumn(columns, key));
    if (knownBoard && aiLabel) {
      if (live) return AI_COLUMNS.has(key) ? { role: 'ai_active', labelledKey: key, live: true } : { role: 'keep' };
      return { role: isFirstContact && direction !== 'outbound' ? 'first_contact' : 'ai_active', labelledKey: key };
    }
    return live ? { role: 'labelled_stage', stageKey: key, live: true } : { role: 'labelled_stage', stageKey: key };
  }
  if (live && key === 'conversas_andamento' && !paymentEvent) return { role: 'keep' };
  if (live) return resumedFromFollowUp ? { role: 'ai_resumed' } : { role: 'keep' };
  return { role: isFirstContact && direction !== 'outbound' ? 'first_contact' : 'ai_active' };
}

// Candidatos em ordem: a coluna configurada no quadro vem primeiro; a lista padrão fica como reserva,
// para que uma chave inexistente no quadro nunca deixe o card sem coluna.
export function candidatesForRole(detected = {}, boardRoles = {}) {
  const { role, stageKey, humanStage, labelledKey, live } = detected;
  if (role === 'keep') return [];
  const labelledTail = (key) => (live ? [key] : [key, 'conversas_ia', 'conversas_andamento', 'novas_conversas']);
  if (role === 'labelled_stage') return labelledTail(stageKey);
  if (!KANBAN_ROLES.has(role)) return [];
  let defaults = DEFAULT_CANDIDATES[role];
  if (labelledKey) defaults = labelledTail(labelledKey);
  else if (role === 'human_assigned' && humanStage) defaults = [humanStage, ...DEFAULT_CANDIDATES.human_assigned];
  const own = Array.isArray(boardRoles?.[role]) ? boardRoles[role] : (boardRoles?.[role] ? [boardRoles[role]] : []);
  // Papéis da IA sem coluna própria herdam a de "IA ativa": o quadro que só configura a coluna da IA recebe nela
  // também a retomada, o primeiro contato e a conversa em andamento.
  const inherited = !own.length && AI_INHERITS_ACTIVE.has(role) && Array.isArray(boardRoles?.ai_active) ? boardRoles.ai_active : [];
  return [...new Set([...own, ...inherited, ...defaults])];
}

// Mapa papel → coluna do quadro padrão (kanban_boards.settings.kanban_roles). Entradas inválidas são ignoradas.
export function readBoardKanbanRoles(board) {
  const raw = asObject(asObject(board?.settings).kanban_roles);
  const roles = {};
  for (const [role, value] of Object.entries(raw)) {
    if (!KANBAN_ROLES.has(role)) continue;
    const keys = (Array.isArray(value) ? value : [value])
      .filter((item) => typeof item === 'string' && item.trim())
      .map((item) => normalizeKey(item))
      .filter(Boolean);
    if (keys.length) roles[role] = keys;
  }
  return roles;
}

// Dono que a coluna do mapa não pode ter, por papel: a conversa com humano não vai para coluna da IA, a da IA não vai
// para coluna humana, e o encerramento só vai para coluna neutra.
const HUMAN_ROLES = new Set(['human_waiting', 'human_assigned', 'technical_review', 'payment_review']);
const AI_ROLES = new Set(['ai_active', 'first_contact', 'ai_resumed', 'in_progress']);
const CLOSED_ROLES = new Set(['closed', 'no_show', 'sale_completed']);

function ownerAllowed(role, ownerRole) {
  const owner = ownerRole || 'neutral';
  if (HUMAN_ROLES.has(role)) return owner !== 'ai';
  if (AI_ROLES.has(role)) return owner !== 'human';
  if (CLOSED_ROLES.has(role)) return owner === 'neutral';
  return true;
}

// Colunas com regra própria no painel (movimento bloqueado ou dependente de agendamento): pelo mapa, só recebem
// o próprio papel. "Confirmar agendamento" não tem papel; só o pedido de agendamento coloca card lá.
const SPECIAL_COLUMN_ROLES = Object.freeze({
  verificar_sinal: 'payment_review',
  agendamentos: 'appointment_confirmed',
  follow_ups: 'follow_up_waiting',
  conversas_abandonadas: 'abandoned',
  nao_compareceu: 'no_show',
  confirmar_agendamento: null,
});

function specialColumnAllowed(role, column) {
  const key = canonicalKanbanKey(column.automationKey || column.automation_key || column.id);
  // Coluna de encerramento ("Finalizadas") marca o card como encerrado: só recebe papel de encerramento.
  if (isClosedKanbanColumn(key) && !CLOSED_ROLES.has(role)) return false;
  return !Object.prototype.hasOwnProperty.call(SPECIAL_COLUMN_ROLES, key) || SPECIAL_COLUMN_ROLES[key] === role;
}

// Mantém só as chaves do mapa que existem no quadro e combinam com o dono da coluna (owner_role) e com as colunas
// de regra própria.
export function validateBoardRoles(roles = {}, columns = []) {
  const valid = {};
  for (const [role, keys] of Object.entries(roles)) {
    // Guarda a chave da coluna encontrada (não o texto do mapa), para as regras que comparam pela chave.
    const kept = keys
      .map((key) => findKanbanColumn(columns, key))
      .filter((column) => column && ownerAllowed(role, column.ownerRole || column.owner_role) && specialColumnAllowed(role, column))
      .map((column) => column.automationKey || column.automation_key || column.id);
    if (kept.length) valid[role] = [...new Set(kept)];
  }
  return valid;
}

// Grupos de colunas usados pelas regras secundárias (dono, reabertura, agendamento, pedido aberto). Sem mapa, são as
// listas fixas de antes; com mapa, incluem as colunas configuradas para os papéis do grupo.
const LEGACY_AI_COLUMNS = ['conversas_ia', 'novas_conversas', 'conversas_andamento'];
const LEGACY_HUMAN_COLUMNS = ['aguardando_humano', 'com_humano', 'conversas_humanos'];
const LEGACY_UNASSIGNED_COLUMNS = ['aguardando_humano', 'conversas_abandonadas'];

const mappedKeys = (boardRoles, roles) => roles.flatMap((role) => boardRoles?.[role] || []);

// Colunas em que a IA conduz (ex.: o agendamento confirmado e futuro puxa o card que está nelas).
export function aiColumnKeys(boardRoles = {}) {
  return new Set([...LEGACY_AI_COLUMNS, ...mappedKeys(boardRoles, [...AI_ROLES])]);
}

// Coluna da IA para onde vai o card sem destino próprio (reabertura, retomada, histórico). A do mapa vem primeiro.
export function aiFallbackCandidates(boardRoles = {}) {
  return [...new Set([...mappedKeys(boardRoles, ['ai_active', 'ai_resumed', 'first_contact', 'in_progress']), ...LEGACY_AI_COLUMNS])];
}

// Colunas com a conversa nas mãos da equipe (o pedido de agendamento aberto não puxa o card delas).
export function humanColumnKeys(boardRoles = {}) {
  // payment_review fica de fora: ele pode apontar para "Verificar Sinal", que não é coluna da equipe.
  return new Set([...LEGACY_HUMAN_COLUMNS, ...mappedKeys(boardRoles, ['human_waiting', 'human_assigned', 'technical_review'])]);
}

// Colunas de espera, sem responsável: aguardando a equipe, revisão técnica e abandonadas.
export function unassignedColumnKeys(boardRoles = {}) {
  return new Set([...LEGACY_UNASSIGNED_COLUMNS, ...mappedKeys(boardRoles, ['human_waiting', 'technical_review'])]);
}

// O mapa viaja junto das colunas do quadro (eventsToKanban.buildKanbanColumns), para que a carga completa e o
// tempo real, que recebe as mesmas colunas, usem sempre o mesmo mapa.
export function boardRolesFromColumns(columns) {
  if (!Array.isArray(columns)) return {};
  return columns.find((column) => column?.kanbanRoles)?.kanbanRoles || {};
}

// Evento que encerra a conversa no Kanban. "Negócio fechado" (sales_closed) da Genesis não é encerramento.
export function isClosedEvent(event) {
  return event?.service === 'conversation_closed'
    || event?.ai_provider === 'conversation_closed'
    || event?.delivery_status === 'closed'
    || asObject(event?.raw_payload).event_type === 'conversation_closed'
    || (canonicalKanbanKey(event?.stage) !== 'sales_closed' && normalizeStage(event?.stage) === 'Finalizado');
}
