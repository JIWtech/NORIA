'use strict';
// Adaptador do I&C Salon (etapa 4 do plano docs/operations/plano_simulador_por_tenant.md).
// O Salon tem motor próprio: em produção, o roteador manda o turno do Salon (fase "single") para o workflow
// yxdKP0PeskDMUFSo, cujo nó "CORE | Motor conversacional" é gerado por scripts/build_noria_workflows.cjs a partir de
// n8n/sources/salon/salon_engine.js + n8n/sources/salon/conversation_adapter.cjs. O simulador roda esse código gerado,
// inteiro e sem cópia, como o n8n roda ($json, $env, this.helpers.httpRequest). Toda a rede do nó passa por aqui:
// Supabase vai para o banco em memória (com as RPCs da fila e do pedido de agendamento simuladas), Evolution é simulada
// e só o generateContent do Gemini sai, pelo cliente do núcleo (teto, modo seco, parada no 429).

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ORIGEM_SUPABASE, ORIGEM_EVOLUTION } = require('../lib/sessao.cjs');
const { TENANT_PROFILES, validateTenantProfile } = require('../../../n8n/sources/salon/tenant_profiles.cjs');

const NO_DO_MOTOR = 'CORE | Motor conversacional';
const CONTRATO_FILA = 'noria_turn_lifecycle_v1';
const TETO_TIMEOUT_PADRAO_MS = 90000;

function formatarSegundos(ms) {
  return (Math.max(0, Number(ms) || 0) / 1000).toFixed(1).replace('.', ',') + ' s';
}

function formatarLimite(ms) {
  const valor = Math.max(0, Number(ms) || 0);
  return valor % 1000 === 0 ? String(valor / 1000) + ' s' : formatarSegundos(valor);
}

function papelDaChamada(body) {
  const parts = Array.isArray(body?.system_instruction?.parts) ? body.system_instruction.parts : [];
  const primeiro = String(parts[0]?.text || '');
  if (primeiro.startsWith('Valide a resposta do salão')) return 'revisor';
  if (primeiro.startsWith('Você é um auditor de mensagens')) return 'auditor';
  if (primeiro.startsWith('Você atende clientes pelo WhatsApp desta empresa')) return 'mídia';
  if (primeiro.startsWith('Interprete a mensagem atual')) return 'proposta';
  if (parts.slice(1).some((p) => /Nenhum pedido foi gravado neste turno|CANCELAMENTO OBRIGATÓRIO/.test(String(p?.text || '')))) return 'reparo';
  return 'redação';
}

// tenant_settings com todas as colunas: o Salon lê timezone e business_hours da linha, não só de settings.
const TABELAS_DA_COPIA = { tenant_settings: '*', channels: 'tenant_id,type,status,external_id,config', tenant_service_catalog: '*' };
// O pedido de agendamento do modo contextual é gravado direto em appointments (só em memória).
const GRAVAVEIS = ['appointments', 'follow_up_jobs'];

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const cacheDoCodigo = new Map();

function perfilDaRota(rota) {
  return Object.values(TENANT_PROFILES).find((perfil) =>
    rota?.tenant_id === perfil.tenant_id
    && rota?.tenant_slug === perfil.tenant_slug
    && rota?.instance === perfil.instance) || null;
}

function codigoDoNo(raiz, perfil) {
  const validado = validateTenantProfile(perfil);
  if (typeof validado.workflow_file !== 'string' || !validado.workflow_file.trim()) {
    throw new Error('SIM_SALON_WORKFLOW_PERFIL_AUSENTE');
  }
  const chave = raiz + ':' + validado.tenant_slug;
  if (cacheDoCodigo.has(chave)) return cacheDoCodigo.get(chave);
  const workflow = JSON.parse(fs.readFileSync(path.join(raiz, validado.workflow_file), 'utf8'));
  const nos = (workflow.nodes || []).filter((no) => no.name === NO_DO_MOTOR && no.type === 'n8n-nodes-base.code');
  if (nos.length !== 1 || typeof nos[0].parameters?.jsCode !== 'string') throw new Error('SIM_SALON_NO_DO_MOTOR_AUSENTE');
  const codigo = nos[0].parameters.jsCode;
  cacheDoCodigo.set(chave, codigo);
  return codigo;
}

function aceita(rota) {
  return Boolean(perfilDaRota(rota));
}

function valorDoEnv(raiz, nome) {
  try {
    const conteudo = fs.readFileSync(path.join(raiz, '.env'), 'utf8');
    return (new RegExp('^' + nome + '=(.+)$', 'm').exec(conteudo) || [])[1]?.trim().replace(/^["']|["']$/g, '') || '';
  } catch { return ''; }
}

// $env do nó: credenciais simuladas; modelo e limite de saída vêm do .env (sem segredo). A chave real fica no núcleo.
function envDoNo(raiz, perfil) {
  const validado = validateTenantProfile(perfil);
  const sufixo = String(validado.tenant_slug).toUpperCase().replace(/[^A-Z0-9]/g, '_');
  return {
    SUPABASE_URL: ORIGEM_SUPABASE, SUPABASE_SERVICE_ROLE_KEY: 'simulador', GEMINI_API_KEY: 'via-simulador', GEMINI_ENABLED: 'true',
    GEMINI_MODEL: valorDoEnv(raiz, 'GEMINI_MODEL'), GEMINI_MAX_OUTPUT_TOKENS: valorDoEnv(raiz, 'GEMINI_MAX_OUTPUT_TOKENS'),
    // Sem nova tentativa automática: um erro do Gemini aparece no relatório em vez de gastar outra chamada.
    GEMINI_RETRY_MAX_ATTEMPTS: '1', APP_TIMEZONE: 'America/Sao_Paulo',
    ['EVOLUTION_API_URL_' + sufixo]: ORIGEM_EVOLUTION, ['EVOLUTION_API_KEY_' + sufixo]: 'simulador',
    ['EVOLUTION_INSTANCE_' + sufixo]: validado.instance, ['NORIA_INGRESS_FORWARD_TOKEN_' + sufixo]: 'simulador',
  };
}

// RPCs que o nó do Salon chama. Fila e entrega respondem como o banco real num turno sem concorrência; o pedido de
// agendamento e o cancelamento gravam só na memória. Qualquer outra RPC é bloqueada e registrada.
function criarRpcs({ banco, tenant, registro }) {
  const doChat = (corpo) => banco.tabelas.appointments?.filter((a) => a.external_conversation_id === String(corpo.p_chat)) || [];
  return {
    magia_turn_lifecycle_status: () => ({ ready: true, contract: CONTRATO_FILA }),
    magia_gemini_reserve: () => ({ allowed: true }),
    magia_gemini_release: () => ({ released: true }),
    magia_record_ai_usage: (corpo) => { (registro.consumo ||= []).push(...(corpo.p_calls || [])); return null; },
    magia_turn_suppression_status: () => ({ contract: CONTRATO_FILA, evidence: {} }),
    magia_contact_exclusion_status: () => ({ blocked: false, reason: 'simulador' }),
    magia_commit_turn: () => ({ committed: true, contract: CONTRATO_FILA }),
    magia_begin_turn_delivery: () => ({ id: crypto.randomUUID(), dispatch_allowed: true, contract: CONTRATO_FILA }),
    magia_confirm_turn_delivery: () => ({ confirmed: true, contract: CONTRATO_FILA }),
    magia_finish_turn: (corpo) => { registro.fila = corpo.p_outcome; return { finished: true, contract: CONTRATO_FILA, outcome: corpo.p_outcome }; },
    magia_fail_turn: (corpo) => { registro.fila = 'fail:' + corpo.p_error; return { finished: true, contract: CONTRATO_FILA, outcome: 'failed', retry_queued: false }; },
    magia_merge_channel_event_raw: (corpo) => {
      const evento = banco.tabelas.channel_events.find((e) => e.id === corpo.p_event);
      if (evento) evento.raw_payload = { ...(evento.raw_payload || {}), ...(corpo.p_patch || {}) };
      return { applied: true };
    },
    magia_schedule_followups: () => { registro.followups = true; return 0; },
    magia_upsert_appointment_request: (corpo) => {
      const aberto = doChat(corpo).find((a) => a.status === 'pending_confirmation' && a.metadata?.request_key === corpo.p_request);
      const linha = aberto || banco.inserir('appointments', { id: crypto.randomUUID(), tenant_id: tenant.id, channel_type: 'whatsapp',
        external_conversation_id: String(corpo.p_chat), status: 'pending_confirmation', created_at: new Date().toISOString() });
      Object.assign(linha, { title: corpo.p_title, contact_name: corpo.p_contact, starts_at: corpo.p_starts_at, ends_at: corpo.p_ends_at,
        metadata: { ...(linha.metadata || {}), ...(corpo.p_details || {}), request_key: corpo.p_request } });
      return { appointment: linha };
    },
    magia_cancel_appointment_request: (corpo) => {
      const aberto = doChat(corpo).filter((a) => a.status === 'pending_confirmation').at(-1);
      if (!aberto) return { cancelled: false };
      aberto.status = 'cancelled';
      return { cancelled: true, appointment: aberto };
    },
  };
}

function criarHttpRequest({ sessao, rpcs, registro }) {
  return async function httpRequest(opcoes) {
    const metodo = String(opcoes.method || 'GET').toUpperCase();
    const url = String(opcoes.url || '');
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      registro.gemini += 1;
      const modelo = (/\/models\/([^:]+):/.exec(url) || [])[1] || '?';
      // Papel da chamada pelo começo da instrução de sistema (redação, revisor, auditor de preço, aviso de mídia...).
      const papel = String(opcoes.body?.system_instruction?.parts?.[0]?.text || '').replace(/\s+/g, ' ').slice(0, 70);
      const papelCurto = papelDaChamada(opcoes.body);
      const pedido = Number(opcoes.timeout);
      const limiteMs = Number.isFinite(pedido) && pedido > 0 ? Math.min(TETO_TIMEOUT_PADRAO_MS, Math.floor(pedido)) : TETO_TIMEOUT_PADRAO_MS;
      const inicioChamada = Date.now();
      registro.chamadasDetalhes ||= [];
      try {
        const resposta = await sessao.gemini(metodo, url, opcoes.headers || {}, opcoes.body, { timeout: opcoes.timeout });
        const duracaoMs = Date.now() - inicioChamada;
        const candidato = resposta?.candidates?.[0];
        let texto = (candidato?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').replace(/\s+/g, ' ');
        // Resposta em JSON (revisor, auditor): só os campos verdadeiros ou preenchidos, para caber no relatório.
        try {
          const json = JSON.parse(texto);
          if (json && typeof json === 'object') texto = 'JSON ' + JSON.stringify(Object.fromEntries(Object.entries(json).filter(([, v]) => v === true || (typeof v === 'string' && v) || (v && typeof v === 'object'))));
        } catch { /* texto comum */ }
        const tempo = formatarSegundos(duracaoMs) + ' (limite ' + formatarLimite(limiteMs) + ')';
        registro.chamadasDetalhes.push({ modelo, papel, papelCurto, duracaoMs, limiteMs, fim: candidato?.finishReason || null, erro: null });
        // SIM_DETALHE=completo mostra o texto inteiro de cada chamada (diagnóstico de trechos literais do revisor).
        const limiteTexto = process.env.SIM_DETALHE === 'completo' ? Infinity : 260;
        registro.chamadas.push(modelo + ' | ' + papel + ' | ' + tempo + ' | fim=' + candidato?.finishReason + ' | ' + texto.slice(0, limiteTexto));
        return resposta;
      } catch (erro) {
        const duracaoMs = Date.now() - inicioChamada;
        const tempo = formatarSegundos(duracaoMs) + ' (limite ' + formatarLimite(limiteMs) + ')';
        const msgErro = String(erro?.message || erro).slice(0, 160);
        registro.chamadasDetalhes.push({ modelo, papel, papelCurto, duracaoMs, limiteMs, fim: null, erro: msgErro });
        registro.chamadas.push(modelo + ' | ' + papel + ' | ' + tempo + ' | ERRO ' + msgErro);
        throw erro;
      }
    }
    if (url.startsWith(ORIGEM_EVOLUTION + '/')) {
      if (!/\/message\/send(Text|Media)\//.test(url)) throw new Error('SIM_EVOLUTION_NAO_SIMULADO:' + new URL(url).pathname);
      // Imagem (flyer do tenant): simulada como o texto, com o nome do arquivo e a legenda no relatório.
      const imagem = /\/message\/sendMedia\//.test(url);
      sessao.enviados.push({ tipo: imagem ? 'foto' : 'texto', para: opcoes.body?.number, corpo: opcoes.body });
      registro.enviados.push(imagem
        ? '[imagem ' + String(opcoes.body?.fileName || '') + ']' + (opcoes.body?.caption ? ' ' + opcoes.body.caption : '')
        : String(opcoes.body?.text || ''));
      return { key: { id: 'SIM' + crypto.randomUUID().slice(0, 8) } };
    }
    if (!url.startsWith(ORIGEM_SUPABASE + '/rest/v1/')) throw new Error('SIM_HOST_NAO_PERMITIDO:' + url.split('?')[0]);
    const caminho = new URL(url).pathname.slice('/rest/v1/'.length);
    if (caminho.startsWith('rpc/')) {
      const nome = caminho.slice(4);
      registro.rpcs.push(nome);
      if (typeof rpcs[nome] !== 'function') {
        registro.bloqueadas.push('rpc ' + nome);
        throw new Error('SIM_RPC_BLOQUEADA:' + nome);
      }
      return rpcs[nome](opcoes.body || {});
    }
    if (metodo === 'GET') return sessao.banco.get(url);
    if (metodo === 'POST') return sessao.banco.post(url, opcoes.body);
    if (metodo === 'PATCH') return sessao.banco.patch(url, opcoes.body);
    throw new Error('SIM_METODO_NAO_PERMITIDO:' + metodo);
  };
}

async function rodarTurno({ sessao, rota, chatId, textos }) {
  const perfil = perfilDaRota(rota);
  if (!perfil) throw new Error('SIM_SALON_ROTA_INVALIDA');
  const { turno, ultimoEvento } = sessao.novoTurno(chatId, textos, { nome: 'Cliente Teste' });
  const politica = rota.noria_client_policy || sessao.settings().noria_client_policy;
  if (!politica) throw new Error('SIM_SALON_SEM_POLITICA');
  // Mesma entrada que o despachante e o roteador montam para o nó "Motor conversacional único" (fase single).
  const entrada = { ...rota, remoteJid: chatId, contactName: 'Cliente Teste', noria_client_policy: politica,
    noria_engine_phase: 'single', noria_engine_contract: 'noria_engine_phase_v1', noria_preclaimed_turn: turno,
    noria_business_context: { contract: 'noria_business_result_v1', tenant_slug: sessao.tenant.slug, phase: 'turn', operation: 'conversation.evaluate',
      session_id: turno.boundary_id, request_id: ultimoEvento + ':' + turno.token, provenance: 'noria_turn_dispatch_v1' } };
  const registro = { gemini: 0, chamadas: [], chamadasDetalhes: [], duracaoMs: 0, rpcs: [], bloqueadas: [], enviados: [], fila: null, followups: false };
  const rpcs = criarRpcs({ banco: sessao.banco, tenant: sessao.tenant, registro });
  const httpRequest = criarHttpRequest({ sessao, rpcs, registro });
  const pedidosAntes = new Set((sessao.banco.tabelas.appointments || []).map((a) => a.id + ':' + a.status + ':' + (a.metadata?.request_version || '')));
  const executar = new AsyncFunction('$json', '$env', codigoDoNo(sessao.raiz, perfil));
  const inicioTurno = Date.now();
  let saida;
  try {
    saida = await executar.call({ helpers: { httpRequest } }, entrada, envDoNo(sessao.raiz, perfil));
  } finally {
    registro.duracaoMs = Date.now() - inicioTurno;
  }
  const resposta = respostaDoTurno(sessao.banco.tabelas.channel_events, chatId);
  const pedidos = (sessao.banco.tabelas.appointments || []).filter((a) => a.external_conversation_id === chatId
    && !pedidosAntes.has(a.id + ':' + a.status + ':' + (a.metadata?.request_version || '')));
  return { saida: saida?.json || saida, registro, resposta, pedidos };
}

function resumoDoAdaptador(raw = {}) {
  const partes = [];
  const acoes = raw.reply_actions;
  if (acoes) partes.push('ações=' + Object.entries(acoes).filter(([, v]) => v).map(([k, v]) => (v === true ? k : k + ':' + v)).join(',') || 'nenhuma');
  for (const chave of Object.keys(raw)) {
    if (/^ic_salon_|review|price|judge|appointment_request|slot_proposal/.test(chave)) {
      const valor = JSON.stringify(raw[chave]);
      partes.push(chave + '=' + (valor.length > 220 ? valor.slice(0, 220) + '…' : valor));
    }
  }
  return partes;
}

// Resultado do turno: a última saída da conversa, sem o evento do flyer, que sai depois da resposta e não tem o diagnóstico.
function respostaDoTurno(eventos = [], chatId) {
  return eventos.filter((e) => e.external_conversation_id === chatId && e.direction === 'outbound' && !e.raw_payload?.flyer_id).at(-1);
}

function relatorio(textos, r) {
  const linhas = ['CLIENTE: ' + textos.join(' | ')];
  if (r.registro.enviados.length) for (const texto of r.registro.enviados) linhas.push('IA: ' + texto.replace(/\n/g, '\n    '));
  else linhas.push('IA: (sem resposta enviada)');
  const ev = r.resposta || {};
  const saida = r.saida || {};
  linhas.push('  [resultado] ok=' + (saida.ok !== false) + (saida.error ? ' erro=' + saida.error : '') + (saida.skipped ? ' pulado=' + saida.reason : '')
    + ' | serviço=' + (ev.service || '-') + ' estágio=' + (ev.stage || '-') + ' handoff=' + (ev.handoff === true) + ' provedor=' + (ev.ai_provider || '-')
    + (ev.ai_error ? ' ai_error=' + ev.ai_error : '') + ' | gemini=' + r.registro.gemini + ' fila=' + (r.registro.fila || '-'));
  const detalhes = Array.isArray(r.registro.chamadasDetalhes) ? r.registro.chamadasDetalhes : [];
  if (detalhes.length) {
    const maior = detalhes.reduce((a, b) => (b.duracaoMs > a.duracaoMs ? b : a));
    linhas.push('  [tempo] turno ' + formatarSegundos(r.registro.duracaoMs || 0)
      + ' | maior chamada ' + formatarSegundos(maior.duracaoMs) + ' (' + maior.modelo + ', ' + maior.papelCurto + ')');
  } else {
    linhas.push('  [tempo] turno ' + formatarSegundos(r.registro.duracaoMs || 0) + ' | sem chamadas Gemini');
  }
  const tetoErro = detalhes.find((d) => typeof d.erro === 'string' && d.erro.startsWith('SIM_TETO_DE_CHAMADAS_ATINGIDO'));
  if (tetoErro) linhas.push('  [teto] ' + tetoErro.erro + ' (aumente com SIM_MAX_CHAMADAS)');
  for (const parte of resumoDoAdaptador(ev.raw_payload || {})) linhas.push('  [diag] ' + parte);
  const flyer = saida.flyer_delivery;
  if (flyer) linhas.push('  [flyer] ' + (flyer.flyer_id || '-') + ': ' + (flyer.sent ? 'enviado'
    : 'não enviado (' + (flyer.skipped || flyer.error || 'sem motivo') + ')'));
  if (['1', 'completo'].includes(process.env.SIM_DETALHE)) for (const [i, c] of r.registro.chamadas.entries()) linhas.push('  [gemini ' + (i + 1) + '] ' + c);
  for (const p of r.pedidos) {
    linhas.push('  [pedido] ' + p.status + ' | ' + p.title + ' | início ' + p.starts_at + (p.metadata?.first_visit ? ' | primeira vez=' + p.metadata.first_visit : '')
      + (p.metadata?.request_version ? ' | versão ' + p.metadata.request_version : ''));
  }
  for (const c of r.registro.consumo || []) linhas.push('  [consumo] ' + c.operation + ' | ' + c.model + ' | entrada ' + c.input_tokens
    + ' (cache ' + c.cached_tokens + ') | saída ' + c.output_tokens);
  if (r.registro.bloqueadas.length) linhas.push('  [bloqueadas] ' + [...new Set(r.registro.bloqueadas)].join(', '));
  return linhas;
}

module.exports = { nome: 'salon', rotas: [], aceita, perfilDaRota, PERFIS: TENANT_PROFILES, IDENTIDADE: TENANT_PROFILES.ic_salon,
  TABELAS_DA_COPIA, GRAVAVEIS, rodarTurno, respostaDoTurno, relatorio, codigoDoNo, envDoNo, criarHttpRequest, minimoChamadasPorTurno: 2 };
