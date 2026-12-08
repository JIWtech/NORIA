// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Retomada da sessão: resume o único agendamento do próprio contato (ou
// passa à equipe) e traduz o portão de uso do Gemini em motivo de diagnóstico. Usa sessionHandoffMessage (de cada
// motor) e os módulos appointment_state e appointment_booking.
async function sessionRecall(context, reason = 'recall') {
  // Never search another customer's number or import archived bot assertions.
  if (reason !== 'recall') return { text: sessionHandoffMessage(context), handoff: true, reason };
  try {
    const result = await loadAppointments(context.tenant.id, true);
    if (result.overflow || result.rows.length !== 1) return {
      text: sessionHandoffMessage(context), handoff: true,
      reason: result.rows.length ? 'previous_context_ambiguous' : 'previous_context_not_found'
    };
    const row = result.rows[0];
    const status = {
      pending_payment: 'aguardando o sinal', payment_reported: 'aguardando a confer\u00eancia do sinal',
      confirmed: 'confirmado', scheduled: 'agendado', cancelled: 'cancelado', canceled: 'cancelado', completed: 'conclu\u00eddo', done: 'conclu\u00eddo', no_show: 'registrado como falta'
    }[row.status];
    if (!status) return { text: sessionHandoffMessage(context), handoff: true, reason: 'previous_status_unknown' };
    return {
      text: 'Encontrei uma reserva para ' + appointmentDateLabel(row) + ', com status ' + status
        + '. \u00c9 sobre esse atendimento que voc\u00ea quer falar?', handoff: false, reason: 'previous_appointment_found', appointment_id: row.id
    };
  } catch {
    return { text: sessionHandoffMessage(context), handoff: true, reason: 'previous_context_lookup_failed' };
  }
}

function sessionUsageDiagnostic(gate) {
  return {
    reason: gate.forceMock ? 'tenant_ai_disabled' : !gate.enabled ? 'provider_disabled'
      : !gate.hasKey ? 'provider_key_missing' : 'daily_limit_reached',
    daily_limit: gate.dailyLimit, used_today: gate.usedToday
  };
}
