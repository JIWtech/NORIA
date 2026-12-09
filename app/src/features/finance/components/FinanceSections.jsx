import React from 'react';
import {
  AlarmClockOff, BadgeDollarSign, CalendarClock, CircleDollarSign, Clock3, MessageCircleReply,
  PiggyBank, Receipt, Repeat2, Sparkles, TrendingDown, Wallet,
} from 'lucide-react';
import { formatMoney, formatPercent } from '../utils/financeAnalytics.js';
import { BarList, GoalBar } from './FinanceCharts.jsx';
import { KindBadge, KpiCard, SectionTitle } from './FinanceParts.jsx';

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

export function FinanceKpis({ revenue, comparison, forecast, goal, attendance }) {
  return (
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
      {goal && (
        <article className="finance-kpi finance-tone-brand">
          <header><span className="finance-kpi-label"><PiggyBank size={15} /> Meta do período</span><KindBadge kind="projetado" formula="Meta mensal × dias do período ÷ 30." /></header>
          <strong className="finance-kpi-value">{formatPercent(goal.progress)}</strong>
          <GoalBar goal={goal} />
        </article>
      )}
    </div>
  );
}

export function FinanceNoriaSection({ noria, settings }) {
  return (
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
  );
}

export function FinanceSalesSection({ sales, settings }) {
  if (!sales?.active) return null;
  return (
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
  );
}
