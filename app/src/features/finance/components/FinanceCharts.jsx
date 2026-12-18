import React, { useMemo, useState } from 'react';
import { formatMoney, formatPercent, formatPeriodLabel } from '../utils/financeAnalytics.js';
import { KindBadge } from './FinanceParts.jsx';

// Barras empilhadas por período: realizado (estimado) e sem desfecho (projetado); perdas em linha fina abaixo.
export function RevenueChart({ series = [], granularity = 'day' }) {
  const [hover, setHover] = useState(null);
  const width = 760;
  const height = 190;
  const padding = { top: 10, right: 8, bottom: 8, left: 8 };
  const max = useMemo(() => Math.max(1, ...series.map(point => point.realizedCents + point.pendingCents), ...series.map(point => point.lostCents)), [series]);
  if (!series.length) return null;
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;
  const slot = innerW / series.length;
  const barW = Math.max(3, Math.min(34, slot * 0.62));
  const y = cents => padding.top + innerH - (cents / max) * innerH;
  const labelEvery = Math.max(1, Math.ceil(series.length / 7));
  const axisLabels = series.filter((_, index) => index % labelEvery === 0);
  const active = hover === null ? null : series[hover];

  return (
    <div className="finance-chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Faturamento por período" preserveAspectRatio="none">
        <defs>
          <linearGradient id="finance-bar-realized" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.95" />
            <stop offset="100%" stopColor="var(--brand)" stopOpacity="0.45" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map(step => (
          <line key={step} x1={padding.left} x2={width - padding.right} y1={y(max * step)} y2={y(max * step)} className="finance-grid-line" />
        ))}
        {series.map((point, index) => {
          const x = padding.left + slot * index + (slot - barW) / 2;
          const realizedTop = y(point.realizedCents);
          const pendingTop = y(point.realizedCents + point.pendingCents);
          return (
            <g key={point.key} onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)}
              onClick={() => setHover(current => (current === index ? null : index))}
              onFocus={() => setHover(index)} onBlur={() => setHover(null)} tabIndex={0}>
              <rect x={padding.left + slot * index} y={padding.top} width={slot} height={innerH} fill="transparent" />
              {point.pendingCents > 0 && (
                <rect x={x} y={pendingTop} width={barW} height={Math.max(0, realizedTop - pendingTop)} rx="3" className="finance-bar-pending" />
              )}
              {point.realizedCents > 0 && (
                <rect x={x} y={realizedTop} width={barW} height={Math.max(0, padding.top + innerH - realizedTop)} rx="3" fill="url(#finance-bar-realized)" />
              )}
              {point.lostCents > 0 && (
                <rect x={x + barW / 2 - 1} y={y(point.lostCents)} width="2" height={Math.max(0, padding.top + innerH - y(point.lostCents))} className="finance-bar-lost" />
              )}
            </g>
          );
        })}
      </svg>
      <div className="finance-chart-axis" aria-hidden="true">
        {axisLabels.map(point => <span key={point.key}>{formatPeriodLabel(point.key, granularity)}</span>)}
      </div>
      <div className="finance-chart-footer">
        <span><i className="finance-dot realized" /> Realizado <KindBadge kind="estimado" /></span>
        <span><i className="finance-dot pending" /> Sem desfecho × comparecimento <KindBadge kind="projetado" /></span>
        <span><i className="finance-dot lost" /> Cancelado ou falta</span>
        {active && (
          <strong className="finance-chart-tooltip" role="status">
            {formatPeriodLabel(active.key, granularity)}: {formatMoney(active.realizedCents + active.pendingCents)}
            {active.lostCents > 0 ? ` · perdido ${formatMoney(active.lostCents)}` : ''}
          </strong>
        )}
      </div>
    </div>
  );
}

// Ranking com barra proporcional (serviço, categoria, origem).
const moneyValue = row => (
  <>{formatMoney(row.cents)} <small>{formatPercent(row.share)} · {Math.round(row.count * 10) / 10} atend.</small></>
);

export function BarList({ rows = [], limit = 8, onSelect, selected = '', renderValue = moneyValue, measure = row => row.cents }) {
  const visible = rows.slice(0, limit);
  const max = Math.max(1, ...visible.map(measure));
  return (
    <ul className="finance-barlist">
      {visible.map(row => (
        <li key={row.key} className={selected === row.key ? 'selected' : ''}>
          <button type="button" onClick={onSelect ? () => onSelect(row.key) : undefined} disabled={!onSelect}
            title={onSelect ? 'Filtrar por este item' : undefined}>
            <span className="finance-barlist-label">{row.label}</span>
            <span className="finance-barlist-value">{renderValue(row)}</span>
            <span className="finance-barlist-track"><span style={{ width: `${(measure(row) / max) * 100}%` }} /></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const FUNNEL_LABELS = {
  realizado: 'Realizados',
  sem_desfecho: 'Passados sem desfecho',
  futuro: 'Ainda vão acontecer',
  cancelado: 'Cancelados',
  falta: 'Faltas',
};

export function AppointmentFunnel({ funnel = [], rates }) {
  const total = Math.max(1, funnel.reduce((acc, step) => acc + step.count, 0));
  return (
    <div className="finance-funnel">
      {funnel.map(step => (
        <div key={step.bucket} className={`finance-funnel-row ${step.bucket}`}>
          <span>{FUNNEL_LABELS[step.bucket]}</span>
          <span className="finance-funnel-track"><span style={{ width: `${(step.count / total) * 100}%` }} /></span>
          <strong>{step.count}</strong>
          <small>{formatMoney(step.cents)}</small>
        </div>
      ))}
      {rates && (
        <p className="finance-funnel-rates">
          Comparecimento {formatPercent(rates.attendance)} · Cancelamento {formatPercent(rates.cancellation)} · Faltas {formatPercent(rates.noShow)}
          <small> (sobre agendamentos com desfecho)</small>
        </p>
      )}
    </div>
  );
}

export function GoalBar({ goal }) {
  if (!goal) return null;
  const pct = Math.min(1, goal.progress);
  return (
    <div className="finance-goal" title="Meta mensal proporcional aos dias do período.">
      <div className="finance-goal-track"><span style={{ width: `${pct * 100}%` }} /></div>
      <small>{formatPercent(goal.progress)} da meta do período ({formatMoney(goal.goalCents)})</small>
    </div>
  );
}
