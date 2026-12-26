// NORIA EXT JOYERÍA — decisão comercial da venda consultiva (capability retail_v1).
// Fonte canônica: scripts/build_noria_workflows.cjs projeta este arquivo no workflow da EXT.
// Contrato: docs/operations/retail_pipeline_v1.md
//
// Papel: AUTORIZAR ou RECUSAR ações comerciais do turno. Só lê (GET) tenants, channels, tenant_settings,
// product_catalog_items e product_catalog_item_images. Não escreve no Supabase, não envia mensagens,
// não avisa ninguém, não chama o Gemini. O CORE executa apenas o que esta decisão autorizar.
// Nenhum produto, preço, número de telefone ou critério de material vive aqui: tudo vem do cadastro do
// tenant (settings.retail_policy e catálogo). A intenção vem do contrato semântico do Gemini, nunca de regex.

const input = $json || {};
// Qualquer falha (identidade, cadastro, leitura do banco) vira erro estruturado, nunca exceção: o CORE recebe
// commercial_decision_status 'error', recusa a decisão e fecha o turno para revisão, sem efeito nenhum
// (COMMERCIAL_SOURCE_UNAVAILABLE volta para a fila). Uma exceção
// aqui interromperia o roteador antes da finalização e o turno só seria liberado pela recuperação da fila.
const decisionError = code => ({ json: { ...input, noria_phase: 'finalize', commercial_decision: null,
  commercial_decision_status: 'error', commercial_decision_error: code, commercial_identity: null } });
const decide = async () => {
const EXPECTED_SLUG = 'joyeria';
const CONTRACT_VERSION = '1.0';
const SEMANTIC_CONTRACT = 'noria_retail_semantic_intent_v1';
const DECISION_CONTRACT = 'noria_retail_decision_v1';
const PROVENANCE = 'joyeria_extension_commercial_decide_v1';
const PROFILE = 'retail_consultative_v1';
const PIPELINE_CAPABILITY = 'retail_v1';

// Vocabulário técnico do contrato (não são decisões comerciais).
const INTENTS = ['product_inquiry', 'price_inquiry', 'browsing', 'purchase_intent', 'exchange_request', 'home_visit_request',
  'care_or_warranty', 'store_info', 'human_request', 'complaint', 'other', 'ambiguous'];
const ROLES = ['mentioned', 'asked_about', 'compared', 'interested', 'selected'];
const INTEREST_ROLES = ['asked_about', 'compared', 'interested', 'selected'];
const MATERIALS = ['ouro_macico', 'material_nobre', 'blend', 'banhado_revestido', 'prata', 'aco', 'outro', 'desconhecido', 'none'];
const DECISIONS = ['decided', 'exploring', 'undefined'];
const CONFIDENCE = ['low', 'medium', 'high'];
// Motivos genéricos: o material concreto (ex.: blend) vai em notify_specialist.materials, vindo do catálogo e da política.
const SPECIALIST_REASONS = ['material_regra_propria', 'alto_padrao', 'cliente_decidido'];
// Pedidos que a IA responde com os fatos do negócio, sem precisar de um produto.
const FACTUAL_INTENTS = ['store_info', 'care_or_warranty', 'home_visit_request'];
const ITEM_FIELDS = 'id,tenant_id,item_code,name,category,material_class,offerable,active,price_cents,currency,price_status,sale_unit,width_mm,site_url';
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

const isObj = value => value && typeof value === 'object' && !Array.isArray(value);
const asStrings = value => Array.isArray(value) ? value.filter(item => typeof item === 'string' && item) : [];
const uniq = list => [...new Set(list)];

// ------------------------------------------------------------------- identidade do turno
const tenantId = String(input.tenant_id || '');
const instance = String(input.instance || '');
const remoteJid = String(input.remoteJid || '');
if (input.tenant_slug !== EXPECTED_SLUG) throw new Error('JOYERIA_EXT_TENANT_INCORRETO');
if (input.noria_contract_version !== CONTRACT_VERSION) throw new Error('JOYERIA_EXT_CONTRACT_VERSION_MISMATCH');
if (input.noria_phase !== 'commercial_decision') throw new Error('JOYERIA_EXT_FASE_INVALIDA');
if (!UUID.test(tenantId) || !instance.trim() || !remoteJid.trim()) throw new Error('JOYERIA_EXT_IDENTIDADE_INCOMPLETA');
const turn = isObj(input.turn) ? input.turn : null;
const messages = Array.isArray(turn?.messages) ? turn.messages : [];
const lastEventId = String(messages.at(-1)?.event_id || messages.at(-1)?.id || '');
const token = String(turn?.token || '');
const sessionId = String(input.noria_business_context?.session_id || '');
// request_id é rederivado do claim, nunca aceito do modelo ou da entrada sem conferência.
const requestId = lastEventId + ':' + token;
if (!turn || turn.claimed === false || !lastEventId || !token || !sessionId || turn.boundary_id !== sessionId
  || turn.tenant_slug !== EXPECTED_SLUG || turn.instance !== instance
  || String(input.noria_business_context?.request_id || '') !== requestId) throw new Error('JOYERIA_EXT_TURNO_INVALIDO');
const identity = { tenant_id: tenantId, tenant_slug: EXPECTED_SLUG, instance, remote_jid: remoteJid,
  session_id: sessionId, request_id: requestId, turn_token: token };

// ------------------------------------------------------------------- leitura do cadastro (somente GET)
const base = String($env.SUPABASE_URL || '').replace(/\/$/, '');
const key = String($env.SUPABASE_SERVICE_ROLE_KEY || '');
if (!base || !key) throw new Error('JOYERIA_EXT_CREDENCIAIS_AUSENTES');
const enc = encodeURIComponent;
const get = endpoint => this.helpers.httpRequest({ method: 'GET', url: base + '/rest/v1/' + endpoint,
  headers: { apikey: key, Authorization: 'Bearer ' + key }, json: true, timeout: 7000 })
  .catch(() => { throw new Error('COMMERCIAL_SOURCE_UNAVAILABLE'); }); // o CORE devolve o turno à fila

// >>> shared_tenant_identity
// Funções puras projetadas nos nós n8n; manter autocontidas.
function normalizeInstanceKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

function channelMatchesInstance(channel, instance) {
  const expected = normalizeInstanceKey(instance);
  if (!expected) return false;
  const config = channel?.config && typeof channel.config === 'object' ? channel.config : {};
  return [channel?.external_id, config.instance_name, config.instance, config.evolution_instance, config.instance_id, config.instanceId]
    .filter(Boolean).map(normalizeInstanceKey).includes(expected);
}
// <<< shared_tenant_identity

const tenants = await get('tenants?select=id,slug,status&id=eq.' + enc(tenantId) + '&slug=eq.' + enc(EXPECTED_SLUG) + '&limit=1');
if (!Array.isArray(tenants) || tenants.length !== 1 || tenants[0].id !== tenantId || tenants[0].status !== 'active') throw new Error('JOYERIA_EXT_TENANT_INVALIDO');
const channels = await get('channels?select=external_id,config,status&tenant_id=eq.' + enc(tenantId) + '&type=eq.whatsapp&status=eq.active&limit=25');
if (!Array.isArray(channels) || !channels.some(c => channelMatchesInstance(c, instance))) throw new Error('JOYERIA_EXT_INSTANCIA_NAO_PERTENCE');
const settingsRows = await get('tenant_settings?select=settings&tenant_id=eq.' + enc(tenantId) + '&limit=1');
const settings = Array.isArray(settingsRows) && isObj(settingsRows[0]?.settings) ? settingsRows[0].settings : null;
if (!settings) throw new Error('JOYERIA_EXT_SETTINGS_AUSENTES');
const policyDoc = settings.noria_client_policy;
if (!isObj(policyDoc) || policyDoc.profile !== PROFILE || policyDoc.modules?.turn_pipeline?.capability !== PIPELINE_CAPABILITY) {
  throw new Error('JOYERIA_EXT_POLITICA_INCOMPATIVEL');
}

// Política comercial do tenant. Valores ausentes desligam a ação correspondente (falha fechada).
const retail = isObj(settings.retail_policy) ? settings.retail_policy : {};
const specialistCfg = isObj(retail.specialist) ? retail.specialist : {};
const specialistEnabled = specialistCfg.enabled === true;
const highEndMaterials = asStrings(specialistCfg.high_end_materials).filter(m => MATERIALS.includes(m) && !['desconhecido', 'none', 'banhado_revestido'].includes(m));
const specialistMaterials = asStrings(specialistCfg.own_rule_materials).filter(m => MATERIALS.includes(m) && !['desconhecido', 'none'].includes(m));
const notifyDecided = specialistCfg.decided_customer === true;
// Frase dita ao cliente quando o especialista é avisado (texto aprovado pelo tenant, usado literalmente pelo CORE).
const customerMessage = typeof specialistCfg.customer_message === 'string' && specialistCfg.customer_message.trim().length > 0
  && specialistCfg.customer_message.trim().length <= 300 ? specialistCfg.customer_message.trim() : null;
const maxPhotos = Number.isInteger(retail.max_photos_per_turn) ? Math.min(Math.max(retail.max_photos_per_turn, 0), 4) : 0;
const siteLinkEnabled = retail.site_link?.enabled === true;
// Vitrine do tenant: itens que respondem a um pedido genérico ("qual o valor?", "manda fotos"), na ordem de preferência.
const browseCfg = isObj(retail.browse) && retail.browse.enabled === true ? retail.browse : {};
const browseCodes = uniq(asStrings(browseCfg.item_codes)).filter(code => /^[a-z0-9_-]{1,80}$/i.test(code)).slice(0, 20);
const browseLimit = Number.isInteger(browseCfg.max_items) ? Math.min(Math.max(browseCfg.max_items, 1), 3) : 3;
const configIssues = [];
if (specialistEnabled && !isObj(settings.specialist_notification)) configIssues.push('SPECIALIST_RECIPIENT_NOT_CONFIGURED');

// ------------------------------------------------------------------- contrato semântico
const currentIds = new Set(messages.map(m => String(m.event_id || m.id || '')).filter(Boolean));
const sessionIds = new Set([...currentIds, ...(Array.isArray(input.session_evidence) ? input.session_evidence.map(row => String(row?.id || '')) : [])]);
function evidence(value, field, errors, { required = false } = {}) {
  const ids = asStrings(value?.evidence_ids);
  if (ids.some(id => !sessionIds.has(id))) errors.push(field + '_EVIDENCE_OUTSIDE_SESSION');
  if (required && !ids.length) errors.push(field + '_EVIDENCE_MISSING');
  return ids;
}
function validateSemantic(raw) {
  const errors = [];
  if (!isObj(raw) || raw.contract !== SEMANTIC_CONTRACT) return { valid: false, errors: ['SEMANTIC_CONTRACT_MISMATCH'] };
  if (!INTENTS.includes(raw.primary_intent)) errors.push('PRIMARY_INTENT_INVALID');
  if (!CONFIDENCE.includes(raw.confidence)) errors.push('CONFIDENCE_INVALID');
  const evidenceIds = evidence(raw, 'TURN', errors, { required: true });
  const products = (Array.isArray(raw.products) ? raw.products : []).map(p => {
    if (!UUID.test(String(p?.item_id || '')) || !ROLES.includes(p?.role)) errors.push('PRODUCT_REFERENCE_INVALID');
    return { item_id: String(p?.item_id || ''), role: p?.role, evidence_ids: evidence(p, 'PRODUCT', errors, { required: true }) };
  });
  const flag = (name, extra = {}) => {
    const v = isObj(raw[name]) ? raw[name] : {};
    const on = v.requested === true || v.present === true;
    return { on, evidence_ids: evidence(v, name.toUpperCase(), errors, { required: on }), ...extra };
  };
  let material = isObj(raw.material_requested) ? raw.material_requested : {};
  if (!MATERIALS.includes(material.value)) errors.push('MATERIAL_INVALID');
  // Material sem evidência não derruba a decisão inteira: é descartado (vira "none") e não aciona nenhuma regra.
  if (material.value && material.value !== 'none' && !asStrings(material.evidence_ids).length) material = { value: 'none', evidence_ids: [] };
  const decision = isObj(raw.customer_decision) ? raw.customer_decision : {};
  if (!DECISIONS.includes(decision.value)) errors.push('CUSTOMER_DECISION_INVALID');
  const conversation = isObj(raw.conversation) ? raw.conversation : {};
  const homeVisit = isObj(raw.home_visit) ? raw.home_visit : {};
  const v = {
    primary_intent: raw.primary_intent, confidence: raw.confidence, evidence_ids: evidenceIds, products,
    material: { value: material.value, evidence_ids: evidence(material, 'MATERIAL', errors, { required: !['none', undefined].includes(material.value) }) },
    decision: { value: decision.value, evidence_ids: evidence(decision, 'CUSTOMER_DECISION', errors, { required: decision.value === 'decided' }) },
    interest: flag('commercial_interest'), photos: flag('wants_photos', { item_ids: uniq(asStrings(isObj(raw.wants_photos) ? raw.wants_photos.item_ids : []).filter(itemId => UUID.test(itemId))) }), human: flag('human'), exchange: flag('exchange'),
    home_visit: { ...flag('home_visit'), locality_known: typeof homeVisit.locality === 'string' && homeVisit.locality.trim() !== '' },
    showroom_visit: flag('showroom_visit'),
    unlisted: flag('unlisted_request'),
    // Preço sem evidência ou sem critério útil é descartado, como o material: não derruba a decisão.
    price: asStrings(raw['price_preference']?.evidence_ids).length
      ? flag('price_preference', { order: ['lowest', 'highest'].includes(raw.price_preference.order) ? raw.price_preference.order : null,
        max_cents: Number.isSafeInteger(raw.price_preference.max_price_cents) && raw.price_preference.max_price_cents > 0 ? raw.price_preference.max_price_cents : null })
      : { on: false, evidence_ids: [], order: null, max_cents: null },
    // Nível ausente ou desconhecido conta como forte: na dúvida, uma pessoa da equipe assume.
    dissatisfaction: flag('dissatisfaction', { level: raw.dissatisfaction?.level === 'mild' ? 'mild' : 'strong' }),
    topic_change: conversation.topic_change === true, requires_clarification: conversation.requires_clarification === true,
    ambiguous: raw.primary_intent === 'ambiguous' || (Array.isArray(raw.ambiguities) && raw.ambiguities.length > 0),
  };
  return { valid: errors.length === 0, errors: uniq(errors), v };
}

// ------------------------------------------------------------------- decisão
const decision = {
  contract: DECISION_CONTRACT, status: 'ok', provenance: PROVENANCE, noria_contract_version: CONTRACT_VERSION, ...identity,
  config: { issues: configIssues, max_photos_per_turn: maxPhotos, site_link_enabled: siteLinkEnabled, specialist_enabled: specialistEnabled },
  semantic: null, products: [], facts: [], reason_codes: [], evidence_used: [],
  actions: {
    present_information: { allowed: false, item_ids: [] },
    send_product_media: { allowed: false, item_id: null, asset_ids: [], reason: 'NOT_REQUESTED' },
    send_site_link: { allowed: false, item_id: null, reason: 'NOT_REQUESTED' },
    notify_specialist: { required: false, reasons: [], reason: null, materials: [], customer_message: null },
    handoff: { required: false, reason: null },
    customer_care: { dissatisfied: false, level: null },
    collect_order: { allowed: false },
  },
};
const A = decision.actions;
const finish = status => {
  decision.status = status;
  decision.reason_codes = uniq(decision.reason_codes);
  decision.evidence_used = uniq(decision.evidence_used);
  return { json: { ...input, noria_phase: 'finalize', commercial_decision: decision, commercial_decision_status: status,
    commercial_decision_error: null, commercial_identity: identity } };
};

const semantic = validateSemantic(input.semantic_intent);
decision.semantic = { valid: semantic.valid, validation_errors: semantic.errors, primary_intent: semantic.v?.primary_intent || null };
if (!semantic.valid) {
  decision.reason_codes.push('SEMANTIC_CONTRACT_INVALID', ...semantic.errors);
  return finish('refused');
}
const v = semantic.v;
decision.evidence_used.push(...v.evidence_ids);

// Itens citados: relidos do catálogo do próprio tenant; referência a item de outro tenant ou inexistente é descartada.
const referencedIds = uniq(v.products.map(p => p.item_id)).slice(0, 10);
let items = [];
if (referencedIds.length) {
  items = await get('product_catalog_items?select=' + ITEM_FIELDS + '&tenant_id=eq.' + enc(tenantId) + '&id=in.(' + referencedIds.map(enc).join(',') + ')&limit=10');
  if (!Array.isArray(items)) throw new Error('JOYERIA_EXT_CATALOGO_INDISPONIVEL');
  items = items.filter(item => item.tenant_id === tenantId);
}
const byId = new Map(items.map(item => [item.id, item]));
const unknownRefs = referencedIds.filter(id => !byId.has(id));
if (unknownRefs.length) decision.reason_codes.push('PRODUCT_REFERENCE_NOT_IN_CATALOG');
const roleOf = id => v.products.filter(p => p.item_id === id).map(p => p.role);
const interestedItems = items.filter(item => roleOf(item.id).some(role => INTEREST_ROLES.includes(role)));
decision.products = items.map(item => ({ item_id: item.id, item_code: item.item_code, roles: roleOf(item.id), offerable: item.offerable === true,
  material_class: item.material_class }));
for (const p of v.products) if (byId.has(p.item_id)) decision.evidence_used.push(...p.evidence_ids);

// 0. Cliente insatisfeito com o atendimento: a venda para. Nada de especialista de venda, link ou coleta de pedido; a IA entrega
//    o que foi pedido ou uma pessoa da equipe assume.
const upset = v.dissatisfaction.on;
if (upset) {
  A.customer_care = { dissatisfied: true, level: v.dissatisfaction.level };
  decision.evidence_used.push(...v.dissatisfaction.evidence_ids);
}
const decidedToBuy = v.decision.value === 'decided' && v.interest.on;

// 1. Atendimento humano genérico: pedido explícito, troca, reclamação, insatisfação forte (ou de quem já decidiu comprar),
//    visita domiciliar com localidade informada ou visita ao showroom.
//    Visita domiciliar sem localidade: a IA pergunta antes de encaminhar (decisão do tenant: coletar localidade e necessidade).
if (v.human.on || v.primary_intent === 'complaint') {
  A.handoff = { required: true, reason: v.human.on ? 'HUMAN_REQUESTED' : 'COMPLAINT' };
  decision.evidence_used.push(...v.human.evidence_ids);
} else if (v.exchange.on) {
  A.handoff = { required: true, reason: 'EXCHANGE_REQUEST' };
  decision.evidence_used.push(...v.exchange.evidence_ids);
} else if (upset && (v.dissatisfaction.level === 'strong' || decidedToBuy)) {
  A.handoff = { required: true, reason: 'CUSTOMER_DISSATISFIED' };
} else if (v.home_visit.on) {
  if (v.home_visit.locality_known) {
    A.handoff = { required: true, reason: 'HOME_VISIT_REQUEST' };
    decision.evidence_used.push(...v.home_visit.evidence_ids);
  } else decision.reason_codes.push('HOME_VISIT_LOCALITY_MISSING');
} else if (v.showroom_visit.on) {
  A.handoff = { required: true, reason: 'SHOWROOM_VISIT_REQUEST' };
  decision.evidence_used.push(...v.showroom_visit.evidence_ids);
}

// Interpretação incerta não dispara efeito externo: a IA esclarece antes de avisar, enviar fotos ou link.
const uncertain = v.ambiguous || v.requires_clarification || v.confidence === 'low';
if (uncertain) decision.reason_codes.push('CLARIFICATION_REQUIRED');

// 2. Aviso ao especialista (a IA continua atendendo). Critérios lidos da política do tenant:
//    material com regra própria (ex.: blend) ou material de alto padrão, sempre com interesse comercial evidenciado;
//    cliente decidido, inclusive quem se decide durante a conversa. Composição desconhecida nunca conta como alto padrão.
//    Pedido explícito de pessoa não impede o aviso (o caso continua sendo do especialista); troca e reclamação, sim.
const reasons = [];
const postSale = A.handoff.required && A.handoff.reason !== 'HUMAN_REQUESTED';
if (specialistEnabled && !postSale && !uncertain && !upset) {
  // Dúvida informativa (ex.: cuidados com a peça) não é interesse comercial: "asked_about" sozinho não aciona o aviso.
  // "Decidido" sozinho também não: só conta junto de interesse numa compra (pós-venda não é cliente decidido).
  const interest = v.interest.on || items.some(item => roleOf(item.id).some(role => ['interested', 'selected'].includes(role)));
  // Quando a cliente escolheu item(ns), a decisão olha para o escolhido: o que ela só perguntou ou comparou no caminho não
  // muda o encaminhamento (ex.: comparou uma blend e escolheu a peça do site → recebe o link).
  const selectedItems = interestedItems.filter(item => roleOf(item.id).includes('selected'));
  const decisiveItems = selectedItems.length ? selectedItems : interestedItems;
  // Com escolha feita, o material citado de passagem ("vocês têm blend?") também não muda o encaminhamento do escolhido.
  const materialsInPlay = uniq([...decisiveItems.map(item => item.material_class), ...(selectedItems.length ? [] : [v.material.value])]);
  const ownRule = materialsInPlay.filter(m => specialistMaterials.includes(m));
  const highEnd = materialsInPlay.filter(m => highEndMaterials.includes(m));
  if (interest && ownRule.length) reasons.push('material_regra_propria');
  if (interest && highEnd.length) reasons.push('alto_padrao');
  // Cliente decidido só vai ao especialista quando não pode concluir sozinho no site: se o item em foco tem link de compra
  // e não é material do especialista (ex.: semijoia), ele recebe o link (decisão do tenant: só vai à especialista o combinado).
  const siteBuyable = decisiveItems.length > 0 && decisiveItems.every(item => typeof item.site_url === 'string' && item.site_url
    && !specialistMaterials.includes(item.material_class) && !highEndMaterials.includes(item.material_class));
  if (notifyDecided && interest && v.decision.value === 'decided' && !(siteLinkEnabled && siteBuyable)) reasons.push('cliente_decidido');
  if (reasons.length) {
    A.notify_specialist = { required: true, reasons: SPECIALIST_REASONS.filter(r => reasons.includes(r)),
      reason: SPECIALIST_REASONS.find(r => reasons.includes(r)), materials: interest ? uniq([...ownRule, ...highEnd]) : [], customer_message: customerMessage };
    if (!customerMessage) decision.reason_codes.push('SPECIALIST_CUSTOMER_MESSAGE_NOT_CONFIGURED');
    decision.evidence_used.push(...v.interest.evidence_ids, ...v.material.evidence_ids, ...v.decision.evidence_ids);
    if (configIssues.includes('SPECIALIST_RECIPIENT_NOT_CONFIGURED')) decision.reason_codes.push('SPECIALIST_RECIPIENT_NOT_CONFIGURED');
  }
}

// 3. Informação de produto: só itens do catálogo, ativos e ofertáveis (preço aprovado). O resto não vira afirmação.
const offerable = item => item.offerable === true && item.active === true && item.price_status === 'aprovado';
const presentable = interestedItems.filter(offerable);
// Item só citado de passagem (ex.: preço visto num anúncio antigo) também tem o preço oficial liberado para a resposta,
// para a IA corrigir com o valor do catálogo em vez de improvisar. Não entra no foco, nas fotos nem no especialista.
const mentionedOnly = items.filter(item => !interestedItems.includes(item) && offerable(item) && roleOf(item.id).includes('mentioned'));
const alreadySent = new Set(asStrings(input.retail_context?.media_sent_item_ids));

// Pedido de peça que o catálogo não tem: nenhuma amostra de outra coisa; sem caso de especialista, a equipe assume.
const unlistedOnly = v.unlisted.on && !interestedItems.length;
if (unlistedOnly) {
  decision.evidence_used.push(...v.unlisted.evidence_ids);
  if (!A.handoff.required && !A.notify_specialist.required && !uncertain) A.handoff = { required: true, reason: 'PRODUCT_NOT_LISTED' };
}

// Pedido genérico (preço, fotos ou modelos, sem dizer qual): a vitrine do tenant responde, sem exigir que a pessoa escolha antes.
// Interesse sem pedido direto só abre a vitrine uma vez por sessão, para não mandar fotos a cada mensagem; quem cobra algo é atendido.
const asksToBrowse = v.photos.on || v.primary_intent === 'price_inquiry' || (upset && v.primary_intent === 'browsing')
  || (v.interest.on && !alreadySent.size && ['browsing', 'product_inquiry', 'purchase_intent'].includes(v.primary_intent));
const canSample = browseCodes.length > 0 && !referencedIds.length && !v.photos.item_ids.length && !v.unlisted.on && !A.handoff.required;
let sample = [];
let sampleKind = 'sample';

// Critério de preço ("a mais barata", "até mil reais"): vale o catálogo inteiro do tenant, não só a vitrine.
if (canSample && v.price.on && (v.price.order || v.price.max_cents)) {
  const byPrice = async (direction, maxCents) => {
    const rows = await get('product_catalog_items?select=' + ITEM_FIELDS + '&tenant_id=eq.' + enc(tenantId)
      + '&offerable=is.true&active=is.true&price_status=eq.aprovado' + (maxCents ? '&price_cents=lte.' + maxCents : '')
      + (['none', 'desconhecido'].includes(v.material.value) ? '' : '&material_class=eq.' + enc(v.material.value))
      + '&order=price_cents.' + direction + ',item_code.asc&limit=20');
    if (!Array.isArray(rows)) throw new Error('JOYERIA_EXT_CATALOGO_INDISPONIVEL');
    return rows.filter(item => item.tenant_id === tenantId && offerable(item) && (!maxCents || Number(item.price_cents) <= maxCents));
  };
  // Com limite de valor e sem "a mais barata/cara", vão as opções mais próximas do limite.
  const found = await byPrice(v.price.order === 'lowest' ? 'asc' : 'desc', v.price.max_cents);
  sample = found.slice(0, v.price.order ? 1 : browseLimit);
  sampleKind = v.price.order ? v.price.order + '_price' : 'within_budget';
  if (!sample.length && v.price.max_cents) {
    sample = (await byPrice('asc', null)).slice(0, 1);
    sampleKind = 'above_budget';
  }
  if (sample.length) decision.evidence_used.push(...v.price.evidence_ids);
  else sampleKind = 'sample';
}
if (canSample && asksToBrowse && !sample.length) {
  const rows = await get('product_catalog_items?select=' + ITEM_FIELDS + '&tenant_id=eq.' + enc(tenantId)
    + '&item_code=in.(' + browseCodes.map(enc).join(',') + ')&limit=20');
  if (!Array.isArray(rows)) throw new Error('JOYERIA_EXT_CATALOGO_INDISPONIVEL');
  const byCode = new Map(rows.filter(item => item.tenant_id === tenantId && offerable(item)).map(item => [item.item_code, item]));
  const anyMaterial = ['none', 'desconhecido'].includes(v.material.value);
  const candidates = browseCodes.map(itemCode => byCode.get(itemCode)).filter(item => item && (anyMaterial || item.material_class === v.material.value));
  // Primeiro o que a pessoa ainda não viu nesta sessão.
  sample = [...candidates.filter(item => !alreadySent.has(item.id)), ...candidates.filter(item => alreadySent.has(item.id))].slice(0, browseLimit);
  if (sample.length) decision.reason_codes.push('CATALOG_SAMPLE');
}

const factItems = sample.length ? sample : [...presentable, ...mentionedOnly].slice(0, 3);
if (factItems.length) {
  A.present_information = { allowed: true, item_ids: factItems.map(item => item.id), selection: sample.length ? sampleKind : 'referenced' };
  for (const item of factItems) {
    decision.facts.push({ item_id: item.id, name: item.name, price_cents: Number(item.price_cents), currency: item.currency,
      sale_unit: item.sale_unit, width_mm: item.width_mm === null ? null : Number(item.width_mm), material_class: item.material_class });
  }
}
if (interestedItems.some(item => !presentable.includes(item))) decision.reason_codes.push('PRODUCT_NOT_OFFERABLE');
// Cobrança sem nada a entregar neste turno: insistir em perguntas só irrita mais. Dúvidas que a IA responde com os fatos do
// negócio (loja, cuidados, pagamento, entrega) continuam com ela.
if (upset && !A.handoff.required && !factItems.length && !FACTUAL_INTENTS.includes(v.primary_intent)) {
  A.handoff = { required: true, reason: 'CUSTOMER_DISSATISFIED' };
}
// Numeração, nomes, data e pagamento só entram na conversa de quem decidiu comprar e está satisfeito.
A.collect_order.allowed = decidedToBuy && !upset && !uncertain && !A.handoff.required;

// 4. Fotos: um único item em foco, ofertável, com imagens aprovadas; pedido explícito ou primeira apresentação do item
//    na sessão (o CORE informa em media_sent_item_ids o que já foi enviado nesta sessão, para não repetir a cada mensagem).
// Foco: o único item apresentável; havendo vários (comparação), o único escolhido ou de interesse explícito.
// Mesmo critério da seção 2: o escolhido ("selected") tem prioridade sobre o de interesse.
const selectedPresentable = presentable.filter(item => roleOf(item.id).includes('selected'));
const chosen = selectedPresentable.length ? selectedPresentable
  : presentable.filter(item => roleOf(item.id).includes('interested'));
const focus = presentable.length === 1 ? presentable[0] : chosen.length === 1 ? chosen[0] : null;
const firstPresentation = focus && !alreadySent.has(focus.id) && ['product_inquiry', 'price_inquiry', 'purchase_intent'].includes(v.primary_intent);
// Pedido explícito de fotos de vários produtos: vão fotos de cada um (até o limite por turno, ao menos uma por produto).
// Sem pedido, só o item em foco tem foto automática. Foto já enviada nesta sessão não é reenviada, nem a pedido.
// Alvos explícitos (wants_photos.item_ids, já resolvidos pelo CORE e validados aqui contra os itens apresentáveis do turno):
// só eles recebem foto, na ordem do cliente; se todos já foram enviados, nenhum outro item abre foto. Sem alvos, regra acima.
const explicitTargets = v.photos.on ? v.photos.item_ids.map(itemId => presentable.find(item => item.id === itemId)).filter(Boolean) : [];
// O cliente indicou de quais produtos quer foto, mas nenhum está entre os apresentáveis: falha fechado (nada de foto de outro
// produto; a redação diz que vai verificar a foto).
const explicitUnavailable = v.photos.on && v.photos.item_ids.length > 0 && !explicitTargets.length;
// Estilo descrito ("algo mais moderno") vira vários modelos de interesse: com a vitrine ligada, cada um ainda não visto vai com foto.
const styleMatches = !focus && !selectedPresentable.length && browseCodes.length > 0 && chosen.length > 1
  && ['browsing', 'product_inquiry', 'price_inquiry'].includes(v.primary_intent) ? chosen : [];
const targets = sample.length ? sample : explicitUnavailable ? [] : explicitTargets.length ? explicitTargets : focus ? [focus]
  : v.photos.on && presentable.length > 1 ? presentable : styleMatches;
const pendingTargets = targets.filter(item => !alreadySent.has(item.id)).slice(0, Math.max(maxPhotos, 1));
// A amostra sai mesmo com interpretação incerta: é a resposta segura a "qual o valor?" e não depende de saber o modelo.
if (maxPhotos > 0 && pendingTargets.length && !A.handoff.required && (sample.length || (!uncertain && (v.photos.on || firstPresentation || styleMatches.length)))) {
  const perItem = sample.length > 1 ? 1 : Math.max(1, Math.floor(maxPhotos / pendingTargets.length));
  const items = [];
  for (const target of pendingTargets.slice(0, maxPhotos)) {
    const links = await get('product_catalog_item_images?select=asset_id,display_order,review_status&tenant_id=eq.' + enc(tenantId)
      + '&item_id=eq.' + enc(target.id) + '&review_status=eq.aprovada&order=display_order.asc&limit=' + perItem);
    if (!Array.isArray(links)) throw new Error('JOYERIA_EXT_IMAGENS_INDISPONIVEIS');
    const assetIds = links.filter(link => link.review_status === 'aprovada' && UUID.test(String(link.asset_id || ''))).map(link => link.asset_id).slice(0, perItem);
    if (assetIds.length) items.push({ item_id: target.id, asset_ids: assetIds });
  }
  if (items.length) {
    // item_id/asset_ids repetem o primeiro produto (compatibilidade com o contrato de um produto só).
    A.send_product_media = { allowed: true, item_id: items[0].item_id, asset_ids: items[0].asset_ids, items,
      reason: v.photos.on ? 'PHOTOS_REQUESTED' : 'PRODUCT_PRESENTATION' };
    decision.evidence_used.push(...v.photos.evidence_ids);
  } else A.send_product_media.reason = 'NO_APPROVED_IMAGES';
} else if (targets.length && !pendingTargets.length) A.send_product_media.reason = 'ALREADY_SENT_IN_SESSION';
else if (explicitUnavailable) A.send_product_media.reason = 'NO_APPROVED_IMAGES';
else if (v.photos.on) A.send_product_media.reason = uncertain ? 'CLARIFICATION_REQUIRED' : focus ? 'PHOTOS_DISABLED_OR_HANDOFF' : 'NO_SINGLE_PRODUCT_IN_FOCUS';

// 5. Link do site: cliente orientado pela IA, sem critério de especialista nem handoff, com um item em foco e link cadastrado.
if (siteLinkEnabled && focus && !A.notify_specialist.required && !A.handoff.required && !uncertain && !upset
  && (v.interest.on || roleOf(focus.id).includes('selected'))) {
  if (typeof focus.site_url === 'string' && /^https:\/\/[^/\s]+\/\S*$/.test(focus.site_url)) A.send_site_link = { allowed: true, item_id: focus.id, reason: 'GUIDED_PURCHASE' };
  else A.send_site_link.reason = 'NO_SITE_URL';
} else if (A.notify_specialist.required) A.send_site_link.reason = 'SPECIALIST_FLOW';

if (v.topic_change) decision.reason_codes.push('TOPIC_CHANGE');
return finish('ok');
};

try {
  return await decide();
} catch (error) {
  // Só códigos próprios (sem mensagem de rede, URL ou dado da requisição).
  const code = String(error?.message || '');
  return decisionError(/^(?:JOYERIA_EXT_[A-Z_]+|COMMERCIAL_SOURCE_UNAVAILABLE)$/.test(code) ? code : 'JOYERIA_EXT_FALHA_INTERNA');
}
