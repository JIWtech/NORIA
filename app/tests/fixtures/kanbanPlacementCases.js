// Quadros reais (quadro padrão em produção, 27/11/2026) e eventos típicos que o CORE grava.
// Usado pelo teste de caracterização da coluna do card: trava o comportamento atual antes da mudança
// para o mapa de papéis por quadro (docs/architecture/contrato_kanban_core_ext.md).

const board = (pairs) => pairs.map(([key, name, ownerRole], position) => ({
  id: `${key}-id`, automation_key: key, name, position, owner_role: ownerRole || 'neutral',
}));

export const BOARDS = {
  noria: board([
    ['conversas_ia', 'Conversas IA', 'ai'], ['aguardando_humano', 'Aguardando humano', 'human'], ['com_humano', 'Com humano', 'human'],
    ['finalizadas', 'Finalizadas'], ['agendamentos', 'Agendamentos'], ['conversas_abandonadas', 'Conversas abandonadas'], ['follow_ups', 'Follow Ups'],
  ]),
  joyeria: board([
    ['conversas_ia', 'Conversas IA', 'ai'], ['aguardando_humano', 'Aguardando humano', 'human'], ['com_humano', 'Atendimento humano', 'human'],
    ['finalizadas', 'Finalizadas'], ['agendamentos', 'Agendamentos'], ['conversas_abandonadas', 'Conversas abandonadas'], ['follow_ups', 'Follow Ups'],
  ]),
  ic_salon: board([
    ['conversas_ia', 'Conversas IA', 'ai'], ['aguardando_humano', 'Aguardando humano', 'human'], ['verificar_sinal', 'Verificar Sinal'],
    ['confirmar_agendamento', 'Confirmar agendamento'], ['com_humano', 'Em atendimento humano', 'human'], ['agendamentos', 'Agendamentos'],
    ['finalizadas', 'Finalizadas'], ['nao_compareceu', 'Não compareceu'], ['conversas_abandonadas', 'Conversas abandonadas'], ['follow_ups', 'Follow Ups'],
  ]),
  clinica_nubia_oficial: board([
    ['conversas_ia', 'Conversas IA', 'ai'], ['aguardando_humano', 'Aguardando humano', 'human'], ['verificar_sinal', 'Verificar Sinal'],
    ['com_humano', 'Com humano', 'human'], ['finalizadas', 'Finalizadas'], ['agendamentos', 'Agendamentos'],
    ['conversas_abandonadas', 'Conversas abandonadas'], ['follow_ups', 'Follow Ups'],
  ]),
};

// Campos técnicos como o CORE (n8n/sources/noria_core.js) e o roteador gravam em channel_events.
export const CASES = {
  ia_respondeu: { stage: 'Conversas IA', direction: 'outbound', sender_type: 'assistant', service: 'geral' },
  turno_em_andamento: { stage: 'Pipeline', direction: 'inbound' },
  agrupando_mensagens: { stage: 'Buffering', direction: 'inbound' },
  qualificacao: { stage: 'Qualificacao', direction: 'outbound', sender_type: 'assistant' },
  transferencia_pela_ia: { stage: 'Atendimento humano', direction: 'outbound', sender_type: 'assistant', handoff: true, service: 'atendimento_humano' },
  transferencia_pedida: { stage: 'Atendimento humano', direction: 'internal', handoff: true, service: 'handoff_requested' },
  atendente_assumiu: { stage: 'Atendimento humano', direction: 'internal', handoff: true, service: 'conversation_assigned', sender_type: 'agent' },
  resposta_manual: { stage: 'Atendimento humano', direction: 'outbound', service: 'manual_reply', sender_type: 'agent', delivery_status: 'sent' },
  erro_tecnico: { stage: 'Erro técnico', direction: 'outbound', sender_type: 'system', service: 'technical_error', ai_provider: 'core_error' },
  sinal_informado: { stage: 'Verificar Sinal', direction: 'outbound', sender_type: 'assistant', service: 'pagamento_sinal', raw_payload: { payment_signal: {} } },
  aguardando_sinal: { stage: 'Aguardando sinal', direction: 'outbound', sender_type: 'assistant', service: 'agendamento' },
  agendamento_confirmado: { stage: 'Agendamento confirmado', direction: 'outbound', sender_type: 'assistant', service: 'agendamento' },
  pedido_de_agendamento: { stage: 'Aguardando confirmação', direction: 'outbound', sender_type: 'assistant', service: 'agendamento_pendente' },
  orcamento: { stage: 'Orcamento solicitado', direction: 'outbound', sender_type: 'assistant' },
  numero_comercial: { stage: 'Número comercial', direction: 'outbound', sender_type: 'assistant' },
  encerrada: { stage: 'Finalizado', direction: 'internal', service: 'conversation_closed' },
  reiniciada: { stage: 'Reset', direction: 'internal', service: 'conversation_closed', ai_provider: 'conversation_reset' },
  falta: { stage: 'Finalizado', direction: 'internal', service: 'conversation_closed', raw_payload: { close_reason: 'no_show' } },
  ia_retomou: { stage: 'Conversas IA', direction: 'internal', service: 'resume_ai' },
};

export function makeEvents(slug, name, now = Date.now()) {
  const chat = `55210000${String(Object.keys(CASES).indexOf(name)).padStart(4, '0')}@s.whatsapp.net`;
  const common = { tenant_slug: slug, channel_type: 'whatsapp', external_conversation_id: chat, contact_name: 'Cliente Teste', raw_payload: {} };
  const initial = { ...common, id: `${slug}-${name}-1`, created_at: new Date(now - 20 * 60000).toISOString(),
    stage: 'Conversas IA', direction: 'inbound', sender_type: 'contact', message_text: 'oi', handoff: false };
  const incoming = { ...common, id: `${slug}-${name}-2`, created_at: new Date(now - 10 * 60000).toISOString(),
    message_text: 'mensagem', handoff: false, ...CASES[name] };
  return { initial, incoming };
}
