import React, { memo, useCallback, useState, useRef, useEffect, useMemo } from 'react';
import {
  AlertCircle,
  Ban,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  Copy,
  ExternalLink,
  GripVertical,
  MessageCircle,
  RefreshCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { SiInstagram, SiTelegram, SiWhatsapp } from 'react-icons/si';

import {
  useHorizontalMouseDragScroll,
  useKanbanDragAutoScroll,
  useKanbanWheelScroll,
} from '../hooks/useKanbanScroll';

import { NoriaSelect } from '../../../components/NoriaSelect';
import { ChannelIcon, getChannelClass } from '../../../components/ui/ChannelIcon';
import { ContactAvatar } from '../../../components/ui/ContactAvatar';
import { windowItems, KANBAN_CARDS_PAGE } from '../../../utils/renderWindow.js';
import { ListLoadMore } from '../../../components/ui/ListLoadMore.jsx';
import { SkeletonLine } from '../../../components/ui/Skeletons';

import {
  getKanbanColumnKind,
  getStageLabel,
  getTenantSchedulingLink,
  orderKanbanColumnsForTenant,
  validateKanbanOrderProposal,
} from '../../../dataService';
import { markAppointmentOutcome } from '../../../services/appointments/outcomeActions.js';
import { useDepositRequired } from '../../appointments/utils/useDepositRequired';
import { APPOINTMENT_OUTCOME_ACTIONS, AppointmentOutcomeActions } from '../../appointments/components/AppointmentOutcomeActions.jsx';
import { AppointmentRequestActions } from './AppointmentRequestActions.jsx';
import { DeliveryCheck } from './DeliveryCheck.jsx';
import { appointmentRequestErrorMessage, signalDeliveryCheckable, slotProposalSuggestionEnabled } from '../../../services/appointments/appointmentRequest.js';
import { slotProposalBadge } from '../../../services/appointments/slotProposalStatus.js';
import { NoShowMessageDialog } from '../../appointments/components/NoShowMessageDialog.jsx';
import { RescheduleInviteDialog } from '../../appointments/components/RescheduleInviteDialog.jsx';
import { AppointmentConfirmDialog } from '../../appointments/components/AppointmentConfirmDialog.jsx';
import { appointmentFromKanbanCard, noShowFlow, noShowMessageConfig } from '../../../services/appointments/noShowMessage.js';
import { appointmentActionsFor } from '../../../services/appointments/appointmentActions.js';
import { noticeState } from '../../appointments/components/cancellationFlow.js';
import { AppointmentCancelDialog } from '../../appointments/components/AppointmentCancelDialog.jsx';
import { AppointmentDetails } from './AppointmentDetails.jsx';
import { KanbanCardMenu } from './KanbanCardMenu.jsx';
import { kanbanColumnPresentation } from '../../../services/kanban/kanbanColumnPresentation.js';
import { canFinishConversationFromCard, kanbanCardActionMode, kanbanCardLabels } from '../../../services/kanban/kanbanCardReason.js';
import { kanbanMoveBlockReason } from '../../../services/kanban/cardRouting.js';
import { shouldOfferScheduleAction } from '../../../services/kanban/kanbanScheduleAction.js';
import {
  availableOutcomes,
  isDepositRequired,
  isOutcomeTrackingEnabled,
} from '../../../services/appointments/appointmentOutcome.js';

import {
  applyKanbanFlowOrder,
  requestKanbanFlowSuggestion,
  sendN8nCommand,
} from '../../../services/integration.js';

import { CHANNEL_OPTIONS } from '../../../services/tenants/tenantAccess.js';
import {
  KANBAN_OWNER_FILTERS,
  kanbanAgentFilterValue,
  matchesKanbanOwnerFilter,
} from '../../../services/kanban/kanbanFilters';
import { formatConversationPreview } from '../../../utils/audioUtils';
import { AWAITING_OUTCOME_COLUMN, withAppointmentOutcomeColumn } from '../../../services/kanban/appointmentOutcomeColumns.js';
import { useAppointmentClock } from '../../appointments/utils/useAppointmentClock.js';

export function Kanban({
  allowedChannels = CHANNEL_OPTIONS.map(c => c.id),
  kanbanColumns = [],
  tenantName = '',
  agentsList = [],
  tenantSlug,
  tenantSettings = null,
  onChanged,
  onOpenChat,
  onOpenAppointment,
  onMoveCard,
  onOrderApplied,
  onFinishConversation,
  focusedCardId,
  onCardFocused,
  ready = true,
  olderConversations = null,
}) {
  const [agentFilter, setAgentFilter] = useState(KANBAN_OWNER_FILTERS.ALL);
  // Cards desenhados por coluna (janela): colunas grandes mostram uma página e crescem com "Mostrar mais".
  const [cardLimits, setCardLimits] = useState({});
  const [channelFilter, setChannelFilter] = useState('todos');
  const [kanbanCardTransition, setKanbanCardTransition] = useState('idle');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmingCardId, setConfirmingCardId] = useState('');
  const [outcomeCardId, setOutcomeCardId] = useState('');
  const [noShowTarget, setNoShowTarget] = useState(null);
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [cancellingCard, setCancellingCard] = useState(null);
  const [kanbanActionStatus, setKanbanActionStatus] = useState('');
  // Recurso por tenant (settings.appointment_outcome_tracking): os demais clientes não veem nada novo.
  const outcomeTracking = isOutcomeTrackingEnabled(tenantSettings);
  const appointmentNow = useAppointmentClock();
  // Só a coluna "Aguardando desfecho" depende da hora; sem ela, o minuto que passa não refaz as colunas.
  const outcomeColumnNow = outcomeTracking ? appointmentNow : null;
  const depositIndex = useDepositRequired(outcomeTracking ? tenantSlug : '', kanbanColumns);
  const [draggingCardId, setDraggingCardId] = useState(null);
  const [dragOverColumnId, setDragOverColumnId] = useState(null);
  const [activeColumnId, setActiveColumnId] = useState('');
  const [flowProposal, setFlowProposal] = useState(null);
  const [flowToast, setFlowToast] = useState('');
  const [flowStatus, setFlowStatus] = useState('idle');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const toolbarRef = useRef(null);
  const boardRef = useRef(null);
  const columnRefs = useRef(new Map());
  const draggedCardRef = useRef(null);
  const dragOverColumnIdRef = useRef(null);
  const channelTransitionTimersRef = useRef({ exit: null, enter: null });
  const pendingChannelFilterRef = useRef(null);

  const updateDragOverColumn = useCallback((nextColumnId) => {
    if (dragOverColumnIdRef.current === nextColumnId) return;
    dragOverColumnIdRef.current = nextColumnId;
    setDragOverColumnId(nextColumnId);
  }, []);

  const clearActiveColumn = useCallback(() => {
    setActiveColumnId((prev) => (prev ? '' : prev));
  }, []);

  useHorizontalMouseDragScroll(boardRef, { blockInteractiveTargets: true });
  useKanbanDragAutoScroll(boardRef, Boolean(draggingCardId), updateDragOverColumn);
  useKanbanWheelScroll(boardRef);

  useEffect(() => () => {
    const timers = channelTransitionTimersRef.current;
    if (timers.exit) window.clearTimeout(timers.exit);
    if (timers.enter) window.clearTimeout(timers.enter);
  }, []);

  useEffect(() => {
    if (!flowToast) return undefined;
    const timeout = window.setTimeout(() => setFlowToast(''), 4000);
    return () => window.clearTimeout(timeout);
  }, [flowToast]);

  useEffect(() => {
    if (!filtersOpen) return undefined;
    const handlePointerDown = (event) => {
      const target = event.target;
      if (toolbarRef.current?.contains(target)) return;
      if (target?.closest?.('.noria-select-content, [data-radix-popper-content-wrapper]')) return;
      setFiltersOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setFiltersOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [filtersOpen]);

  const activeFiltersCount = (channelFilter !== 'todos' ? 1 : 0)
    + (agentFilter !== KANBAN_OWNER_FILTERS.ALL ? 1 : 0)
    + (olderConversations?.shown ? 1 : 0);

  const handleKanbanChannelChange = (nextChannel) => {
    if (pendingChannelFilterRef.current === nextChannel) return;

    const timers = channelTransitionTimersRef.current;
    if (timers.exit) window.clearTimeout(timers.exit);
    if (timers.enter) window.clearTimeout(timers.enter);
    timers.exit = null;
    timers.enter = null;

    if (nextChannel === channelFilter) {
      pendingChannelFilterRef.current = null;
      setKanbanCardTransition('idle');
      return;
    }

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      pendingChannelFilterRef.current = null;
      setChannelFilter(nextChannel);
      setKanbanCardTransition('idle');
      return;
    }

    pendingChannelFilterRef.current = nextChannel;
    setKanbanCardTransition('exiting');
    timers.exit = window.setTimeout(() => {
      setChannelFilter(nextChannel);
      pendingChannelFilterRef.current = null;
      setKanbanCardTransition('entering');
      timers.enter = window.setTimeout(() => {
        setKanbanCardTransition('idle');
        timers.enter = null;
      }, 180);
      timers.exit = null;
    }, 110);
  };

  const schedulingUrl = getTenantSchedulingLink(tenantSlug);

  const orderedColumns = useMemo(
    () => orderKanbanColumnsForTenant(kanbanColumns || [], tenantSlug),
    [kanbanColumns, tenantSlug],
  );

  async function handleSuggestKanbanFlow() {
    const boardId = orderedColumns[0]?.boardId;
    if (!boardId || !orderedColumns.length) {
      setFlowToast('Não foi possível organizar o fluxo deste tenant agora.');
      return;
    }
    setFlowStatus('loading');
    setFlowToast('');
    try {
      const result = await requestKanbanFlowSuggestion({
        boardId,
        tenantName,
        columns: orderedColumns.map((column) => ({
          name: column.title,
          automationKey: column.automationKey || column.id,
          kind: getKanbanColumnKind(column),
          description: getColumnPresentation(column).description,
        })),
      }, tenantSlug);
      const proposal = validateKanbanOrderProposal(orderedColumns, result?.proposal || result);
      if (!proposal.valid) throw new Error('A sugestão da IA não contém exatamente as colunas deste Kanban.');
      setFlowProposal(proposal);
      setFlowStatus('review');
    } catch (error) {
      console.error('Falha ao sugerir organização do Kanban:', error);
      setFlowToast('Não foi possível organizar o fluxo agora. Tente novamente.');
      setFlowStatus('idle');
    }
  }

  async function handleApplyKanbanFlow() {
    if (!flowProposal?.valid) return;
    const boardId = orderedColumns[0]?.boardId;
    setFlowStatus('applying');
    setFlowToast('');
    try {
      await applyKanbanFlowOrder({ boardId, orderedAutomationKeys: flowProposal.orderedAutomationKeys }, tenantSlug);
      onOrderApplied?.(flowProposal.orderedAutomationKeys);
      setFlowProposal(null);
      setFlowStatus('idle');
      setKanbanActionStatus('Organização do fluxo salva para este tenant.');
      onChanged?.();
    } catch (error) {
      console.error('Falha ao aplicar organização do Kanban:', error);
      setFlowToast('Não foi possível salvar a organização do fluxo. Tente novamente.');
      setFlowStatus('review');
    }
  }

  const copySchedulingLink = useCallback(async (link) => {
    try {
      await navigator.clipboard.writeText(link);
      setKanbanActionStatus('Link de agendamento copiado.');
    } catch {
      setKanbanActionStatus('Não foi possível copiar o link de agendamento.');
    }
  }, []);

  // Com resolution ('delivered' ou 'not_delivered'), só registra a conferência da entrega; sem ela, confirma e envia.
  const confirmSignal = useCallback(async (card, resolution = '') => {
    if (!card?.appointmentId || confirmingCardId) return;
    setConfirmingCardId(card.id);
    setKanbanActionStatus('');
    try {
      await sendN8nCommand('confirm_payment_signal', {
        appointment_id: card.appointmentId,
        channel_type: card.channelType || card.channel?.toLowerCase() || 'telegram',
        external_conversation_id: card.externalConversationId,
        contact_name: card.title,
        sent_by_user: (agentsList?.length === 1 ? agentsList[0]?.name : null) || 'Operador NORIA',
        ...(resolution ? { uncertain_resolution: resolution } : {}),
      }, tenantSlug);
      setKanbanActionStatus(resolution === 'not_delivered' ? 'Anotado. Confirme o sinal de novo para enviar a mensagem.'
        : resolution ? 'Sinal confirmado.' : 'Sinal confirmado e mensagem enviada ao cliente.');
      await onChanged?.();
    } catch (error) {
      setKanbanActionStatus(appointmentRequestErrorMessage(error, 'Não foi possível confirmar o sinal.'));
      await onChanged?.();
    } finally {
      setConfirmingCardId('');
    }
  }, [agentsList, confirmingCardId, onChanged, tenantSlug]);

  const handleConfirmSignal = useCallback((card) => {
    if (!card?.appointmentId || confirmingCardId) return;
    setConfirmation({
      title: 'Confirmar sinal',
      message: 'Confirmar pagamento do sinal e concluir esta etapa?',
      confirmLabel: 'Confirmar sinal',
      onConfirm: () => confirmSignal(card),
    });
  }, [confirmSignal, confirmingCardId]);

  const markOutcome = useCallback(async (card, outcome) => {
    if (!card?.appointmentId || outcomeCardId) return;
    setOutcomeCardId(card.id);
    setKanbanActionStatus('');
    try {
      const result = await markAppointmentOutcome(card.appointmentId, outcome);
      setKanbanActionStatus(outcome === 'no_show'
        ? (result?.closed_conversation ? 'Falta registrada e conversa encerrada.' : 'Falta registrada.')
        : 'Comparecimento registrado.');
      await onChanged?.();
    } catch (error) {
      setKanbanActionStatus(error.message || 'Não foi possível registrar o desfecho.');
    } finally {
      setOutcomeCardId('');
    }
  }, [onChanged, outcomeCardId]);

  const handleMarkOutcome = useCallback((card, outcome) => {
    if (!card?.appointmentId || outcomeCardId) return;
    const noShowAppointment = outcome === 'no_show' ? appointmentFromKanbanCard(card) : null;
    if (noShowFlow(tenantSettings) === 'pix_message' && noShowAppointment && noShowMessageConfig(tenantSettings, noShowAppointment).enabled) {
      setNoShowTarget(noShowAppointment);
      return;
    }
    const message = outcome === 'no_show'
      ? 'Registrar a falta neste agendamento?'
      : 'Registrar presença neste agendamento?';
    setConfirmation({
      title: outcome === 'no_show' ? 'Registrar falta' : 'Registrar comparecimento',
      message,
      confirmLabel: outcome === 'no_show' ? 'Registrar falta' : 'Registrar comparecimento',
      onConfirm: () => markOutcome(card, outcome),
    });
  }, [markOutcome, outcomeCardId, tenantSettings, tenantSlug]);
  const hasAgendamentosColumn = kanbanColumns.some((column) => (column.automationKey || column.id) === 'agendamentos');
  // Símbolo, cor, rótulo curto e descrição vêm da coluna no banco (kanban_columns, migração 032).
  const getColumnPresentation = (column = {}) => kanbanColumnPresentation(column);

  const filteredColumns = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const displayColumns = outcomeColumnNow === null ? orderedColumns : withAppointmentOutcomeColumn(orderedColumns, outcomeColumnNow);
    return displayColumns.map((col) => {
      const cards = (col?.cards || []).filter((card) => {
        const ownerStr = String(card?.owner || '');
        const channelStr = String(card?.channelType || card?.channel || '').toLowerCase();
        const matchesQuery =
          !query ||
          [
            card?.title,
            card?.subtitle,
            card?.appointmentContactName,
            card?.appointmentTitle,
            ownerStr,
            card?.ownerKind === 'ai' ? 'Assistente IA Atendimento por IA' : '',
            card?.channel,
            card?.aiReason,
            card?.isFollowUp ? (card?.followUpLabel ? `Follow-up ${card.followUpLabel}` : 'Follow-up enviado') : '',
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(query);
        const matchesAgent = matchesKanbanOwnerFilter(card, agentFilter);
        const matchesChannel =
          channelFilter === 'todos' || channelStr.includes(channelFilter);
        return card.id === focusedCardId || (matchesQuery && matchesAgent && matchesChannel);
      });
      return { ...col, cards };
    });
  }, [orderedColumns, agentFilter, channelFilter, searchQuery, focusedCardId, outcomeColumnNow]);

  useEffect(() => {
    if (!focusedCardId || !ready) return;
    const card = boardRef.current?.querySelector('[data-notification-focus]');
    if (card) {
      setAgentFilter(KANBAN_OWNER_FILTERS.ALL);
      setChannelFilter('todos');
      setSearchQuery('');
      card.scrollIntoView({ block: 'nearest', inline: 'center' });
      card.focus({ preventScroll: true });
    }
    onCardFocused?.();
  }, [focusedCardId, onCardFocused, ready]);

  useEffect(() => {
    if (activeColumnId && !filteredColumns.some((column) => column.id === activeColumnId)) {
      setActiveColumnId('');
    }
  }, [activeColumnId, filteredColumns]);

  function scrollToColumn(columnId) {
    const board = boardRef.current;
    const column = columnRefs.current.get(columnId);
    if (!board || !column) return;

    const boardBounds = board.getBoundingClientRect();
    const columnBounds = column.getBoundingClientRect();
    const maxScrollLeft = Math.max(0, board.scrollWidth - board.clientWidth);
    const targetLeft = Math.min(
      maxScrollLeft,
      Math.max(0, board.scrollLeft + columnBounds.left - boardBounds.left - 10),
    );

    board.scrollTo({
      left: targetLeft,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
    setActiveColumnId(columnId);
  }

  const handleDragStart = useCallback((e, card, column) => {
    draggedCardRef.current = { card, sourceColumnId: column.id };
    setDraggingCardId(card.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', card.id);
    const article = e.currentTarget.closest('.kanban-card');
    if (article) {
      const { left, top } = article.getBoundingClientRect();
      e.dataTransfer.setDragImage(article, e.clientX - left, e.clientY - top);
    }
  }, []);

  const handleDragEnd = useCallback(() => {
    draggedCardRef.current = null;
    setDraggingCardId(null);
    updateDragOverColumn(null);
  }, [updateDragOverColumn]);

  const handleDragOver = useCallback((e) => {
    if (!draggedCardRef.current) return;
    e.preventDefault();
    const columnId = e.target.closest?.('[data-column-id]')?.dataset.columnId || null;
    e.dataTransfer.dropEffect = columnId ? 'move' : 'none';
    if (columnId) updateDragOverColumn(columnId);
  }, [updateDragOverColumn]);

  const handleDragLeave = useCallback((e) => {
    if (draggedCardRef.current && !e.currentTarget.contains(e.relatedTarget)) {
      updateDragOverColumn(null);
    }
  }, [updateDragOverColumn]);

  const handleDrop = (e) => {
    const move = draggedCardRef.current;
    if (!move) return;
    e.preventDefault();
    const columnId = e.target.closest?.('[data-column-id]')?.dataset.columnId;
    const targetColumn = filteredColumns.find(column => String(column.id) === columnId);
    handleDragEnd();
    if (targetColumn && (targetColumn.automationKey || targetColumn.id) !== AWAITING_OUTCOME_COLUMN && move.sourceColumnId !== targetColumn.id) {
      const target = targetColumn.automationKey || targetColumn.id;
      const blockReason = kanbanMoveBlockReason(move.card, target);
      if (blockReason) {
        setKanbanActionStatus(blockReason);
        return;
      }
      onMoveCard?.(move.card, target, targetColumn);
    }
  };

  return (
    <section className="kanban-page">
      <div className="kanban-toolbar-wrap" ref={toolbarRef}>
        <div className="kanban-toolbar">
          <div className="kanban-toolbar-top">
            <div className="kanban-toolbar-search-group">
              <div className="search-box">
                <Search size={15} />
                <input
                  placeholder="Buscar contato..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>
            <button
              type="button"
              className={`secondary-button kanban-filters-toggle ${filtersOpen ? 'is-open' : ''}`}
              aria-expanded={filtersOpen}
              aria-controls="kanban-filters-panel"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <SlidersHorizontal size={15} aria-hidden="true" />
              <span>Filtros</span>
              {activeFiltersCount > 0 && <strong className="kanban-filters-badge">{activeFiltersCount}</strong>}
              <ChevronDown size={14} className="kanban-filters-chevron" aria-hidden="true" />
            </button>
          </div>

          <div
            id="kanban-filters-panel"
            className="kanban-toolbar-controls"
            data-open={filtersOpen ? 'true' : 'false'}
          >
            <div className="kanban-toolbar-filter-group kanban-toolbar-channel-group">
              <span className="filter-label">Canais</span>
              <div className="chips">
                <button
                  type="button"
                  className={`chip kanban-filter-control channel-all ${channelFilter === 'todos' ? 'active' : ''}`}
                  onClick={() => handleKanbanChannelChange('todos')}
                >
                  Todos os canais
                </button>
                {allowedChannels.includes('whatsapp') && <button
                  type="button"
                  className={`chip kanban-filter-control channel-whatsapp ${channelFilter === 'whatsapp' ? 'active' : ''}`}
                  onClick={() => handleKanbanChannelChange(channelFilter === 'whatsapp' ? 'todos' : 'whatsapp')}
                >
                  <SiWhatsapp className="kanban-brand-icon kanban-brand-icon--whatsapp" size={14} aria-hidden="true" /> WhatsApp
                </button>}
                {allowedChannels.includes('telegram') && <button
                  type="button"
                  className={`chip kanban-filter-control channel-telegram ${channelFilter === 'telegram' ? 'active' : ''}`}
                  onClick={() => handleKanbanChannelChange(channelFilter === 'telegram' ? 'todos' : 'telegram')}
                >
                  <SiTelegram className="kanban-brand-icon kanban-brand-icon--telegram" size={14} aria-hidden="true" /> Telegram
                </button>}
                {allowedChannels.includes('instagram') && <button
                  type="button"
                  className={`chip kanban-filter-control channel-instagram ${channelFilter === 'instagram' ? 'active' : ''}`}
                  onClick={() => handleKanbanChannelChange(channelFilter === 'instagram' ? 'todos' : 'instagram')}
                >
                  <SiInstagram className="kanban-brand-icon kanban-brand-icon--instagram" size={14} aria-hidden="true" /> Instagram
                </button>}
              </div>
            </div>

            <div className="kanban-toolbar-filter-group kanban-toolbar-agents-row">
              <span className="filter-label">Responsável</span>
              <NoriaSelect
                value={agentFilter}
                onValueChange={setAgentFilter}
                options={[
                  { value: KANBAN_OWNER_FILTERS.ALL, label: 'Todos' },
                  { value: KANBAN_OWNER_FILTERS.AI, label: 'Assistente IA' },
                  ...agentsList
                    .filter((agent) => agent?.id && agent?.name)
                    .map((agent) => ({ value: kanbanAgentFilterValue(agent.id), label: agent.name })),
                ]}
                ariaLabel="Filtrar por responsável"
                icon={UserRound}
                className="kanban-owner-select"
                contentClassName="kanban-owner-select-content"
              />
            </div>
            <div className="kanban-toolbar-actions">
              <button
                type="button"
                className="secondary-button kanban-ai-flow-button"
                onClick={() => { setFiltersOpen(false); handleSuggestKanbanFlow(); }}
                disabled={flowStatus === 'loading' || flowStatus === 'applying' || !orderedColumns[0]?.boardId}
              >
                {flowStatus === 'loading' ? <><RefreshCcw className="kanban-ai-flow-icon spin" size={15} /> Analisando fluxo...</> : <><Sparkles className="kanban-ai-flow-icon" size={15} /> Organizar fluxo com IA</>}
              </button>
              {olderConversations && (
                <button type="button" className="secondary-button kanban-older-toggle" aria-pressed={olderConversations.shown}
                  title="Conversas sem atividade há mais de 30 dias"
                  onClick={() => olderConversations.toggle()}>
                  {olderConversations.shown ? 'Ocultar conversas antigas' : 'Mostrar conversas antigas'}
                </button>
              )}
            </div>
          </div>
          {kanbanActionStatus && <small className="kanban-action-status">{kanbanActionStatus}</small>}
        </div>
      </div>

      {flowProposal && (
        <section className="card" aria-live="polite">
          <h3>Proposta de organização do fluxo</h3>
          <div className="split-grid">
            <div><strong>Ordem atual</strong><ol>{orderedColumns.map((column) => <li key={column.id}>{column.title}</li>)}</ol></div>
            <div><strong>Sugestão da IA</strong><ol>{flowProposal.orderedAutomationKeys.map((key) => <li key={key}>{orderedColumns.find((column) => (column.automationKey || column.id) === key)?.title || getStageLabel(key, { kanbanColumns: orderedColumns, tenantSettings, tenantSlug })}</li>)}</ol></div>
          </div>
          {flowProposal.reasoning && <p>{flowProposal.reasoning}</p>}
          <div className="row-actions">
            <button type="button" className="secondary-button" onClick={() => { setFlowProposal(null); setFlowStatus('idle'); }}>Cancelar</button>
            <button type="button" className="primary-button" onClick={handleApplyKanbanFlow} disabled={flowStatus === 'applying'}>{flowStatus === 'applying' ? <><RefreshCcw className="spin" size={16} /> Aplicando...</> : 'Aplicar organização'}</button>
          </div>
        </section>
      )}
      {flowToast && (
        <div className="toast-notification" role="status">
          <AlertCircle size={18} color="#fca5a5" />
          <span>{flowToast}</span>
        </div>
      )}

      <div className="stage-navigation-wrapper">
        <div className="kanban-stage-navigation" aria-label="Navegação rápida entre etapas">
          <div className="kanban-stage-shortcuts">
            {filteredColumns.map((column) => {
              const presentation = getColumnPresentation(column);
              const ShortcutIcon = presentation.Icon;
              return (
                <button
                  key={column.id}
                  type="button"
                  className={`kanban-stage-shortcut kanban-stage-shortcut--${presentation.tone} has-tone tone-${presentation.tone} ${activeColumnId === column.id ? 'active' : ''}`}
                  onClick={() => scrollToColumn(column.id)}
                  title={`Ir para ${column.title}`}
                  aria-label={`Ir para etapa ${column.title}`}
                  aria-current={activeColumnId === column.id ? 'location' : undefined}
                >
                  <ShortcutIcon className="kanban-stage-shortcut-icon" size={17} aria-hidden="true" />
                  <span>{presentation.shortLabel}</span>
                  <strong>{ready ? column.cards.length : '—'}</strong>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div
        className="kanban-board kanban-scroll-drag-surface"
        ref={boardRef}
        aria-busy={!ready || undefined}
        onPointerDown={clearActiveColumn}
        onWheel={clearActiveColumn}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {!ready && !filteredColumns.length && [1, 2, 3].map((colIdx) => (
          <div className="kanban-column" key={`skeleton-col-${colIdx}`}>
            <div className="column-header">
              <div className="column-heading-copy">
                <SkeletonLine width="120px" height="14px" />
                <SkeletonLine width="150px" height="11px" style={{ marginTop: '6px' }} />
              </div>
              <span className="column-count-badge">—</span>
            </div>
            <div className="column-cards-container">
              {[1, 2].map((i) => (
                <article className="kanban-card kanban-card-skeleton" key={i}>
                  <div className="kanban-card-header">
                    <SkeletonLine width="90px" height="14px" />
                    <SkeletonLine width="35px" height="11px" />
                  </div>
                  <SkeletonLine width="130px" height="12px" style={{ marginTop: '8px' }} />
                </article>
              ))}
            </div>
          </div>
        ))}
        {filteredColumns.map((column) => {
          const isDragOver = dragOverColumnId === column.id;
          const presentation = getColumnPresentation(column);
          const isSignalColumn = (column.automationKey || column.id) === 'verificar_sinal';
          const description = isSignalColumn && ['Aguardando confirmação.', 'Conversas nesta etapa.'].includes(presentation.description)
            ? 'Pagamentos informados para conferência.'
            : presentation.description;
          const StageIcon = presentation.Icon;

          return (
            <div
              className={`kanban-column kanban-column--${presentation.tone} has-tone tone-${presentation.tone} ${isDragOver ? 'is-dragover' : ''}`}
              key={column.id}
              data-column-id={column.id}
              ref={(node) => {
                if (node) columnRefs.current.set(column.id, node);
                else columnRefs.current.delete(column.id);
              }}
            >
              <div className="column-header">
                <span className="column-stage-icon" aria-hidden="true"><StageIcon size={19} /></span>
                <div className="column-heading-copy">
                  <strong className="column-title">{column.title}</strong>
                  <small className="column-description">{description}</small>
                </div>
                <span className="column-count-badge" title="Cards exibidos de total na etapa">{ready ? (() => {
                  // Coluna cortada pela janela de 50: mostra quantos estão na tela e o total da etapa.
                  const shown = windowItems(column.cards, cardLimits[column.id] || KANBAN_CARDS_PAGE, focusedCardId).visible.length;
                  return shown < column.cards.length ? `${shown} de ${column.cards.length}` : column.cards.length;
                })() : '—'}</span>
              </div>

              <div className="column-cards-container">
                {!ready ? (
                  [1, 2].map((i) => (
                    <article className="kanban-card kanban-card-skeleton" key={i}>
                      <div className="kanban-card-header">
                        <SkeletonLine width="90px" height="14px" />
                        <SkeletonLine width="35px" height="11px" />
                      </div>
                      <SkeletonLine width="130px" height="12px" style={{ marginTop: '8px' }} />
                      <div className="kanban-card-footer" style={{ marginTop: '12px' }}>
                        <SkeletonLine width="60px" height="11px" />
                      </div>
                    </article>
                  ))
                ) : (
                  <>
                    {windowItems(column.cards, cardLimits[column.id] || KANBAN_CARDS_PAGE, focusedCardId).visible.map((card) => (
                      <KanbanCard
                        key={card.id}
                        card={card}
                        column={column}
                        isDragging={draggingCardId === card.id}
                        isFocused={card.id === focusedCardId}
                        kanbanCardTransition={kanbanCardTransition}
                        canMoveCard={Boolean(onMoveCard)}
                        outcomeTracking={outcomeTracking}
                        appointmentNow={appointmentNow}
                        depositIndex={depositIndex}
                        tenantSlug={tenantSlug}
                        tenantSettings={tenantSettings}
                        schedulingUrl={schedulingUrl}
                        hasAgendamentosColumn={hasAgendamentosColumn}
                        confirmingCardId={confirmingCardId}
                        outcomeCardId={outcomeCardId}
                        onDragStart={handleDragStart}
                        onDragEnd={handleDragEnd}
                        onOpenChat={onOpenChat}
                        onOpenAppointment={onOpenAppointment}
                        onFinishConversation={onFinishConversation}
                        onChanged={onChanged}
                        onStatus={setKanbanActionStatus}
                        onConfirmSignal={handleConfirmSignal}
                        onResolveSignal={confirmSignal}
                        onMarkOutcome={handleMarkOutcome}
                        onCopySchedulingLink={copySchedulingLink}
                        onCancelCard={setCancellingCard}
                        onRescheduleTarget={setRescheduleTarget}
                      />
                    ))}
                    {(() => {
                      const { hidden } = windowItems(column.cards, cardLimits[column.id] || KANBAN_CARDS_PAGE, focusedCardId);
                      return <ListLoadMore className="secondary-button kanban-show-more" hidden={hidden} pageSize={KANBAN_CARDS_PAGE}
                        onLoadMore={() => setCardLimits((current) => ({ ...current, [column.id]: (current[column.id] || KANBAN_CARDS_PAGE) + KANBAN_CARDS_PAGE }))} />;
                    })()}
                    {!column.cards.length && <div className="column-empty">Sem conversas nesta etapa</div>}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {noShowTarget && (
        <NoShowMessageDialog
          appointment={noShowTarget}
          tenantSlug={tenantSlug}
          tenantSettings={tenantSettings}
          onClose={() => setNoShowTarget(null)}
          onDone={async (message) => {
            setNoShowTarget(null);
            setKanbanActionStatus(message);
            await onChanged?.();
          }}
        />
      )}
      {rescheduleTarget && (
        <RescheduleInviteDialog appointment={rescheduleTarget} tenantSlug={tenantSlug} now={appointmentNow}
          onClose={() => setRescheduleTarget(null)}
          onDone={async message => {
            setRescheduleTarget(null);
            setKanbanActionStatus(message);
            await onChanged?.();
          }}
        />
      )}
      {cancellingCard && (
        <AppointmentCancelDialog
          appointment={appointmentFromKanbanCard(cancellingCard)}
          tenantSlug={tenantSlug}
          onClose={() => setCancellingCard(null)}
          onDone={async (message) => {
            setCancellingCard(null);
            setKanbanActionStatus(message);
            await onChanged?.();
          }}
        />
      )}
      {confirmation && (
        <AppointmentConfirmDialog
          {...confirmation}
          onClose={() => setConfirmation(null)}
          onConfirm={() => {
            const action = confirmation.onConfirm;
            setConfirmation(null);
            action();
          }}
        />
      )}
    </section>
  );
}

const KanbanCard = memo(function KanbanCard({
  card,
  column,
  isDragging,
  isFocused,
  kanbanCardTransition,
  canMoveCard,
  outcomeTracking,
  appointmentNow,
  depositIndex,
  tenantSlug,
  tenantSettings,
  schedulingUrl,
  hasAgendamentosColumn,
  confirmingCardId,
  outcomeCardId,
  onDragStart,
  onDragEnd,
  onOpenChat,
  onOpenAppointment,
  onFinishConversation,
  onChanged,
  onStatus,
  onConfirmSignal,
  onResolveSignal,
  onMarkOutcome,
  onCopySchedulingLink,
  onCancelCard,
  onRescheduleTarget,
}) {
  const channel = card.channelType || card.channel;
  const labels = kanbanCardLabels(card, column);
  const outcomes = outcomeTracking && card?.appointmentId
    ? availableOutcomes({ startsAt: card.appointmentStartsAt, endsAt: card.appointmentEndsAt, status: card.appointmentStatus }, appointmentNow)
    : [];
  const canDrag = canMoveCard && !card.isFollowUp && !card.detachedFromConversation
    && (column.automationKey || column.id) !== AWAITING_OUTCOME_COLUMN;
  const aiOwner = card.ownerKind === 'ai' || card.owner === 'Assistente IA';
  const depositRequired = outcomeTracking && !labels.closed
    && isDepositRequired(depositIndex, card.channelType, card.externalConversationId, card.appointmentContactName);
  const hasConversation = Boolean(card.externalConversationId || !card.appointmentId);
  const hasChat = Boolean(onOpenChat && hasConversation);
  const columnKey = column.automationKey || column.id;
  const actionMode = kanbanCardActionMode(card, columnKey, outcomes.length > 0, hasChat);
  const canInvite = outcomeTracking && noShowFlow(tenantSettings) === 'reschedule_invite' && card.appointmentStatus === 'no_show'
    && card.channelType === 'whatsapp' && card.externalConversationId
    && (card.appointmentContactName || card.appointmentMetadata?.customer_name);
  const inviteState = card.appointmentMetadata?.reschedule_invite?.state;
  const chatLabel = columnKey === 'conversas_abandonadas' ? 'Retomar conversa' : 'Abrir conversa';
  const openChat = () => onOpenChat(card.externalConversationId || card.id);
  const link = card.hasSchedulingLink && (card.schedulingLink || schedulingUrl);
  const preview = formatConversationPreview(card.subtitle);
  // Card nascido de agendamento: status primeiro, depois cliente e horário em destaque.
  const isBookingCard = String(card.id || '').startsWith('appointment-') && Boolean(card.appointmentContactName || card.appointmentWhen);
  // Cancelamento direto no card: a mesma regra da tela de Agendamentos (appointmentActionsFor).
  const cancelAppointment = card.appointmentId
    ? appointmentActionsFor(appointmentFromKanbanCard(card), { now: appointmentNow }).includes('cancel')
    : false;
  // Aviso de cancelamento com entrega incerta: o agendamento já está cancelado, mas o
  // operador ainda precisa conferir se a cliente recebeu o aviso.
  const checkCancellationNotice = card.appointmentId && card.appointmentStatus === 'cancelled'
    && noticeState(card.appointmentMetadata).canReconcile;
  const menu = [];

  if (hasChat && actionMode !== 'chat') {
    menu.push({ key: 'chat', Icon: MessageCircle, label: 'Abrir conversa', run: openChat });
  }
  if (shouldOfferScheduleAction(card, columnKey, { onOpenAppointment, hasAgendamentosColumn })) {
    menu.push({ key: 'schedule', Icon: CalendarCheck, label: 'Agendar', run: () => onOpenAppointment(card) });
  }
  if (actionMode !== 'outcomes') {
    for (const outcome of outcomes) {
      menu.push({
        ...APPOINTMENT_OUTCOME_ACTIONS[outcome],
        key: outcome,
        disabled: Boolean(outcomeCardId),
        run: () => onMarkOutcome(card, outcome),
      });
    }
  }
  if (cancelAppointment) {
    menu.push({
      key: 'cancel-appointment',
      Icon: Ban,
      label: 'Cancelar agendamento',
      description: 'Cancelar o agendamento e avisar a cliente',
      run: () => onCancelCard(card),
    });
  }
  if (checkCancellationNotice) {
    menu.push({
      key: 'check-cancellation-notice',
      Icon: Ban,
      label: 'Conferir aviso de cancelamento',
      description: 'A entrega do aviso não foi comprovada: confira na conversa',
      run: () => onCancelCard(card),
    });
  }
  if (link) {
    menu.push(
      { key: 'copy-link', Icon: Copy, label: 'Copiar link de agendamento', run: () => onCopySchedulingLink(link) },
      { key: 'open-link', Icon: ExternalLink, label: 'Abrir página de agendamento', href: link },
    );
  }
  if (onFinishConversation && canFinishConversationFromCard(card, { hasConversation, independentAppointments: outcomeTracking, closed: labels.closed })) {
    menu.push({ key: 'finish', Icon: CheckCircle2, label: 'Finalizar atendimento', run: () => onFinishConversation(card) });
  }

  const badge = slotProposalBadge(card.slotProposal, {
    ttl: tenantSettings?.settings?.appointment_request?.slot_proposal_ttl_hours,
  });

  return (
    <article
      className={`kanban-card ${isDragging ? 'is-dragging' : ''} ${kanbanCardTransition === 'exiting' ? 'is-channel-exiting' : ''} ${kanbanCardTransition === 'entering' ? 'is-channel-entering' : ''}`}
      tabIndex={-1}
      // O card inteiro arrasta para outra etapa; a rolagem do quadro fica no espaço fora dos cards.
      draggable={canDrag}
      onDragStart={canDrag ? (event) => onDragStart(event, card, column) : undefined}
      onDragEnd={canDrag ? onDragEnd : undefined}
      data-notification-focus={isFocused ? '' : undefined}
    >
      <header className="kanban-card-header">
        <div className="kanban-card-avatar" aria-hidden="true">
          {!hasConversation
            ? <span className="kanban-appointment-avatar"><CalendarCheck size={17} /></span>
            : <ContactAvatar name={card.title} avatarUrl={card.avatarUrl} className="kanban-contact-avatar" />}
        </div>
        <div className="kanban-card-heading">
          <div className="contact-title-line">
            <strong className="contact-name" title={card.title}>{card.title}</strong>
            {card.lastAt && <small className="card-time">{card.lastAt}</small>}
          </div>
          <div className="kanban-card-meta">
            {channel && (
              <span className={`channel-indicator-icon ${getChannelClass(channel)}`} title={card.channel || channel}>
                <ChannelIcon channel={channel} size={12} />
              </span>
            )}
            {labels.owner && (
              <span className={aiOwner ? 'kanban-ai-owner' : 'kanban-card-assignee'}>
                {aiOwner && <Sparkles size={11} aria-hidden="true" />}
                {aiOwner ? 'Atendimento por IA' : labels.owner}
              </span>
            )}
            {card.contactCategoryLabel && <span>{card.contactCategoryLabel}</span>}
          </div>
        </div>
        {canDrag && (
          <span className="kanban-card-drag-handle" title="Arraste para mover o card">
            <GripVertical size={16} aria-hidden="true" />
          </span>
        )}
      </header>

      {card.isFollowUp && (
        <span className="follow-up-step-badge">
          <Clock3 size={11} aria-hidden="true" />
          {card.followUpLabel ? `Follow-up ${card.followUpLabel}` : 'Follow-up enviado'}
        </span>
      )}

      {labels.appointmentStatus && (
        <div className={`kanban-card-appointment-summary status-${card.appointmentStatus || 'unknown'}`}>
          <CalendarCheck size={14} aria-hidden="true" />
          <span>
            {labels.appointmentDate && !isBookingCard && <time dateTime={card.appointmentStartsAt}>{labels.appointmentDate}</time>}
            <strong>{labels.appointmentStatus}</strong>
          </span>
        </div>
      )}

      {isBookingCard ? (
        <div className="kanban-card-booking">
          {card.appointmentContactName && (
            <span className="booking-client"><UserRound size={14} aria-hidden="true" /><strong>{card.appointmentContactName}</strong></span>
          )}
          {card.appointmentWhen && (
            <span className="booking-when"><CalendarClock size={14} aria-hidden="true" /><time dateTime={card.appointmentStartsAt}>{card.appointmentWhen}</time></span>
          )}
        </div>
      ) : preview && <p className="card-subtitle" title={preview}>{preview}</p>}

      {labels.reason && (
        <div className="kanban-card-note">
          <AlertCircle size={13} aria-hidden="true" />
          <span>{labels.reason}</span>
        </div>
      )}

      {actionMode !== 'request' && (
        <AppointmentDetails card={card} timeZone={tenantSettings?.timezone} />
      )}

      {badge && (
        <span className={`slot-proposal-badge slot-proposal-${badge.key}`} title="Proposta de horário enviada pela equipe">
          {badge.label}
        </span>
      )}

      {depositRequired && (
        <span className="kanban-card-deposit" title="Exige sinal ao marcar um novo horário">
          <CircleDollarSign size={13} aria-hidden="true" /> Exige sinal ao agendar
        </span>
      )}

      {(actionMode || menu.length > 0 || canInvite || cancelAppointment || checkCancellationNotice) && (
        <footer className="kanban-card-footer">
          {cancelAppointment && (
            <button
              type="button"
              className="kanban-card-cancel"
              title="Cancelar este agendamento e avisar a cliente"
              onClick={(event) => {
                event.stopPropagation();
                onCancelCard(card);
              }}
            >
              <Ban size={13} aria-hidden="true" /> Cancelar
            </button>
          )}
          {checkCancellationNotice && (
            <button
              type="button"
              className="kanban-card-cancel"
              title="A entrega do aviso de cancelamento não foi comprovada: confira na conversa"
              onClick={(event) => {
                event.stopPropagation();
                onCancelCard(card);
              }}
            >
              <Ban size={13} aria-hidden="true" /> Conferir aviso
            </button>
          )}
          {canInvite && (inviteState === 'sent'
            ? <span>Convite enviado</span>
            : <button type="button" className="kanban-card-primary" onClick={() => onRescheduleTarget(appointmentFromKanbanCard(card))}>
              {inviteState === 'uncertain' || inviteState === 'sending' ? 'Conferir envio' : 'Convidar para remarcar'}
            </button>)}
          {actionMode === 'chat' && (
            <button type="button" className="kanban-card-primary" onClick={openChat}>
              <MessageCircle size={14} aria-hidden="true" /> {chatLabel}
            </button>
          )}
          {actionMode === 'outcomes' && (
            <AppointmentOutcomeActions
              outcomes={outcomes}
              disabled={Boolean(outcomeCardId)}
              busy={outcomeCardId === card.id}
              onOutcome={(outcome) => onMarkOutcome(card, outcome)}
            />
          )}
          {actionMode === 'request' && (
            <AppointmentRequestActions
              card={card}
              tenantSlug={tenantSlug}
              staleHours={tenantSettings?.settings?.appointment_request?.stale_alert_hours}
              suggestionEnabled={slotProposalSuggestionEnabled(tenantSlug, tenantSettings?.settings?.appointment_request)}
              timeZone={tenantSettings?.timezone}
              onChanged={onChanged}
              onStatus={onStatus}
            />
          )}
          {actionMode === 'signal' && (signalDeliveryCheckable(card.appointmentMetadata) ? (
            <div className="appointment-request">
              <DeliveryCheck disabled={Boolean(confirmingCardId)} onResolve={(resolution) => onResolveSignal(card, resolution)} />
            </div>
          ) : (
            <button
              type="button"
              className="kanban-card-primary"
              disabled={Boolean(confirmingCardId)}
              onClick={() => onConfirmSignal(card)}
            >
              <CheckCircle2 size={14} aria-hidden="true" />
              {confirmingCardId === card.id ? 'Confirmando…' : 'Confirmar sinal'}
            </button>
          ))}
          <KanbanCardMenu actions={menu} title={card.title} />
        </footer>
      )}
    </article>
  );
});
