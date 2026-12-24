// Módulo dos dois motores (noria_core.js e salon/salon_engine.js) e do roteador de comandos (n8n/code/command_router.js),
// projetado pelo build. Edite aqui e copie para as regiões; ver scripts/lib/shared_regions.cjs. Preenche o modelo de
// mensagem do tenant ({nome}, {servicos}, {data} e {hora}) com os dados do agendamento, no fuso do tenant.
function renderAppointmentRequest(template, appointment, timeZone, invalidMessage = 'APPOINTMENT_REQUEST_TEMPLATE_INVALID') {
  const zone = String(timeZone || 'America/Sao_Paulo');
  const start = new Date(appointment.starts_at);
  const values = {
    nome: appointment.contact_name || '',
    // Pedido de avaliação presencial: a mensagem deixa claro que é a avaliação, não o serviço.
    servicos: (appointment.metadata?.evaluation_visit === true ? 'Avaliação de ' : '') + (appointment.metadata?.services || []).join(' e '),
    data: new Intl.DateTimeFormat('pt-BR', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long' }).format(start),
    hora: new Intl.DateTimeFormat('pt-BR', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(start),
  };
  const text = String(template || '').replace(/\{(nome|servicos|data|hora)\}/g, (_, key) => values[key]);
  if (/[{}]/.test(text) || !text.trim()) throw new Error(invalidMessage);
  return text.trim();
}
