import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlarmClockOff, BadgeDollarSign, BarChart3, CalendarClock, CalendarRange, CircleDollarSign, Clock3, Filter, Layers, MessageCircleReply,
  PiggyBank, Receipt, RefreshCcw, Repeat2, ShieldCheck, ShoppingBag, Sparkles, Tag, TrendingDown, Wallet,
} from 'lucide-react';
import { getAuthClient } from '../../../services/auth/authService.js';
import { financeErrorMessage, loadFinanceReport } from '../../../services/finance/financeDataService.js';
import { NoriaSelect } from '../../../components/NoriaSelect';
import {
  ORIGIN_LABELS, buildFinanceAnalysis, formatMoney, formatPercent, resolvePeriod, serviceKey,
} from '../utils/financeAnalytics.js';
import { AppointmentFunnel, BarList, GoalBar, RevenueChart } from './FinanceCharts.jsx';
import { EmptyNote, KindBadge, KindLegend, KpiCard, SectionTitle } from './FinanceParts.jsx';
import { FinanceAssumptions } from './FinanceAssumptions.jsx';

const ALL = '__all__';
const PERIODS = [
  { value: '7d', label: 'Últimos 7 dias' },
  { value: '30d', label: 'Últimos 30 dias' },
  { value: 'this_month', label: 'Este mês' },
  { value: 'last_month', label: 'Mês passado' },
  { value: '90d', label: 'Últimos 90 dias' },
  { value: '12m', label: 'Últimos 12 meses' },
  { value: 'custom', label: 'Personalizado' },
];
const MAX_CUSTOM_DAYS = 400;
const STAGE_LABELS = {
  sales_new: 'Novos', sales_qualifying: 'Qualificando', sales_appraisal: 'Avaliação', sales_financing: 'Financiamento',
  sales_human: 'Com a equipe', sales_closed: 'Fechados', sales_after_sales: 'Pós-venda', sem_etapa: 'Sem etapa',
};

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  return `${Math.round(seconds / 60)} min`;
}
const hoursLabel = hours => `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(hours)} h`;

export function Finance({ tenantId, tenantName = '', ready = true }) {
  const client = useMemo(() => getAuthClient(), []);
  const [preset, setPreset] = useState('30d');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [origin, setOrigin] = useState(ALL);
  const [service, setService] = useState(ALL);
  const [reloadKey, setReloadKey] = useState(0);
  const [state, setState] = useState({ loading: true, error: '', current: null, previous: null });

  const customDays = custom.from && custom.to ? (Date.parse(custom.to) - Date.parse(custom.from)) / 86400000 + 1 : null;
  const customInvalid = preset === 'custom' && (!customDays || customDays < 1 || customDays > MAX_CUSTOM_DAYS);
  const period = useMemo(() => resolvePeriod(preset, new Date(), custom), [preset, custom]);

  useEffect(() => {
    if (!ready || !tenantId || customInvalid) return undefined;
    let cancelled = false;
    setState(current => ({ ...current, loading: true, error: '' }));
    Promise.all([
      loadFinanceReport(client, tenantId, period.from, period.to),
      loadFinanceReport(client, tenantId, period.previousFrom, period.previousTo).catch(() => null),
    ]).then(([current, previous]) => {
      if (!cancelled) setState({ loading: false, error: '', current, previous });
    }).catch(error => {
      if (!cancelled) setState({ loading: false, error: financeErrorMessage(error), current: null, previous: null });
    });
    return () => { cancelled = true; };
  }, [client, tenantId, ready, period, customInvalid, reloadKey]);

  const filters = useMemo(() => ({ origin: origin === ALL ? '' : origin, service: service === ALL ? '' : service }), [origin, service]);
  const analysis = useMemo(() => (state.current ? buildFinanceAnalysis(state.current, state.previous, filters) : null), [state, filters]);
  const serviceOptions = useMemo(() => {
    const names = new Map();
    for (const appointment of state.current?.appointments || []) {
      for (const item of appointment.items || []) if (!names.has(serviceKey(item.name))) names.set(serviceKey(item.name), item.name);
    }
    return [{ value: ALL, label: 'Todos os serviços' }, ...[...names].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))];
  }, [state.current]);
  const reload = useCallback(() => setReloadKey(key => key + 1), []);

  const header = (
    <header className="finance-header">
      <div className="finance-title">
        <Wallet size={22} aria-hidden="true" />
        <div>
          <h1>Financeiro</h1>
          <p>{tenantName ? `${tenantName} · ` : ''}Faturamento estimado a partir dos atendimentos, do catálogo e das suas premissas.</p>
        </div>
      </div>
      <div className="finance-filters">
        <NoriaSelect value={preset} onValueChange={setPreset} options={PERIODS} icon={CalendarRange} ariaLabel="Período" className="finance-select" />
        {preset === 'custom' && (
          <div className="finance-custom-range">
            <input type="date" aria-label="De" value={custom.from} onChange={event => setCustom(current => ({ ...current, from: event.target.value }))} />
            <input type="date" aria-label="Até" value={custom.to} onChange={event => setCustom(current => ({ ...current, to: event.target.value }))} />
          </div>
        )}
        <NoriaSelect value={origin} onValueChange={setOrigin} icon={Filter} ariaLabel="Origem" className="finance-select"
          options={[{ value: ALL, label: 'Todas as origens' }, ...Object.entries(ORIGIN_LABELS).map(([value, label]) => ({ value, label }))]} />
        <NoriaSelect value={service} onValueChange={setService} icon={Tag} ariaLabel="Serviço" className="finance-select" options={serviceOptions} />
        <button type="button" className="secondary-button" onClick={reload} disabled={state.loading} title="Atualizar">
          <RefreshCcw size={15} className={state.loading ? 'spin' : ''} /> Atualizar
        </button>
      </div>
    </header>
  );

  if (customInvalid) {
    return <section className="finance-page">{header}<EmptyNote>Escolha as duas datas, com até {MAX_CUSTOM_DAYS} dias de intervalo.</EmptyNote></section>;
  }
  if (state.error) {
    return (
      <section className="finance-page">{header}
        <div className="panel finance-panel finance-error" role="alert">
          <p>{state.error}</p>
          <button type="button" className="secondary-button" onClick={reload}><RefreshCcw size={15} /> Tentar de novo</button>
        </div>
      </section>
    );
  }
  if (!analysis) {
    return <section className="finance-page" aria-busy="true">{header}<div className="panel finance-panel finance-loading">Calculando o Financeiro…</div></section>;
  }

  const { revenue, comparison, forecast, noria, sales, settings, dataQuality } = analysis;
  const attendance = `${settings.attendanceRate}% de comparecimento`;
  const filtered = filters.origin || filters.service;

  return (
    <section className={`finance-page ${state.loading ? 'is-refreshing' : ''}`} aria-busy={state.loading}>
      {header}
      <KindLegend />

      {dataQuality.unpricedServices.length > 0 && (
        <div className="finance-alert" role="note">
          <Receipt size={16} aria-hidden="true" />
          <span>
            {dataQuality.unpricedServices.length === 1 ? '1 serviço atendido está' : `${dataQuality.unpricedServices.length} serviços atendidos estão`} sem preço
            ({dataQuality.unpricedServices.slice(0, 3).map(item => item.name).join(', ')}{dataQuality.unpricedServices.length > 3 ? '…' : ''}).
            {settings.averageTicketCents
              ? (dataQuality.unpricedServices.length === 1 ? ' Ele entra pelo ticket médio.' : ' Eles entram pelo ticket médio.')
              : (dataQuality.unpricedServices.length === 1 ? ' Ele fica fora do faturamento até você cadastrar um preço ou um ticket médio.' : ' Eles ficam fora do faturamento até você cadastrar um preço ou um ticket médio.')}
          </span>
          <a href="#finance-assumptions">Cadastrar preço</a>
        </div>
      )}

      <div className="finance-kpis">
        <KpiCard icon={CircleDollarSign} label="Faturamento do período" value={formatMoney(revenue.totalCents)} kind={revenue.kind}
          formula={`Realizados pelo preço + passados sem desfecho × ${attendance}.`} delta={comparison?.delta}
          hint={comparison ? `Antes: ${formatMoney(comparison.previousCents)}` : undefined} />
        <KpiCard icon={BadgeDollarSign} label="Já realizado" value={formatMoney(revenue.realizedCents)} kind="estimado" tone="green"
          formula="Agendamentos concluídos × preço do serviço." hint={`${revenue.realizedCount} atendimento${revenue.realizedCount === 1 ? '' : 's'}`} />
        <KpiCard icon={Receipt} label="Ticket médio" value={formatMoney(revenue.averageTicketCents)} kind={revenue.kind} tone="violet"
          formula="Faturamento do período ÷ atendimentos esperados." hint={`${Math.round(revenue.attendances * 10) / 10} atendimentos`} />
        <KpiCard icon={CalendarClock} label="Receita prevista na agenda" value={formatMoney(forecast.expectedCents)} kind="projetado" tone="amber"
          formula={`Agendamentos dos próximos 60 dias × ${attendance}.`} hint={`${forecast.count} na agenda · ${formatMoney(forecast.bookedCents)} se todos vierem`} />
        <KpiCard icon={TrendingDown} label="Perdido em cancelamentos e faltas" value={formatMoney(revenue.cancelledCents + revenue.noShowCents)} kind="estimado" tone="red"
          formula="Preço dos serviços cancelados ou com falta."
          hint={`${revenue.cancelledCount} cancelado${revenue.cancelledCount === 1 ? '' : 's'} · ${revenue.noShowCount} falta${revenue.noShowCount === 1 ? '' : 's'}`} />
        {analysis.goal && (
          <article className="finance-kpi finance-tone-brand">
            <header><span className="finance-kpi-label"><PiggyBank size={15} /> Meta do período</span><KindBadge kind="projetado" formula="Meta mensal × dias do período ÷ 30." /></header>
            <strong className="finance-kpi-value">{formatPercent(analysis.goal.progress)}</strong>
            <GoalBar goal={analysis.goal} />
          </article>
        )}
      </div>

      <section className="panel finance-panel finance-noria">
        <SectionTitle icon={Sparkles} title="Quanto a NORIA evitou que você perdesse"
          subtitle="Vendas que aconteceram fora do horário ou depois de um follow-up, e o trabalho de atendimento que a IA assumiu." />
        <div className="finance-noria-hero">
          <strong>{formatMoney(noria.totalCents)}</strong>
          <KindBadge kind="projetado" formula="Agendamentos recuperados (sem contar duas vezes) + horas de atendimento da IA × custo da hora da equipe." />
          <span>no período</span>
        </div>
        <div className="finance-noria-grid">
          <article>
            <AlarmClockOff size={18} aria-hidden="true" />
            <h3>Fora do horário</h3>
            <strong>{formatMoney(noria.offHours.cents)}</strong>
            <p>{noria.offHours.known
              ? `${noria.offHours.count} agendamento${noria.offHours.count === 1 ? '' : 's'} feito${noria.offHours.count === 1 ? '' : 's'} pela IA com o espaço fechado. ${noria.responsiveness.offHoursAnswered} conversa${noria.responsiveness.offHoursAnswered === 1 ? '' : 's'} respondida${noria.responsiveness.offHoursAnswered === 1 ? '' : 's'} fora do horário.`
              : 'Cadastre o horário de funcionamento para calcular.'}</p>
          </article>
          <article>
            <Repeat2 size={18} aria-hidden="true" />
            <h3>Follow-ups</h3>
            <strong>{formatMoney(noria.followUp.cents)}</strong>
            <p>{noria.followUp.sent
              ? `${noria.followUp.sent} enviado${noria.followUp.sent === 1 ? '' : 's'}, ${formatPercent(noria.followUp.replyRate)} responderam. ${noria.followUp.appointments} agendamento${noria.followUp.appointments === 1 ? '' : 's'} até ${noria.followUp.windowDays} dia${noria.followUp.windowDays === 1 ? '' : 's'} depois.`
              : 'Nenhum follow-up enviado no período.'}</p>
          </article>
          <article>
            <Clock3 size={18} aria-hidden="true" />
            <h3>Atendimento assumido pela IA</h3>
            <strong>{noria.labor.laborSavedCents === null ? hoursLabel(noria.labor.hoursSaved) : formatMoney(noria.labor.laborSavedCents)}</strong>
            <p>{noria.labor.aiReplies} {noria.labor.aiReplies === 1 ? 'resposta' : 'respostas'} × {settings.humanMinutesPerReply} min = {hoursLabel(noria.labor.hoursSaved)} de trabalho.
              {noria.labor.needsCost ? ' Informe o custo mensal da equipe nas premissas para ver em reais.' : ''}</p>
          </article>
          <article>
            <MessageCircleReply size={18} aria-hidden="true" />
            <h3>Tempo de resposta da IA</h3>
            <strong>{formatDuration(noria.responsiveness.aiMedianSeconds)}</strong>
            <p>Mediana entre a mensagem do cliente e a resposta. {noria.responsiveness.offHoursInbound} {noria.responsiveness.offHoursInbound === 1 ? 'mensagem chegou' : 'mensagens chegaram'} fora do horário.</p>
          </article>
        </div>
      </section>

      <section className="panel finance-panel">
        <SectionTitle icon={BarChart3} title="Faturamento ao longo do tempo"
          subtitle={filtered ? 'Com os filtros aplicados.' : `Por ${analysis.granularity === 'day' ? 'dia' : analysis.granularity === 'week' ? 'semana' : 'mês'}.`} />
        {revenue.totalCents || revenue.cancelledCents || revenue.noShowCents
          ? <RevenueChart series={analysis.series} granularity={analysis.granularity} />
          : <EmptyNote>Nenhum atendimento com valor no período.</EmptyNote>}
      </section>

      <div className="finance-grid">
        <section className="panel finance-panel">
          <SectionTitle icon={ShoppingBag} title="Por serviço" subtitle="Clique para filtrar." />
          {analysis.byService.length
            ? <BarList rows={analysis.byService} selected={filters.service} onSelect={key => setService(current => (current === key ? ALL : key))} />
            : <EmptyNote>Sem serviços com valor no período.</EmptyNote>}
        </section>
        <section className="panel finance-panel">
          <SectionTitle icon={Layers} title="Por categoria" />
          {analysis.byCategory.length ? <BarList rows={analysis.byCategory} /> : <EmptyNote>Sem categorias no período.</EmptyNote>}
        </section>
        <section className="panel finance-panel">
          <SectionTitle icon={Filter} title="Por origem" subtitle="Quem marcou o atendimento. Clique para filtrar." />
          {analysis.byOrigin.length
            ? <BarList rows={analysis.byOrigin} selected={filters.origin} onSelect={key => setOrigin(current => (current === key ? ALL : key))} />
            : <EmptyNote>Sem atendimentos no período.</EmptyNote>}
        </section>
        <section className="panel finance-panel">
          <SectionTitle icon={ShieldCheck} title="Agendamentos do período" subtitle="Quantidade e valor por situação." />
          <AppointmentFunnel funnel={analysis.funnel} rates={analysis.rates} />
        </section>
      </div>

      {sales.active && (
        <section className="panel finance-panel">
          <SectionTitle icon={Wallet} title="Vendas" subtitle="Leads atualizados no período, pelo funil de vendas da NORIA." />
          <div className="finance-kpis compact">
            <KpiCard label="Vendas fechadas" value={sales.closedCount} kind="real" hint={`${formatPercent(sales.conversion, 1)} dos ${sales.leads} leads`} />
            <KpiCard label="Valor das vendas" value={sales.closedValueCents === null ? '—' : formatMoney(sales.closedValueCents)} kind="projetado"
              formula="Vendas fechadas × ticket médio." hint={sales.needsTicket ? 'Informe o ticket médio nas premissas.' : undefined} tone="green" />
            <KpiCard label="Sinais informados" value={formatMoney(sales.depositsCents)} kind="informado" tone="violet" />
            <KpiCard label="Em negociação (leads quentes)" value={sales.pipelineCents === null ? `${sales.hotOpen} lead${sales.hotOpen === 1 ? '' : 's'}` : formatMoney(sales.pipelineCents)} kind="projetado"
              formula={`Leads quentes × ticket médio × ${settings.saleConversionRate}% de conversão.`} tone="amber" />
          </div>
          <BarList limit={10} measure={row => row.count}
            rows={sales.stages.map(stage => ({ key: stage.stage, label: STAGE_LABELS[stage.stage] || stage.stage, count: stage.count, share: stage.count / Math.max(1, sales.leads) }))}
            renderValue={row => <>{row.count} lead{row.count === 1 ? '' : 's'} <small>{formatPercent(row.share)}</small></>} />
        </section>
      )}

      {client && tenantId && (
        <FinanceAssumptions client={client} tenantId={tenantId} settings={state.current?.settings}
          suggestions={dataQuality.unpricedServices} onSaved={reload} />
      )}
    </section>
  );
}
