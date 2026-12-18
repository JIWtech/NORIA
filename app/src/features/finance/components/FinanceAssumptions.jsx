import React, { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, Save, SlidersHorizontal, Trash2, X } from 'lucide-react';
import {
  deleteServicePrice, financeErrorMessage, formatMoneyInput, listServicePrices, parseMoneyInput, saveFinanceSettings, saveServicePrice,
} from '../../../services/finance/financeDataService.js';
import { formatMoney } from '../utils/financeAnalytics.js';
import { SectionTitle } from './FinanceParts.jsx';

const MONEY_FIELDS = [
  ['average_ticket_cents', 'Ticket médio por atendimento ou venda', 'Usado quando o serviço não tem preço e para o valor das vendas fechadas.'],
  ['monthly_goal_cents', 'Meta de faturamento do mês', 'A meta é dividida pelos dias do período escolhido.'],
  ['human_monthly_cost_cents', 'Custo mensal de uma pessoa no atendimento', 'Salário e encargos. Usado para calcular quanto a IA economiza.'],
];
const NUMBER_FIELDS = [
  ['attendance_rate', 'Comparecimento esperado (%)', 'Parte dos agendamentos sem desfecho e futuros que deve acontecer.', 0, 100, 1],
  ['sale_conversion_rate', 'Conversão de leads quentes (%)', 'Para projetar as vendas em negociação.', 0, 100, 1],
  ['human_hours_per_day', 'Horas de atendimento por dia', 'Jornada de quem responderia as mensagens.', 1, 24, 0.5],
  ['human_minutes_per_reply', 'Minutos de uma pessoa por resposta', 'Tempo médio para ler e responder uma mensagem.', 0.5, 120, 0.5],
  ['follow_up_window_days', 'Janela do follow-up (dias)', 'Agendamento até esses dias depois de um follow-up conta como recuperado.', 1, 60, 1],
];

function toForm(settings) {
  const form = {};
  for (const [field] of MONEY_FIELDS) form[field] = formatMoneyInput(settings?.[field]);
  for (const [field] of NUMBER_FIELDS) form[field] = settings?.[field] ?? '';
  return form;
}

function FinanceServicePrices({ client, tenantId, suggestions = [], onSaved }) {
  const [prices, setPrices] = useState([]);
  const [editing, setEditing] = useState(null);
  const [confirmingId, setConfirmingId] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listServicePrices(client, tenantId).then(rows => { if (!cancelled) setPrices(rows); })
      .catch(error => { if (!cancelled) setStatus(financeErrorMessage(error)); });
    return () => { cancelled = true; };
  }, [client, tenantId]);

  const pricedKeys = useMemo(() => new Set(prices.map(row => row.service_name.toLowerCase().trim())), [prices]);
  const pendingSuggestions = suggestions.filter(item => !pricedKeys.has(String(item.name).toLowerCase().trim())).slice(0, 6);

  async function submitPrice(event) {
    event.preventDefault();
    const priceCents = parseMoneyInput(editing.price);
    if (!Number.isSafeInteger(priceCents)) { setStatus('Informe um preço válido, como 140,00.'); return; }
    setBusy(true);
    try {
      await saveServicePrice(client, tenantId, { id: editing.id, serviceName: editing.name, priceCents });
      setPrices(await listServicePrices(client, tenantId));
      setEditing(null);
      setStatus('Preço salvo.');
      onSaved?.();
    } catch (error) {
      setStatus(financeErrorMessage(error));
    } finally { setBusy(false); }
  }

  // Remoção em dois cliques: o primeiro só pede confirmação na própria linha.
  async function removePrice(row) {
    if (confirmingId !== row.id) {
      setConfirmingId(row.id);
      setStatus(`Clique de novo para remover o preço de "${row.service_name}". O Financeiro volta a usar o preço do catálogo.`);
      return;
    }
    setConfirmingId(null);
    setBusy(true);
    try {
      await deleteServicePrice(client, tenantId, row.id);
      setPrices(current => current.filter(item => item.id !== row.id));
      setStatus('Preço removido.');
      onSaved?.();
    } catch (error) {
      setStatus(financeErrorMessage(error));
    } finally { setBusy(false); }
  }

  return (
    <div className="finance-prices">
      <div className="finance-prices-head">
        <h3>Preços usados no Financeiro</h3>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => setEditing({ id: null, name: '', price: '' })}>
          <Plus size={15} /> Novo preço
        </button>
      </div>
      <p className="finance-muted">Um preço aqui vale só para os cálculos do Financeiro e tem prioridade sobre o catálogo. A IA continua usando o catálogo.</p>
      {pendingSuggestions.length > 0 && (
        <div className="finance-suggestions">
          <span>Serviços atendidos sem preço:</span>
          {pendingSuggestions.map(item => (
            <button key={item.key} type="button" className="finance-chip" onClick={() => setEditing({ id: null, name: item.name, price: '' })}>
              {item.name} <small>({item.count})</small>
            </button>
          ))}
        </div>
      )}
      {editing && (
        <form className="finance-price-editor" onSubmit={submitPrice}>
          <input aria-label="Serviço" placeholder="Nome do serviço, como aparece no agendamento" value={editing.name}
            onChange={event => setEditing(current => ({ ...current, name: event.target.value }))} required maxLength={160} />
          <div className="finance-money-input"><em>R$</em>
            <input aria-label="Preço" inputMode="decimal" placeholder="0,00" value={editing.price}
              onChange={event => setEditing(current => ({ ...current, price: event.target.value }))} required />
          </div>
          <button className="primary-button" type="submit" disabled={busy}><Save size={15} /> Salvar</button>
          <button className="secondary-button" type="button" onClick={() => setEditing(null)} aria-label="Cancelar"><X size={15} /></button>
        </form>
      )}
      {prices.length ? (
        <div className="finance-table-wrap">
          <table className="finance-table">
            <thead><tr><th>Serviço</th><th>Preço</th><th aria-label="Ações" /></tr></thead>
            <tbody>
              {prices.map(row => (
                <tr key={row.id}>
                  <td>{row.service_name}</td>
                  <td>{formatMoney(row.price_cents)}</td>
                  <td className="finance-table-actions">
                    <button type="button" className="icon-button" title="Editar" disabled={busy}
                      onClick={() => setEditing({ id: row.id, name: row.service_name, price: formatMoneyInput(row.price_cents) })}><Pencil size={14} /></button>
                    <button type="button" className={`icon-button ${confirmingId === row.id ? 'finance-danger' : ''}`}
                      title={confirmingId === row.id ? 'Confirmar remoção' : 'Remover'} disabled={busy} onClick={() => removePrice(row)}>
                      <Trash2 size={14} />{confirmingId === row.id && <span>Confirmar</span>}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="finance-muted">Nenhum preço manual. O Financeiro usa os preços do catálogo.</p>}
      {status && <p className="finance-status" role="status">{status}</p>}
    </div>
  );
}

export function FinanceAssumptions({ client, tenantId, settings, suggestions = [], onSaved }) {
  const [form, setForm] = useState(() => toForm(settings));
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { setForm(toForm(settings)); }, [settings]);

  async function submitSettings(event) {
    event.preventDefault();
    const values = {};
    for (const [field, label] of MONEY_FIELDS) {
      const cents = parseMoneyInput(form[field]);
      if (Number.isNaN(cents)) { setStatus(`Confira o valor de "${label}".`); return; }
      values[field] = cents;
    }
    for (const [field, label, , min, max] of NUMBER_FIELDS) {
      const number = Number(String(form[field]).replace(',', '.'));
      if (!Number.isFinite(number) || number < min || number > max) { setStatus(`"${label}" precisa estar entre ${min} e ${max}.`); return; }
      values[field] = field === 'follow_up_window_days' ? Math.round(number) : number;
    }
    setBusy(true);
    try {
      await saveFinanceSettings(client, tenantId, values);
      setStatus('Premissas salvas. Os números foram recalculados.');
      onSaved?.();
    } catch (error) {
      setStatus(financeErrorMessage(error));
    } finally { setBusy(false); }
  }

  return (
    <section className="panel finance-panel finance-assumptions" id="finance-assumptions">
      <SectionTitle icon={SlidersHorizontal} title="Premissas dos cálculos"
        subtitle="Esses valores alimentam os números marcados como Projetado. Só dono e gerente veem e editam." />
      <form className="finance-form" onSubmit={submitSettings}>
        {MONEY_FIELDS.map(([field, label, help]) => (
          <label key={field}>
            <span>{label}</span>
            <div className="finance-money-input"><em>R$</em>
              <input inputMode="decimal" value={form[field]} placeholder="0,00"
                onChange={event => setForm(current => ({ ...current, [field]: event.target.value }))} />
            </div>
            <small>{help}</small>
          </label>
        ))}
        {NUMBER_FIELDS.map(([field, label, help, min, max, step]) => (
          <label key={field}>
            <span>{label}</span>
            <input type="number" min={min} max={max} step={step} value={form[field]}
              onChange={event => setForm(current => ({ ...current, [field]: event.target.value }))} />
            <small>{help}</small>
          </label>
        ))}
        <div className="finance-form-actions">
          <button className="primary-button" type="submit" disabled={busy}><Save size={15} /> Salvar premissas</button>
        </div>
      </form>
      {status && <p className="finance-status" role="status">{status}</p>}

      <FinanceServicePrices client={client} tenantId={tenantId} suggestions={suggestions} onSaved={onSaved} />
    </section>
  );
}
