'use strict';
// Adaptador do motor de serviços (rota services_v1, ex.: Núbia). Portado de clients/clinica_nubia_oficial/simulador.
// Um turno: prepare do motor -> decisão da EXT -> finalize do motor, com o lote de mensagens do cenário.

// tenant_settings inteira: o motor lê as colunas business_hours e timezone, além de settings.
const TABELAS_DA_COPIA = { tenant_settings: '*', channels: 'tenant_id,type,status,external_id,config',
  tenant_service_catalog: '*', follow_up_policies: '*' };

// Igual a loadTenantContext de produção: context.settings é a linha inteira de tenant_settings (business_hours, timezone, settings).
function contextoDoMotor(sessao) {
  const linha = sessao.linhaSettings() || {};
  const settings = linha.settings || {};
  return { tenant: { id: sessao.tenant.id, slug: sessao.tenant.slug, name: settings.business_facts?.name || sessao.tenant.slug }, settings: { ...linha, settings } };
}

// disponibilidade: horários livres FICTÍCIOS do cenário. Com ela, a consulta de agenda segue o caminho de produção (fase
// availability do motor real, com a RPC simulada, e nova decisão da EXT com a prova); sem ela, a consulta não roda.
async function rodarTurno({ sessao, rota, arquivoExt, chatId, textos, disponibilidade: horariosLivres }) {
  const { turno, ultimoEvento, atuais } = sessao.novoTurno(chatId, textos);
  const chamadasAntes = sessao.chamadas.length;
  const base = { ...rota, remoteJid: chatId,
    noria_business_context: { contract: 'noria_business_result_v1', session_id: 'initial', request_id: ultimoEvento + ':' + turno.token, provenance: 'noria_turn_dispatch_v1' } };
  const ext = sessao.ext(arquivoExt);
  const politica = rota.noria_client_policy || (await ext({ ...base, noria_dispatch_phase: 'bootstrap', turn: turno })).json.noria_client_policy;
  const context = contextoDoMotor(sessao);
  const historico = sessao.historico(chatId, atuais);
  const sink = { eventos: [], entregue: null, concluido: null };
  const entrada = { ...base, noria_client_policy: politica, noria_preclaimed_turn: turno, turn: turno };
  const fases = ['runServicesTurnPrepare', 'runServicesTurnFinalize', 'turnPipelineFor'];
  const pipeline = sessao.motor(entrada, turno, sink, fases).turnPipelineFor(context);
  if (!pipeline) throw new Error('SIM_PIPELINE_NAO_SELECIONADO');
  const preparado = await sessao.motor(entrada, turno, sink, fases).runServicesTurnPrepare(context, pipeline, historico, { raw_payload: {} }, { lockedByHuman: false });
  if (preparado.noria_terminal) return { preparado, sink, chamadas: sessao.chamadas.slice(chamadasAntes) };
  let decidido = (await ext(preparado)).json;
  const disponibilidade = decidido.commercial_decision?.actions?.check_availability?.allowed === true;
  let consulta = null;
  if (disponibilidade && Array.isArray(horariosLivres)) {
    sessao.rpcs.magia_appointment_availability = (corpo) => ({ unit_id: corpo.p_unit, date: corpo.p_date, available_starts: [...horariosLivres] });
    try {
      const comProva = await sessao.motor({ ...decidido, noria_phase: 'availability' }, turno, sink, [...fases, 'runServicesAvailability'])
        .runServicesAvailability(context, pipeline, historico);
      consulta = { horarios: comProva.availability?.available_starts || null, erro: comProva.availability_error || null };
      decidido = (await ext(comProva)).json;
    } finally {
      delete sessao.rpcs.magia_appointment_availability;
    }
  }
  const resultado = await sessao.motor(consulta ? decidido : { ...decidido, availability: null }, turno, sink, fases)
    .runServicesTurnFinalize(context, pipeline, historico, { raw_payload: {}, tenant_id: sessao.tenant.id, external_conversation_id: chatId }, { lockedByHuman: false });
  return { preparado, decidido, resultado, sink, consulta, disponibilidadeNaoConsultada: disponibilidade && !consulta, chamadas: sessao.chamadas.slice(chamadasAntes) };
}

function relatorio(textos, r) {
  const linhas = ['CLIENTE: ' + textos.join(' | ')];
  const s = r.preparado?.semantic_intent || {};
  if (r.preparado?.semantic_failure) linhas.push('  [interpretação falhou] ' + r.preparado.semantic_failure);
  linhas.push('  [interpretação] intenção=' + s.primary_intent + ' confiança=' + s.confidence + ' esclarecer=' + s.conversation?.requires_clarification
    + ' pedidos=' + (s.info_requests || []).map((i) => i.topic).join(',') + ' serviços=' + (s.services || []).map((x) => x.service_id).join(','));
  const d = r.decidido?.commercial_decision || {};
  linhas.push('  [EXT] status=' + (d.status || r.decidido?.commercial_decision_status) + ' motivos=' + (d.reason_codes || []).join(',') + ' fatos=' + (d.facts || []).length
    + ' blocos=' + (d.approved_blocks || []).map((b) => b.key).join(',') + ' handoff=' + (d.actions?.handoff?.required ? d.actions.handoff.reason : 'não')
    + (r.disponibilidadeNaoConsultada ? ' | disponibilidade pedida (não consultada no simulador)' : '')
    + (r.consulta ? ' | agenda FICTÍCIA do cenário: ' + (r.consulta.horarios ? r.consulta.horarios.join(',') || 'sem horários' : 'erro ' + r.consulta.erro) : ''));
  const evento = r.sink.eventos.at(-1) || {};
  const sp = evento.raw_payload?.services_pipeline || {};
  linhas.push('IA: ' + (r.sink.entregue?.texto || '(sem resposta)').replace(/\n/g, '\n    '));
  linhas.push('  [resultado] handoff=' + (r.sink.entregue?.handoff === true) + ' provedor=' + evento.ai_provider + (evento.ai_error ? ' erro=' + evento.ai_error : '')
    + (sp.audit?.semantic?.tolerated_failures ? ' | TOLERADO=' + sp.audit.semantic.tolerated_failures.join(',') : ''));
  // Frases reprovadas removidas da segunda redação antes da entrega (servicesStripRejectedSentences no motor).
  for (const frase of sp.audit?.semantic?.removed_sentences || []) {
    linhas.push('  [frase removida após ' + (sp.audit.semantic.removed_after_failures || []).join(',') + '] ' + frase);
  }
  for (const c of sp.rejected_candidates || []) {
    linhas.push('  [candidata rejeitada] ' + c.failures.join(',') + ' :: ' + String(c.reply || '').slice(0, 160));
    for (const a of c.failed_assertions || []) linhas.push('      [reprovada] ' + (a.failures || []).join(',') + ' :: ' + String(a.text || '').slice(0, 160));
  }
  // SIM_DETALHE=1 mostra cada chamada (início); SIM_DETALHE=completo mostra o texto inteiro, com as claims do compositor.
  const limite = process.env.SIM_DETALHE === 'completo' ? Infinity : 400;
  if (['1', 'completo'].includes(process.env.SIM_DETALHE)) for (const [i, c] of (r.chamadas || []).entries()) linhas.push('  [gemini ' + (i + 1) + '] ' + c.modelo + ' | fim=' + c.fim + ' | ' + c.texto.slice(0, limite));
  return linhas;
}

module.exports = { nome: 'servicos', rotas: ['services_v1'], TABELAS_DA_COPIA, contextoDoMotor, rodarTurno, relatorio, minimoChamadasPorTurno: 3 };
