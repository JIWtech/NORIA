import React from 'react';
import { Info } from 'lucide-react';
import { VALUE_KINDS } from '../utils/financeAnalytics.js';

// Selo da natureza do número (Real, Estimado, Projetado, Informado). O título explica a conta.
export function KindBadge({ kind = 'estimado', formula = '' }) {
  const meta = VALUE_KINDS[kind] || VALUE_KINDS.estimado;
  const title = [meta.hint, formula].filter(Boolean).join(' ');
  return (
    <span className={`finance-kind finance-kind-${kind}`} title={title} aria-label={`${meta.label}. ${title}`}>
      {meta.label}
    </span>
  );
}

export function KpiCard({ label, value, kind, formula, hint, delta, tone = 'brand', icon: Icon }) {
  const deltaClass = delta === null || delta === undefined ? '' : delta >= 0 ? 'up' : 'down';
  return (
    <article className={`finance-kpi finance-tone-${tone}`}>
      <header>
        <span className="finance-kpi-label">{Icon && <Icon size={15} aria-hidden="true" />}{label}</span>
        {kind && <KindBadge kind={kind} formula={formula} />}
      </header>
      <strong className="finance-kpi-value">{value}</strong>
      <footer>
        {deltaClass && (
          <span className={`finance-delta ${deltaClass}`}>
            {delta >= 0 ? '▲' : '▼'} {Math.abs(Math.round(delta * 100))}% vs. período anterior
          </span>
        )}
        {hint && <small>{hint}</small>}
      </footer>
    </article>
  );
}

export function SectionTitle({ icon: Icon, title, subtitle, action }) {
  return (
    <div className="finance-section-title">
      <div>
        {Icon && <Icon size={18} aria-hidden="true" />}
        <h2>{title}</h2>
      </div>
      {subtitle && <p>{subtitle}</p>}
      {action}
    </div>
  );
}

export function EmptyNote({ children }) {
  return (
    <p className="finance-empty"><Info size={14} aria-hidden="true" /> {children}</p>
  );
}

export function KindLegend() {
  return (
    <div className="finance-legend" aria-label="Como ler os números">
      {Object.entries(VALUE_KINDS).map(([kind, meta]) => (
        <span key={kind}><KindBadge kind={kind} /> {meta.hint}</span>
      ))}
    </div>
  );
}
