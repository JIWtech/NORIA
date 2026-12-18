import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3, CalendarRange, Filter, Layers, Receipt, RefreshCcw, ShieldCheck, ShoppingBag, Tag, Wallet,
} from 'lucide-react';
import { getAuthClient } from '../../../services/auth/authService.js';
import { financeErrorMessage, loadFinanceReport } from '../../../services/finance/financeDataService.js';
import { NoriaSelect } from '../../../components/NoriaSelect';
import { ORIGIN_LABELS, buildFinanceAnalysis, resolvePeriod, serviceKey } from '../utils/financeAnalytics.js';
import { AppointmentFunnel, BarList, RevenueChart } from './FinanceCharts.jsx';
import { EmptyNote, KindLegend, SectionTitle } from './FinanceParts.jsx';
import { FinanceAssumptions } from './FinanceAssumptions.jsx';
import { FinanceKpis, FinanceNoriaSection, FinanceSalesSection } from './FinanceSections.jsx';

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
    setOrigin(ALL);
    setService(ALL);
  }, [tenantId]);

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

  const serviceOptions = useMemo(() => {
    const names = new Map();
    for (const appointment of state.current?.appointments || []) {
      for (const item of appointment.items || []) if (!names.has(serviceKey(item.name))) names.set(serviceKey(item.name), item.name);
    }
    return [{ value: ALL, label: 'Todos os serviços' }, ...[...names].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))];
  }, [state.current]);
  const effectiveService = service === ALL || !state.current || serviceOptions.some(opt => opt.value === service) ? service : ALL;
  const filters = useMemo(
    () => ({ origin: origin === ALL ? '' : origin, service: effectiveService === ALL ? '' : effectiveService }),
    [origin, effectiveService],
  );
  const analysis = useMemo(
    () => (state.current ? buildFinanceAnalysis(state.current, state.previous, filters) : null),
    [state.current, state.previous, filters],
  );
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
        <NoriaSelect value={effectiveService} onValueChange={setService} icon={Tag} ariaLabel="Serviço" className="finance-select" options={serviceOptions} />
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

      <FinanceKpis revenue={revenue} comparison={comparison} forecast={forecast} goal={analysis.goal} attendance={attendance} />

      <FinanceNoriaSection noria={noria} settings={settings} />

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

      <FinanceSalesSection sales={sales} settings={settings} />

      {client && tenantId && (
        <FinanceAssumptions client={client} tenantId={tenantId} settings={state.current?.settings}
          suggestions={dataQuality.unpricedServices} onSaved={reload} />
      )}
    </section>
  );
}
