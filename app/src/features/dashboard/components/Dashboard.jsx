import React from 'react';
import { DashboardMetrics } from './DashboardMetrics';
import { RecentConversationsTable } from './RecentConversationsTable';
import { PeakActivitySection } from './PeakActivitySection';
import { isCommercialContact } from '../../../services/contacts/contactCategory.js';
import { useDashboardPeriodMetrics } from '../hooks/useDashboardPeriodMetrics.js';
import {
  DASHBOARD_PERIODS,
  DEFAULT_DASHBOARD_PERIOD,
  buildDashboardView,
  getDashboardPeriod,
} from '../utils/activityData';

export function Dashboard({
  conversations = [],
  dataSource,
  status,
  ready = true,
  onOpenConversation,
  kanbanColumns = [],
  tenantSettings = null,
  tenantSlug = '',
  selectedTenant = null,
}) {
  // Números comerciais/fixos e não-clientes são excluídos da tabela do Dashboard (e das métricas, na função do banco)
  const customerConversations = React.useMemo(() => {
    return (conversations || []).filter((c) => !isCommercialContact(c));
  }, [conversations]);

  // Um só filtro de período para os cards, os horários de pico, Quem atende e o funil.
  const [period, setPeriod] = React.useState(DEFAULT_DASHBOARD_PERIOD);
  const periodMetrics = useDashboardPeriodMetrics({ tenantSlug, period, refreshSignal: conversations });
  const view = React.useMemo(() => buildDashboardView(periodMetrics.data, period), [periodMetrics.data, period]);
  const metricsReady = !periodMetrics.loading;

  return (
    <div className="dashboard-page-container" aria-label="Painel de Controle">
      <div className="dashboard-period-bar">
        {periodMetrics.error && (
          <span className="dashboard-period-error" role="status">
            Não foi possível carregar os números do período.
          </span>
        )}
        <div className="peak-period-toggles" role="radiogroup" aria-label="Período do painel">
          {DASHBOARD_PERIODS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={period === option.id}
              className={`period-toggle-btn ${period === option.id ? 'active' : ''}`}
              onClick={() => setPeriod(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {/* 1. Métricas de Topo (4 Cards com Sparklines) */}
      <DashboardMetrics view={view} ready={metricsReady} />

      {/* 2. Grid Principal: 2 Colunas (Tabela Recente à esquerda, Horários/Funil à direita) */}
      <div className="dashboard-layout-grid">
        <div className="dashboard-left-column">
          <RecentConversationsTable
            conversations={customerConversations}
            ready={ready}
            onOpenConversation={onOpenConversation}
            kanbanColumns={kanbanColumns}
            tenantSettings={tenantSettings}
            tenantSlug={tenantSlug}
          />
        </div>

        <div className="dashboard-right-column">
          <PeakActivitySection
            view={view}
            ready={metricsReady}
            periodDescription={getDashboardPeriod(period).description}
          />
        </div>
      </div>
    </div>
  );
}

export default Dashboard;
