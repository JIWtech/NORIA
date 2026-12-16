'use strict';
// Sessão de simulação de um tenant: monta, sobre a cópia local e o banco em memória, tudo o que o motor real e a EXT
// real esperam do n8n (globais do nó, Evolution, fila do turno). Usada por todos os adaptadores.

const crypto = require('node:crypto');
const { criarBancoMemoria } = require('./banco_memoria.cjs');
const { criarFonteDaCopia } = require('./fonte_dados.cjs');
const { SOBRESCRITAS_PADRAO, GLOBAIS_DE_ENTRADA, carregarFonteDoMotor, instanciarMotor, criarExecutorExt, carregarCodigoExt } = require('./motor.cjs');

const ORIGEM_SUPABASE = 'https://simulador.supabase.co';
const ORIGEM_EVOLUTION = 'https://evolution.simulador';

function instanciaDaCopia(copia) {
  const canal = (copia.tabelas.channels || []).find((c) => c.type === 'whatsapp' && c.status === 'active');
  const config = canal?.config && typeof canal.config === 'object' ? canal.config : {};
  return config.instance_name || config.instance || config.evolution_instance || canal?.external_id || null;
}

// geminiHttp: cliente do núcleo (criarClienteGemini). Evolution fica simulada; qualquer outro host é recusado pelo cliente.
// O motor só envia foto cujo endereço está no mesmo servidor do SUPABASE_URL. Na simulação, SUPABASE_URL é o Supabase
// simulado, então os endereços das fotos da cópia passam a apontar para ele, só em memória (a cópia gravada não muda).
function copiaComFotosNoSimulador(copia) {
  const assets = copia.tabelas.product_catalog_assets;
  if (!Array.isArray(assets)) return copia;
  const trocar = (endereco) => {
    try {
      const url = new URL(endereco);
      return url.pathname.startsWith('/storage/v1/') ? ORIGEM_SUPABASE + url.pathname + url.search : endereco;
    } catch { return endereco; }
  };
  return { ...copia, tabelas: { ...copia.tabelas, product_catalog_assets: assets.map((asset) => ({ ...asset, public_url: asset.public_url ? trocar(asset.public_url) : asset.public_url })) } };
}

// gravaveis: tabelas extras que o adaptador deixa o motor gravar, só em memória (ex.: appointments no Salon).
function criarSessao({ raiz, copia: copiaGravada, geminiHttp, gravaveis = [] }) {
  const copia = copiaComFotosNoSimulador(copiaGravada);
  const fonte = criarFonteDaCopia(copia);
  // rpcs: RPCs simuladas, preenchidas pelo adaptador só durante o turno que precisa delas (ex.: consulta de agenda fictícia).
  const rpcs = {};
  const banco = criarBancoMemoria({ origem: ORIGEM_SUPABASE, fonte, gravaveis: ['conversation_turn_queue', ...gravaveis], rpcs });
  const tenant = { id: copia.tenant_id, slug: copia.slug };
  const instancia = instanciaDaCopia(copia);
  if (!instancia) throw new Error('SIM_TENANT_SEM_CANAL_WHATSAPP_ATIVO');
  const enviados = [];
  const chamadas = [];
  const motorFonte = carregarFonteDoMotor({ raiz });
  const audios = new Map();
  // Turno com áudio usa a transcrição do motor real: arquivo vindo da Evolution simulada e gravação só em memória.
  const SEM_TRANSCRICAO_SIMULADA = SOBRESCRITAS_PADRAO.filter((nome) => nome !== 'transcribeTurnAudio');
  const baixarAudio = async ({ url, body }) => {
    const audio = audios.get(body?.message?.key?.id);
    if (!String(url).startsWith(ORIGEM_EVOLUTION + '/chat/getBase64FromMediaMessage/') || !audio) throw new Error('SIM_AUDIO_NAO_ENCONTRADO');
    return audio;
  };

  const envDoMotor = (nome, padrao = '') => {
    const fixo = { SUPABASE_URL: ORIGEM_SUPABASE, SUPABASE_SERVICE_ROLE_KEY: 'simulador', GEMINI_API_KEY: 'via-simulador' };
    if (Object.prototype.hasOwnProperty.call(fixo, nome)) return fixo[nome];
    if (/^EVOLUTION_API_URL/.test(nome)) return ORIGEM_EVOLUTION;
    if (/^EVOLUTION_API_KEY/.test(nome)) return 'simulador';
    if (/^EVOLUTION_INSTANCE/.test(nome)) return instancia;
    return padrao ?? '';
  };

  async function httpJson(method, url, headers, body, options) {
    if (String(url).startsWith(ORIGEM_EVOLUTION + '/')) {
      if (!/\/message\/send(Text|Media)\//.test(url)) throw new Error('SIM_EVOLUTION_NAO_SIMULADO:' + new URL(url).pathname);
      enviados.push({ tipo: url.includes('sendMedia') ? 'foto' : 'texto', para: body?.number, corpo: body });
      return { key: { id: 'SIM' + enviados.length } };
    }
    const resposta = await geminiHttp(method, url, headers, body, options);
    // Texto de cada resposta do Gemini (sem a chave), para o relatório com SIM_DETALHE=1 mostrar rascunhos reprovados.
    const candidato = resposta?.candidates?.[0];
    chamadas.push({ modelo: (/\/models\/([^:]+):/.exec(url) || [])[1] || '?', fim: candidato?.finishReason,
      texto: (candidato?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').replace(/\s+/g, ' ') });
    return resposta;
  }

  const historico = (chatId, excluir = new Set()) => banco.tabelas.channel_events
    .filter((evento) => evento.external_conversation_id === chatId && !excluir.has(evento.id));

  // Mensagens do lote como eventos de entrada e o turno reivindicado na fila, como o despachante faz em produção.
  function novoTurno(chatId, textos, { nome = 'Cliente' } = {}) {
    const mensagens = textos.map((item, i) => {
      // Áudio (lib/audio.cjs) chega ao motor como em produção: "[audio]" no texto e o arquivo na Evolution.
      const texto = item?.audio ? '[audio]' : item;
      const raw = { content_type: item?.audio ? 'audio' : 'text' };
      const criado = new Date(Date.now() + i * 1000).toISOString();
      const id = crypto.randomUUID();
      banco.inserir('channel_events', { id, tenant_id: tenant.id, tenant_slug: tenant.slug, channel_type: 'whatsapp', external_conversation_id: chatId,
        external_message_id: 'SIM' + id.slice(0, 8), direction: 'inbound', sender_type: 'contact', message_text: texto, raw_payload: raw, created_at: criado, ai_provider: null });
      if (item?.audio) audios.set('SIM' + id.slice(0, 8), item.audio);
      return { event_id: id, id: 'SIM' + id.slice(0, 8), text: texto, name: nome, received_at: criado, raw: { ...raw } };
    });
    const token = crypto.randomUUID();
    const turno = { claimed: true, contract: 'noria_turn_lifecycle_v1', tenant_slug: tenant.slug, instance: instancia, token, boundary_id: 'initial', messages: mensagens };
    // Uma linha por conversa, como em produção: o turno novo substitui o anterior (o motor confere o token atual na fila).
    const fila = banco.tabelas.conversation_turn_queue || [];
    banco.tabelas.conversation_turn_queue = fila.filter((linha) => !(linha.tenant_id === tenant.id && linha.chat_id === chatId));
    banco.inserir('conversation_turn_queue', { tenant_id: tenant.id, channel_type: 'whatsapp', chat_id: chatId, phase: 'sending', token,
      lease_until: new Date(Date.now() + 120000).toISOString(), claimed: mensagens.map((m) => ({ event_id: m.event_id })) });
    return { turno, mensagens, ultimoEvento: mensagens.at(-1).event_id, atuais: new Set(mensagens.map((m) => m.event_id)) };
  }

  // Globais do nó do n8n para uma fase do motor. sink recebe o que o motor gravaria e enviaria.
  function motor(entrada, turno, sink, exportacoes) {
    const texto = turno.messages.map((m) => m.text).join('\n');
    const globais = {
      // $json: o código compilado para o n8n lê a fase do nó na primeira linha.
      $json: {}, helpers: {}, ingressItem: {}, inputJson: entrada, noriaPhase: entrada.noria_phase || 'prepare', tenantSlug: tenant.slug, chatId: entrada.remoteJid,
      from: { first_name: 'Cliente' }, firstName: 'Cliente', chat: { id: entrada.remoteJid }, message: {}, update: {},
      rawText: texto, originalTextOrCaption: '', displayMessageText: '', normalized: texto.toLowerCase().trim(),
      turn: turno, tenantBusinessRules: entrada.noria_client_policy || {},
      supabaseGet: (endpoint) => banco.get(endpoint),
      supabasePost: (endpoint, linha) => banco.post(endpoint, linha),
      supabasePatch: (endpoint, alteracao) => banco.patch(endpoint, alteracao),
      httpJson, env: envDoMotor,
      commit: async () => true,
      complete: async (status) => { sink.concluido = status; },
      saveEvent: async (evento) => { sink.eventos.push(JSON.parse(JSON.stringify(evento))); },
      sendChannelMessage: async (context, textoResposta, evento) => {
        sink.entregue = { texto: textoResposta, handoff: evento.handoff === true };
        banco.inserir('channel_events', { id: crypto.randomUUID(), tenant_id: tenant.id, tenant_slug: tenant.slug, channel_type: 'whatsapp',
          external_conversation_id: entrada.remoteJid, direction: 'outbound', sender_type: 'assistant', message_text: textoResposta,
          handoff: evento.handoff === true, ai_provider: evento.ai_provider, created_at: new Date().toISOString() });
        return { sent: true };
      },
      queueRpc: async () => ({ committed: true, contract: 'noria_turn_lifecycle_v1' }),
      transcribeTurnAudio: async () => {},
      usageGate: () => ({ allowed: true }),
      markUsage: () => {},
    };
    if (!turno.messages.some((m) => audios.has(m.id))) return instanciarMotor(motorFonte, globais, exportacoes);
    delete globais.transcribeTurnAudio;
    Object.assign(globais, { helpers: { httpRequest: baixarAudio }, $binary: {},
      supabasePost: (endpoint, linha) => (endpoint === '/rest/v1/rpc/magia_merge_channel_event_raw' ? { applied: true } : banco.post(endpoint, linha)) });
    return instanciarMotor(carregarFonteDoMotor({ raiz, sobrescritas: SEM_TRANSCRICAO_SIMULADA }), globais, exportacoes,
      { exigir: [...SEM_TRANSCRICAO_SIMULADA, ...GLOBAIS_DE_ENTRADA] });
  }

  const lerParaExt = (url) => banco.get(url);
  const envDaExt = { SUPABASE_URL: ORIGEM_SUPABASE, SUPABASE_SERVICE_ROLE_KEY: 'simulador' };
  const ext = (arquivo) => criarExecutorExt({ codigo: carregarCodigoExt({ raiz, arquivo }), ler: lerParaExt, env: envDaExt });
  const roteador = criarExecutorExt({ codigo: carregarCodigoExt({ raiz, arquivo: 'n8n/sources/noria_router.js' }), ler: lerParaExt, env: envDaExt });

  return {
    tenant, instancia, banco, rpcs, enviados, chamadas, copia, novoTurno, historico, motor, ext, raiz, gemini: geminiHttp,
    // Roteador real: decide a rota (serviços, varejo, genérico, vendas) e a EXT, como em produção.
    rotear: async (chatId) => (await roteador({ tenant_slug: tenant.slug, tenant_id: tenant.id, instance: instancia, remoteJid: chatId })).json,
    settings: () => (copia.tabelas.tenant_settings || [])[0]?.settings || {},
    linhaSettings: () => (copia.tabelas.tenant_settings || [])[0] || {},
  };
}

module.exports = { ORIGEM_SUPABASE, ORIGEM_EVOLUTION, criarSessao, instanciaDaCopia };
