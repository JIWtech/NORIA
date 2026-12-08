// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Lê do motor: rawText; usa normalizeText e settingsFor.
function compactCommandText(value) {
  return normalizeText(value)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function paymentSignalSettingsFor(context = {}) {
  const settings = settingsFor(context);
  const payment = settings.payment && typeof settings.payment === 'object' ? settings.payment : {};
  const explicitlyEnabled = settings.payment_signal_enabled ?? payment.enabled;
  const hasPaymentConfig = Boolean(settings.appointment_payment_trigger || payment.signal_trigger || payment.pix_key || settings.pix_key);
  return {
    enabled: explicitlyEnabled === true || explicitlyEnabled === 'true' || (explicitlyEnabled === undefined && hasPaymentConfig),
    trigger: String(settings.appointment_payment_trigger || payment.signal_trigger || 'SINAL PAGO').trim() || 'SINAL PAGO',
  };
}

function paymentSignalTriggerFor(context = {}) {
  return paymentSignalSettingsFor(context).trigger;
}

function isPaymentSignalPaidText(value = rawText, context = {}) {
  const config = paymentSignalSettingsFor(context);
  if (!config.enabled) return false;
  // Comando operacional configurado pelo tenant (linha exata). Declaração em linguagem natural é interpretada pelo Gemini.
  const expected = compactCommandText(config.trigger);
  return String(value).split('\n').some(line => compactCommandText(line) === expected);
}

function paymentSignalConfirmationMessage(context = {}) {
  const settings = settingsFor(context);
  const payment = settings.payment && typeof settings.payment === 'object' ? settings.payment : {};
  const configured = String(settings.payment_signal_confirmation_message || payment.confirmation_message || '').trim();
  if (configured) return configured;
  return 'Reserva efetuada! Recebemos sua confirmacao de sinal. A equipe vai conferir o pagamento e seguir com a confirmacao por aqui.';
}

function paymentSignalAckMessage(context = {}) {
  const settings = settingsFor(context);
  const payment = settings.payment && typeof settings.payment === 'object' ? settings.payment : {};
  const configured = String(settings.payment_signal_ack_message || payment.ack_message || '').trim();
  if (configured) return configured;
  return 'T\u00e1 bom! Vou confirmar aqui, um momento.';
}

function paymentSignalStageFor(context = {}) {
  const settings = settingsFor(context);
  const payment = settings.payment && typeof settings.payment === 'object' ? settings.payment : {};
  const configured = String(settings.payment_signal_stage || payment.kanban_stage || '').trim();
  return configured || 'Verificar Sinal';
}
