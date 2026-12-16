'use strict';
// Adaptador do motor de varejo (rota retail_v1, ex.: Joyeria). Portado de clients/joyeria/simulador.
// Diferença do simulador antigo: o catálogo vem da cópia do que está no ar, não dos arquivos de proposta do repositório,
// e o motor entra inteiro (menos o que o simulador substitui), não por uma lista fixa de funções.

const { prepararAudios } = require('../lib/audio.cjs');

const TABELAS_DA_COPIA = { tenant_settings: 'tenant_id,settings', channels: 'tenant_id,type,status,external_id,config',
  product_catalog_items: '*', product_catalog_item_images: '*', product_catalog_assets: '*', follow_up_policies: '*' };

async function rodarTurno({ sessao, rota, arquivoExt, chatId, textos }) {
  const { turno, ultimoEvento, atuais } = sessao.novoTurno(chatId, await prepararAudios(sessao, textos), { nome: 'Cliente Teste' });
  const settings = sessao.settings();
  const politica = rota.noria_client_policy || settings.noria_client_policy;
  if (!politica) throw new Error('SIM_VAREJO_SEM_POLITICA');
  const entrada = { ...rota, remoteJid: chatId, noria_client_policy: politica, noria_preclaimed_turn: turno, turn: turno,
    noria_business_context: { contract: 'noria_business_result_v1', session_id: 'initial', request_id: ultimoEvento + ':' + turno.token, provenance: 'noria_turn_dispatch_v1' } };
  const context = { tenant: { id: sessao.tenant.id, slug: sessao.tenant.slug }, settings: { settings } };
  const historico = sessao.historico(chatId, atuais).filter((evento) => evento.message_text);
  const sink = { eventos: [], entregue: null, concluido: null };
  const fases = ['runRetailTurnPrepare', 'runRetailTurnFinalize', 'turnPipelineFor'];
  const pipeline = sessao.motor(entrada, turno, sink, fases).turnPipelineFor(context);
  if (!pipeline) throw new Error('SIM_PIPELINE_NAO_SELECIONADO');
  const preparado = await sessao.motor(entrada, turno, sink, fases).runRetailTurnPrepare(context, pipeline, historico, { raw_payload: {} }, { lockedByHuman: false });
  if (preparado.noria_terminal) return { preparado, sink, enviados: [] };
  const decidido = (await sessao.ext(arquivoExt)(preparado)).json;
  const antes = sessao.enviados.length;
  const chamadasAntes = sessao.chamadas.length;
  const resultado = await sessao.motor(decidido, turno, sink, fases).runRetailTurnFinalize(context, pipeline, historico, { raw_payload: {} }, { lockedByHuman: false });
  return { preparado, decidido, resultado, sink, transcricoes: Object.values(turno.audio_transcriptions || {}).map((a) => a.text), enviados: sessao.enviados.slice(antes), chamadas: sessao.chamadas.slice(chamadasAntes) };
}

function relatorio(textos, r, sessao) {
  const itens = sessao.copia.tabelas.product_catalog_items || [];
  const nomeDe = (id) => itens.find((item) => item.id === id)?.name || id;
  const linhas = ['CLIENTE: ' + textos.join(' | ')];
  for (const texto of r.transcricoes || []) linhas.push('  [transcrição] ' + texto);
  const s = r.preparado?.semantic_intent || {};
  if (r.preparado?.semantic_failure) linhas.push('  [interpretação falhou] ' + r.preparado.semantic_failure);
  linhas.push('  [interpretação] intenção=' + s.primary_intent + ' confiança=' + s.confidence + ' decisão=' + s.customer_decision?.value
    + ' insatisfação=' + (s.dissatisfaction?.present ? s.dissatisfaction.level || 'sem nível' : 'não') + ' fora_do_catálogo=' + (s.unlisted_request?.requested === true)
    + ' interesse=' + s.commercial_interest?.present + ' material=' + s.material_requested?.value
    + ' produtos=' + (s.products || []).map((p) => nomeDe(p.item_id) + '(' + p.role + ')').join('; '));
  const d = r.decidido?.commercial_decision || {};
  const a = d.actions || {};
  linhas.push('  [EXT] status=' + d.status + ' motivos=' + (d.reason_codes || []).join(',')
    + ' | aviso=' + (a.notify_specialist?.required ? a.notify_specialist.reasons.join('+') : 'não')
    + ' | handoff=' + (a.handoff?.required ? a.handoff.reason : 'não')
    + ' | fotos=' + (a.send_product_media?.allowed ? (a.send_product_media.items || [a.send_product_media])
      .map((entrada) => nomeDe(entrada.item_id) + ' x' + (entrada.asset_ids || []).length).join(' + ') : 'não (' + a.send_product_media?.reason + ')')
    + ' | link=' + (a.send_site_link?.allowed ? 'sim' : 'não'));
  linhas.push('IA: ' + (r.sink.entregue?.texto || '(sem resposta)').replace(/\n/g, '\n    '));
  for (const m of r.enviados || []) linhas.push('  [envio simulado] ' + (m.tipo === 'foto' ? 'foto ' + (m.corpo?.fileName || '') : 'texto: ' + String(m.corpo?.text || '').slice(0, 200)));
  const execucao = r.resultado?.retail_execution;
  const evento = r.sink.eventos.at(-1) || {};
  linhas.push('  [execução] fotos=' + (execucao?.media?.status || '-') + ' aviso=' + (execucao?.notice?.status || '-') + ' handoff=' + execucao?.handoff?.executed
    + (evento.ai_error ? ' | erro: ' + evento.ai_error : ''));
  if (execucao?.media?.skipped?.length) linhas.push('  [fotos não enviadas] ' + execucao.media.skipped.join(', '));
  const auditoria = evento.raw_payload?.retail_pipeline?.audit;
  if (auditoria?.length) linhas.push('  [conferência] ' + auditoria.join(','));
  if (process.env.SIM_DETALHE === '1') for (const [i, c] of (r.chamadas || []).entries()) linhas.push('  [gemini ' + (i + 1) + '] ' + c.modelo + ' | fim=' + c.fim + ' | ' + c.texto.slice(0, 400));
  return linhas;
}

module.exports = { nome: 'varejo', rotas: ['retail_v1'], TABELAS_DA_COPIA, rodarTurno, relatorio, minimoChamadasPorTurno: 3 };
