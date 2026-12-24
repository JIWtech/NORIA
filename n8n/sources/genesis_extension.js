// GUARD: this workflow must never execute for another customer. No side effects here.
// NORIA EXT | Gênesis Commercial Domain & Policy v2
const input = $json || {};
const expectedSlug = 'wesley_automoveis';
if (input.tenant_slug !== expectedSlug || (input.noria_extension && input.noria_extension !== 'genesis')) {
  throw new Error('NORIA_EXTENSION_POLICY_TENANT_MISMATCH');
}
// A turn that the CORE already concluded (suppression, human lock, empty queue,
// audio failure...) has nothing left to decide commercially. Preserve its
// identity and result untouched so the finalisation node never re-runs it.
if (input.noria_terminal === true) return { json: { ...input } };

// Version contract with the CORE. The EXT decides only for the version it was published with; the CORE verifies the same
// value in the decision it receives. A different version blocks the commercial action (see the commercial block).
const NORIA_GENESIS_CONTRACT_VERSION = '2.0';

// P1-02 (EXT side). A new commercial action (selection, declared interest, offer acceptance, disposition, frustration)
// needs evidence from the message being processed now. Historical evidence may still identify a product presented
// before, but never selects or declares interest in it by itself. The CORE applies the same rule before the EXT runs.
function currentTurnSemantic(semantic, messages) {
  if (!semantic || semantic.valid !== true) return semantic;
  const current = new Set((Array.isArray(messages) ? messages : []).flatMap(m => [m?.event_id, m?.id]).filter(Boolean).map(String));
  const hasCurrent = ids => (Array.isArray(ids) ? ids : []).some(id => current.has(String(id)));
  const refs = semantic.references || {};
  const productReferences = (Array.isArray(refs.product_references) ? refs.product_references : []).map(item =>
    ['selected', 'interest'].includes(item?.role) && !hasCurrent(item.evidence_ids) ? { ...item, role: 'mentioned' } : item);
  const productRole = ['selected', 'interest'].includes(refs.product_role) && !hasCurrent(refs.evidence_ids) ? 'mentioned' : refs.product_role;
  const offer = semantic.offer_response && semantic.offer_response.value !== 'none' && !hasCurrent(semantic.offer_response.evidence_ids)
    ? { ...semantic.offer_response, value: 'none', evidence_ids: [], offer_ref: '' } : semantic.offer_response;
  const disposition = semantic.customer_disposition && semantic.customer_disposition.value !== 'active' && !hasCurrent(semantic.customer_disposition.evidence_ids)
    ? { value: 'active', evidence_ids: [] } : semantic.customer_disposition;
  return { ...semantic, references: { ...refs, product_role: productRole, product_references: productReferences }, offer_response: offer, customer_disposition: disposition };
}
const currentMessages = Array.isArray(input.messages) ? input.messages : (input.turn?.messages || []);
if (input.semantic_intent) input.semantic_intent = currentTurnSemantic(input.semantic_intent, currentMessages);
if (input.generated?.semantic_intent) input.generated.semantic_intent = currentTurnSemantic(input.generated.semantic_intent, currentMessages);

const base = String($env.SUPABASE_URL || '').replace(/\/$/, '');
const key = String($env.SUPABASE_SERVICE_ROLE_KEY || '');
if (!base || !key) throw new Error('NORIA_EXTENSION_POLICY_NO_DB');

let rows = [];
if (input.noria_verified_settings?.tenant_id !== input.tenant_id) {
  rows = await this.helpers.httpRequest({
    method: 'GET',
    url: base + '/rest/v1/tenant_settings?select=settings&tenant_id=eq.'
      + encodeURIComponent(input.tenant_id) + '&limit=1',
    headers: { apikey: key, Authorization: 'Bearer ' + key },
    json: true,
    timeout: 7000,
  });
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error('NORIA_EXTENSION_POLICY_SETTINGS_MISSING');
}

const settings = (input.noria_verified_settings?.tenant_id === input.tenant_id
  ? input.noria_verified_settings : (rows[0].settings || {}));
const capability = settings.conversation_capability === 'sales_v1' ? 'sales_v1' : 'standard';
if (capability !== 'sales_v1' || settings.whatsapp_processing_mode !== 'conversation_core_v1') {
  throw new Error('NORIA_EXTENSION_POLICY_SETTINGS_MISMATCH');
}

// Embedded Gênesis Commercial Domain Engine
'use strict';

/**
 * NORIA — EXT Gênesis (wesley_automoveis) Commercial Domain Engine
 *
 * Encapsulates all commercial domain rules, stock reading, pricing,
 * auction evaluation and selection resolution for Wesley Automóveis.
 *
 * Implements contracts:
 * - noria_business_result_v1
 */

// The rejected brand the customer's vehicle belongs to.
function rejectedBrandOf(vehicle = {}, rejectedBrands = []) {
  // Gemini owns brand interpretation/canonicalization. Restriction matching is
  // an exact normalized comparison of that field with the tenant's settings;
  // mentions of other vehicles never redefine the offered vehicle's brand.
  const brand = normalizeText(vehicle.brand);
  return brand && rejectedBrands.map(normalizeText).filter(Boolean).find(value => value === brand) || null;
}

// >>> shared_text_variants
function sharedGenesisText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}
function sharedCompactText(value) {
  return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}
function sharedRetailText(value) {
  return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/(\d),(\d)/g, '$1.$2').replace(/[^a-z0-9.]+/g, ' ').trim();
}
// <<< shared_text_variants
function normalizeText(value) { return sharedGenesisText(value); }

function capitalizeWord(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
}

/**
 * 6.4 Clean Commercial Display Name
 * Never displays technical keys like honda|cb 600rr|2007|
 * Displays: "Honda CB 600RR 2007"
 */
function formatCommercialName(brand, model, year) {
  const parts = [];
  if (brand) parts.push(capitalizeWord(String(brand).trim()));
  if (model) parts.push(String(model).trim());
  if (year && Number.isInteger(Number(year))) parts.push(String(year).trim());
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * 6.1 Status normalization
 * States:
 * - ANUNCIADO -> announced (offerable = true, availability_verified = false)
 * - DISPONIVEL / LISTED -> listed (offerable = true, availability_verified = true)
 * - VENDIDO -> sold (offerable = false, historical = true)
 * - RESERVADO -> reserved (offerable = false, historical = true)
 * - INDISPONIVEL -> unavailable (offerable = false, historical = true)
 * - NAO VERIFICADO -> unverified (offerable = false, historical = true)
 */
function normalizeStatus(rawStatus) {
  const norm = normalizeText(rawStatus);
  if (['anunciado', 'announced'].includes(norm)) return { status: 'announced', offerable: true, verified: false };
  if (['disponivel', 'listed'].includes(norm)) return { status: 'listed', offerable: true, verified: true };
  if (['vendido', 'sold'].includes(norm)) return { status: 'sold', offerable: false, verified: false };
  if (['reservado', 'reserved'].includes(norm)) return { status: 'reserved', offerable: false, verified: false };
  if (['indisponivel', 'unavailable'].includes(norm)) return { status: 'unavailable', offerable: false, verified: false };
  if (['nao verificado', 'nao_verificado', 'unverified'].includes(norm)) return { status: 'unverified', offerable: false, verified: false };
  return null;
}

/**
 * 6.2 Motorcycle vs Car Identification
 */
function isMotorcycle(rowOrText) {
  const category = normalizeVehicleCategory(rowOrText?.category);
  return category === 'unknown' ? null : category === 'motorcycle';
}

function normalizeVehicleCategory(value) {
  const category = normalizeText(value);
  // These are exact inventory field values, never intent/model-name heuristics.
  if (['motorcycle', 'motorcycles', 'moto', 'motocicleta'].includes(category)) return 'motorcycle';
  if (['car', 'cars', 'carro', 'automovel'].includes(category)) return 'car';
  if (['truck', 'caminhao', 'caminhoes'].includes(category)) return 'truck';
  if (['van', 'vans', 'kombi'].includes(category)) return 'van';
  if (['pickup', 'pickups', 'caminhonete', 'caminhonetes', 'picape', 'picapes'].includes(category)) return 'pickup';
  if (['utility', 'utilitario', 'utilitarios'].includes(category)) return 'utility';
  return 'unknown';
}

// Maps the tenant-scoped Supabase snapshot to the same internal contract used
// by catalog selection, pricing and auction checks. This is a reader only.
// A snapshot row older than the tenant limit (settings.sales.inventory_max_age_hours) is not offered: the
// source may have sold it since. No limit configured: the row keeps its own status.
function inventorySnapshotStale(syncedAt, maxAgeHours, nowMs = Date.now()) {
  const limit = Number(maxAgeHours);
  if (!Number.isFinite(limit) || limit <= 0) return false;
  const synced = Date.parse(String(syncedAt || ''));
  return !Number.isFinite(synced) || nowMs - synced > limit * 3600 * 1000;
}

function parseSupabaseInventoryRows(rows, options = {}) {
  if (!Array.isArray(rows) || rows.length > 200) throw new Error('INVENTORY_SNAPSHOT_INVALID');
  const ids = new Set();
  const imageMap = options.imageMap || new Map();
  return rows.map(row => {
    const id = String(row?.vehicle_id || '').trim();
    const sourceStatus = normalizeStatus(row?.status);
    const statusObj = sourceStatus?.offerable && inventorySnapshotStale(row?.synced_at, options.maxAgeHours) ? normalizeStatus('unverified') : sourceStatus;
    const brand = String(row?.brand || '').trim(), model = String(row?.model || '').trim();
    const year = Number(row?.model_year), cents = row?.price_cents === null || row?.price_cents === undefined ? null : Number(row.price_cents);
    const previousCents = row?.previous_price_cents === null || row?.previous_price_cents === undefined ? null : Number(row.previous_price_cents);
    const category = normalizeVehicleCategory(row?.category);
    if (!id || ids.has(id) || !statusObj || !brand || !model || !Number.isInteger(year)
      || (cents !== null && (!Number.isSafeInteger(cents) || cents <= 0))) {
      throw new Error('INVENTORY_SNAPSHOT_INVALID');
    }
    ids.add(id);
    const imageUrls = imageMap.get(id) || [];
    const imageUrl = imageUrls[0] || null;
    return {
      id, name: `${brand} ${model}`, commercial_name: formatCommercialName(brand, model, year),
      brand, model, year, category, color: String(row.color || '').trim(),
      km: row.mileage_km === null || row.mileage_km === undefined ? null : Number(row.mileage_km),
      fuel: String(row.fuel || '').trim(), observations: String(row.observations || '').trim(),
      price_cents: cents, canonical_price_cents: cents, previous_price_cents: previousCents,
      price_source: String(row.price_source || 'genesis_supabase_snapshot'),
      status: statusObj.status, offerable: statusObj.offerable,
      availability_verified: row.availability_confirmed === true && statusObj.verified,
      image_url: imageUrl,
      image_urls: imageUrls,
      image_source: imageUrl ? 'genesis_storage' : null,
      image_authorization: options.imageAuthorizations?.get(id) || null,
      source_observed_at: row.source_observed_at || null, synced_at: row.synced_at || null,
    };
  });
}

async function loadSupabaseInventory({ tenantId, supabaseUrl, serviceRoleKey, httpRequest, includeImages = false, maxAgeHours = null } = {}) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(String(tenantId || '')) || !supabaseUrl || !serviceRoleKey || !httpRequest) {
    throw new Error('INVENTORY_SNAPSHOT_CONFIG_INVALID');
  }
  const select = 'vehicle_id,sheet_row,brand,model,model_year,color,mileage_km,fuel,category,status,price_cents,previous_price_cents,availability_confirmed,price_source,observations,source_observed_at,synced_at';
  const cleanBase = String(supabaseUrl).replace(/\/$/, '');
  const rows = await httpRequest({ method: 'GET', url: cleanBase + '/rest/v1/genesis_inventory_vehicles?select=' + encodeURIComponent(select) + '&tenant_id=eq.' + encodeURIComponent(tenantId) + '&order=sheet_row.asc&limit=200', headers: { apikey: serviceRoleKey, Authorization: 'Bearer ' + serviceRoleKey }, json: true, timeout: 7000 });
  if (!includeImages) return parseSupabaseInventoryRows(rows, { maxAgeHours });

  const imageMap = new Map(), imageAuthorizations = new Map();
  try {
    const imgRows = await httpRequest({
      method: 'GET',
      url: cleanBase + '/rest/v1/genesis_inventory_vehicle_images?select=tenant_id,vehicle_id,storage_bucket,storage_path,public_url,sha256,mime_type,file_size_bytes,is_primary&tenant_id=eq.' + encodeURIComponent(tenantId) + '&order=is_primary.desc,display_order.asc,id.asc&limit=201',
      headers: { apikey: serviceRoleKey, Authorization: 'Bearer ' + serviceRoleKey },
      json: true,
      timeout: 3000
    });
    if (Array.isArray(imgRows) && imgRows.length <= 200) {
      for (const img of imgRows) {
        const row = (rows || []).find(item => item.vehicle_id === img?.vehicle_id);
        if (!row || img.tenant_id !== tenantId || !normalizeStatus(row.status)?.offerable
          || img.storage_bucket !== 'product-catalog' || img.mime_type !== 'image/jpeg'
          || !/^[a-f0-9]{64}$/.test(img.sha256 || '') || !Number.isSafeInteger(img.file_size_bytes)
          || img.file_size_bytes <= 0 || img.file_size_bytes > 10 * 1024 * 1024) continue;
        const path = String(img.storage_path || '');
        if (!path.startsWith('genesis/' + tenantId + '/') || path.split('/').some(part => !part || part === '.' || part === '..')
          || /[\\%?#\s]/.test(path)) continue;
        const expectedUrl = cleanBase + '/storage/v1/object/public/' + img.storage_bucket + '/' + path;
        if (img.public_url !== expectedUrl || !/^https:\/\//.test(expectedUrl)) continue;
        const list = imageMap.get(img.vehicle_id) || [];
        if (list.includes(expectedUrl)) continue;
        list.push(expectedUrl);
        imageMap.set(img.vehicle_id, list);
        const proof = imageAuthorizations.get(img.vehicle_id) || {
          contract: 'noria_product_images_v1', tenant_id: tenantId, product_id: img.vehicle_id,
          source: 'genesis_inventory_vehicle_images', images: []
        };
        proof.images.push({ url: expectedUrl, sha256: img.sha256, mime_type: img.mime_type });
        imageAuthorizations.set(img.vehicle_id, proof);
      }
    }
  } catch (_) { }
  // Missing/partial registry never authorizes another vehicle by a folder name.
  return parseSupabaseInventoryRows(rows, { imageMap, imageAuthorizations, maxAgeHours });
}

function classifyCatalogAudience(value = 'all') {
  if (['all', 'motorcycles', 'cars'].includes(value)) return value;
  if (value?.valid === true && ['all', 'motorcycles', 'cars'].includes(value.catalog?.category)) return value.catalog.category;
  return 'unspecified';
}

function commercialEligibility(product) {
  if (!product) return { eligible: false, reason: 'not_found', availability_confirmed: false };
  const status = normalizeText(product.status);
  const blocked = ['sold', 'vendido', 'reserved', 'reservado', 'unavailable', 'indisponivel', 'unverified', 'nao_verificado'].includes(status);
  const offerable = product.offerable === true
    || (product.offerable !== false && ['announced', 'anunciado', 'listed', 'disponivel'].includes(status));
  return {
    eligible: offerable && !blocked,
    reason: blocked ? (['sold', 'vendido'].includes(status) ? 'sold' : 'not_offerable') : (offerable ? 'eligible' : 'not_offerable'),
    availability_confirmed: product.availability_verified === true,
  };
}

/**
 * 6.2 Fix: Always filter ONLY offerable vehicles when presenting catalog!
 */
function filterOfferableCatalog(inventory = [], audienceOrText = 'all') {
  const offerable = inventory.filter(row => commercialEligibility(row).eligible);
  const audience = classifyCatalogAudience(audienceOrText);

  if (audience === 'all') return offerable;
  if (audience === 'unspecified') return [];
  return offerable.filter(item => isMotorcycle(item) === (audience === 'motorcycles'));
}

/** Resolve only structured references produced by the validated semantic turn. */
// The model's role for one product of the message. A product without its own entry takes the message role.
function referenceRoleOf(references = {}, productId = '') {
  const entry = (Array.isArray(references.product_references) ? references.product_references : []).find(item => String(item?.product_id || '') === String(productId));
  return entry ? entry.role : (references.product_role || 'none');
}

// A product the message refers to without selecting it: information (or declared interest), never a selection.
function nonSelectingReference(product, role, via, ordinal) {
  return { product: null, identified_product: product, invalid: false, ambiguous: false, contextual: true, resolved_via: via, ordinal, reference_role: role, interest_product: role === 'interest' ? product : null };
}

function resolveSelection(semantic = null, inventory = [], catalogContext = null) {
  const references = semantic?.valid === true ? semantic.references : null;
  const evidenceIds = Array.isArray(references?.evidence_ids)
    ? references.evidence_ids.map(String).filter(Boolean) : [];
  if (!references || !evidenceIds.length) {
    return { product: null, invalid: false, ambiguous: false, contextual: false };
  }

  const products = Array.isArray(catalogContext?.products) ? catalogContext.products : [];
  const ordinal = Number.isInteger(references.selected_ordinal) && references.selected_ordinal > 0
    ? references.selected_ordinal : null;
  if (ordinal !== null) {
    const reference = products[ordinal - 1] || null;
    if (!reference) {
      return { product: null, invalid: products.length > 0, ambiguous: false, contextual: products.length > 0, ordinal };
    }
    const product = inventory.find(item => String(item?.id || '') === String(reference?.id || '')) || null;
    if (product && referenceRoleOf(references, product.id) !== 'selected') return nonSelectingReference(product, referenceRoleOf(references, product.id), 'semantic_ordinal', ordinal);
    const eligibility = commercialEligibility(product);
    return {
      product,
      identified_product: product || reference,
      invalid: !product,
      ambiguous: false,
      contextual: true,
      resolved_via: 'semantic_ordinal',
      ordinal,
      commercial_eligible: eligibility.eligible,
      ineligible_reason: eligibility.reason,
      availability_confirmed: eligibility.availability_confirmed,
    };
  }

  const ids = Array.isArray(references.mentioned_product_ids)
    ? [...new Set(references.mentioned_product_ids.map(String).filter(Boolean))] : [];
  const matches = ids.map(id => inventory.find(item => String(item?.id || '') === id) || null).filter(Boolean);
  if (matches.length === 1) {
    const product = matches[0];
    if (referenceRoleOf(references, product.id) !== 'selected') return nonSelectingReference(product, referenceRoleOf(references, product.id), 'semantic_product_id', null);
    const eligibility = commercialEligibility(product);
    return {
      product,
      identified_product: product,
      invalid: false,
      ambiguous: false,
      contextual: true,
      resolved_via: 'semantic_product_id',
      commercial_eligible: eligibility.eligible,
      ineligible_reason: eligibility.reason,
      availability_confirmed: eligibility.availability_confirmed,
    };
  }
  if (matches.length > 1) {
    return { product: null, invalid: false, ambiguous: true, candidates: matches, contextual: true };
  }
  return { product: null, invalid: ids.length > 0, ambiguous: false, contextual: ids.length > 0 };
}

/**
 * 8. Auction / Leilão Domain Rules (Gênesis exclusive)
 *
 * Distinguishes:
 * 1. Customer selling auction vehicle / trade-in with auction history:
 *    -> Handoff required ("auction_vehicle_purchase")
 * 2. Customer asks about dealer's announced vehicle auction history:
 *    -> Checks documented observations from sheet. If documented, states factual history. No handoff.
 * 3. Customer rejects auction vehicle ("Não quero carro de leilão"):
 *    -> No handoff!
 * 4. Sinistro without auction:
 *    -> No handoff!
 * 5. Ambiguous intent:
 *    -> No handoff!
 */
function classifyAuctionIntent(text = '', state = {}, inventory = [], currentProduct = null, semantic = null) {
  // The primary dialogue model interprets the request. The EXT executes the
  // validated decision and exposes source facts; prose is never an intent flag.
  const decision = semantic?.valid === true ? semantic.auction : null;
  const allowed = ['none', 'policy_inquiry', 'customer_vehicle_offer', 'inventory_interest', 'inventory_history', 'rejection', 'sinistro_inquiry', 'unclear'];
  if (!decision || !allowed.includes(decision.intent) || decision.intent === 'none') return null;
  if (!Array.isArray(decision.evidence_ids) || !decision.evidence_ids.length) return null;
  const targetId = decision.product_id || state?.product_id || (typeof currentProduct === 'string' ? currentProduct : currentProduct?.id);
  const product = inventory.find(row => String(row.id) === String(targetId || '')) || null;
  const intent = decision.intent;
  const origin = ['inventory_history', 'inventory_interest'].includes(intent) ? 'inventory'
    : intent === 'customer_vehicle_offer' ? 'customer' : 'none';
  const reason = {
    policy_inquiry: 'auction_policy_inquiry', customer_vehicle_offer: 'auction_vehicle_purchase',
    inventory_interest: 'auction_inventory_interest', inventory_history: 'auction_inventory_history',
    rejection: 'auction_rejection', sinistro_inquiry: 'sinistro_check', unclear: 'auction_intent_unclear',
  }[intent];
  // Only a concrete offer or selected stock negotiation follows the business
  // handoff rule. A question about buying policy never constitutes an offer.
  const handoffRequired = intent === 'customer_vehicle_offer'
    || (intent === 'inventory_interest' && commercialEligibility(product).eligible);
  const structuredHistory = typeof product?.auction_history === 'boolean' ? product.auction_history : null;
  return {
    intent, reason, handoff_required: handoffRequired, origin, product,
    message: null,
    inventory_history: {
      documented: structuredHistory === true,
      auction_history: structuredHistory,
      status: structuredHistory === null ? 'requires_interpretation' : 'confirmed',
      observation: String(product?.observations || ''),
    },
  };
}
function evaluateAuctionHandoff(text = '', state = {}, inventory = [], currentProduct = null, semantic = null) {
  const classification = classifyAuctionIntent(text, state, inventory, currentProduct, semantic);
  if (!classification) {
    return { required: false, reason: null, message: null };
  }
  return {
    required: classification.handoff_required === true,
    reason: classification.reason,
    message: classification.message || null,
    intent: classification.intent,
    origin: classification.origin || 'unknown',
    vehicle: classification.product ? {
      product_id: classification.product.id || '',
      name: [classification.product.brand, classification.product.model].filter(Boolean).join(' ') || classification.product.name || '',
      model: classification.product.model || '',
      year: classification.product.year || null,
    } : null,
    inventory_history: classification.inventory_history || { documented: false, observation: '' },
    classification,
  };
}

/**
 * Financing Rules (Gênesis exclusive)
 */
function isFinancingQuestion(semantic = null) {
  return semantic?.valid === true && (
    semantic.primary_intent === 'financing'
    || semantic.secondary_intents?.includes('financing') === true
  );
}

// O veículo do cliente é o que o CORE validou no estado do lead; os campos soltos sell_* descrevem o mesmo veículo.
function customerVehicleOf(state = {}) {
  const vehicle = state?.sell_vehicle && typeof state.sell_vehicle === 'object' ? state.sell_vehicle : {};
  const brand = String(vehicle.brand || state?.sell_brand || '').trim();
  const model = String(vehicle.model || state?.sell_model || '').trim();
  const year = [vehicle.year, state?.sell_year].map(Number)
    .find(value => Number.isInteger(value) && value >= 1900 && value <= new Date().getFullYear() + 2) || null;
  return Object.keys(vehicle).length || brand || model || year ? { ...vehicle, brand, model, year } : null;
}

/**
 * 3. Contract: executeBusinessOperation
 * Handles operations:
 * - vehicle.trade_in
 * - commercial.decide
 */
async function executeBusinessOperation(operation, payload = {}, context = {}) {
  const tenantSlug = payload.tenant_slug || context.tenant_slug;

  if (tenantSlug !== 'wesley_automoveis') {
    return {
      contract: 'noria_business_result_v1',
      operation,
      status: 'error',
      data: null,
      error: 'CROSS_TENANT_OPERATION_DISALLOWED',
      handoff: { required: false, reason: null, message: null },
    };
  }

  const inventory = payload.inventory || context.inventory || [];

  switch (operation) {
    case 'vehicle.trade_in': {
      const messages = Array.isArray(payload.messages) ? payload.messages : [];
      const current = messages.map(message => ({
        id: String(message?.event_id || message?.id || ''),
        text: String(message?.text || ''),
      }));
      const turnIds = current.map(message => message.id).filter(Boolean);
      const semanticVehicle = payload.semantic_intent?.valid === true ? payload.semantic_intent.customer_vehicle : null;
      const evidenceIds = Array.isArray(semanticVehicle?.evidence_ids)
        ? semanticVehicle.evidence_ids.map(String).filter(id => turnIds.includes(id))
        : [];
      // Semantic meaning is owned by the primary Gemini contract: this extension never infers sale, trade-in or
      // financing from message keywords.
      const kind = semanticVehicle?.purpose === 'entry_inquiry' ? 'policy_inquiry'
        : semanticVehicle?.purpose === 'entry' ? 'offer'
          : semanticVehicle?.purpose === 'independent_sale' ? 'independent_sale'
            : semanticVehicle?.purpose === 'ambiguous_possession' ? 'ambiguous' : null;
      if (!kind || !evidenceIds.length) {
        return { contract: 'noria_business_result_v1', operation, status: 'ok', data: null, handoff: { required: false, reason: null, message: null } };
      }

      const rawMention = current.map(message => message.text).join('\n');
      const known = customerVehicleOf(payload.state) || {};
      const base = {
        semantic_source: 'primary_gemini',
        evidence_ids: evidenceIds,
        raw_mention: rawMention,
        customer_vehicle: {
          ...known,
          category: known.category || 'unknown',
          year: known.year ?? null,
          brand: known.brand || '',
          model: known.model || '',
          raw_mention: known.raw_mention || rawMention,
          evidence_ids: [...new Set([...(Array.isArray(known.evidence_ids) ? known.evidence_ids : []), ...evidenceIds])].slice(-30),
          auction_history: known.auction_history || 'unknown',
          sinister_history: known.sinister_history || 'unknown',
        },
      };
      const data = kind === 'offer'
        ? { ...base, kind, requires_human_appraisal: true, acceptance_confirmed: false, valuation_cents: null }
        : { ...base, kind };
      return { contract: 'noria_business_result_v1', operation, status: 'ok', data, handoff: { required: false, reason: null, message: null } };
    }

    case 'commercial.decide': {
      // EXT Gênesis is the only commercial authority. Every threshold, document,
      // stage and policy below is read from the verified tenant settings through
      // genesisCommercialPolicy(); a missing parameter yields an explicit
      // "not_configured" status, never a commercial default.
      const semantic = payload.semantic_intent;
      const turnMessages = Array.isArray(payload.messages) ? payload.messages : (payload.turn?.messages || []);
      const turnText = turnMessages.map(m => typeof m === 'string' ? m : (m?.text || '')).join('\n\n').trim();
      const state = payload.state || {};
      const product = payload.product || null;
      const inventoryFocus = payload.inventory_focus && typeof payload.inventory_focus === 'object' ? payload.inventory_focus : null;
      const obsoleteInventoryFocus = inventoryFocus?.eligible === false;
      const documents = payload.documents || [];
      const documentStatus = payload.documentStatus || {};
      const dialoguePlan = payload.dialogue_plan || {};
      const policy = genesisCommercialPolicy(settings, payload.tenant_id || context.tenant_id || '');
      const fin = policy.financing;
      const leadRules = policy.lead_rules;
      const salesConfig = settings.sales && typeof settings.sales === 'object' ? settings.sales : {};
      const facts = settings.business_facts && typeof settings.business_facts === 'object' ? settings.business_facts : {};
      // O modelo indica o serviço; somente a EXT autoriza o cadastro e suas condições.
      // Objetos human_service recebidos do CORE não têm autoridade comercial.
      const serviceId = String(dialoguePlan.human_service_id || '').trim();
      const declaredService = semantic?.valid === true && turnMessages.length && Array.isArray(facts.human_services)
        ? facts.human_services.find(item => item && String(item.id || '') === serviceId) : null;
      const productReferences = semantic?.references?.product_references || [];
      const serviceEligible = declaredService && (declaredService.requires === undefined
        || declaredService.requires === 'no_inventory_product'
          && !productReferences.some(item => ['selected', 'interest'].includes(item?.role)));
      const humanService = serviceEligible ? {
        id: serviceId, name: String(declaredService.name || serviceId),
        confirmation: String(declaredService.confirmation || '').trim(),
      } : null;
      const afterSales = !humanService && semantic?.valid === true
        && (semantic.primary_intent === 'after_sales' || state.transaction_mode === 'after_sales');
      const catalogPolicy = salesConfig.catalog_presentation;
      const maxCatalogItems = Number(catalogPolicy?.max_items);
      const catalogPresentation = {
        list_requires_criteria: catalogPolicy?.list_requires_criteria === true,
        max_items: Number.isInteger(maxCatalogItems) && maxCatalogItems > 0 ? maxCatalogItems : null,
      };
      const parameterStatus = {
        financing_offered: fin.offered_by_business_status,
        trade_in: policy.trade_in.status,
        qualification: fin.qualification_enabled ? 'configured' : 'not_configured',
        stages: salesConfig.stage_keys && salesConfig.stages ? 'configured' : 'not_configured',
        purchase_rules: leadRules.minimum_purchase_year !== null || leadRules.rejected_purchase_brands.length ? 'configured' : 'not_configured',
      };

      // 1. Trade-in evaluation (semantic: consultation / offer / independent sale)
      const tradeInOp = await executeBusinessOperation('vehicle.trade_in', {
        tenant_slug: expectedSlug,
        messages: turnMessages,
        state,
        semantic_intent: semantic,
      });
      const tradeInData = tradeInOp?.data || null;
      const customerVehicle = tradeInData?.customer_vehicle || customerVehicleOf(state);

      // 2. Purchase of the CUSTOMER's vehicle from tenant_settings.sdr_rules.
      // Never applied to stock that the store itself sells.
      const purchaseEvaluation = { evaluated: false, requires_human: false, reason: null, preferred: false, source: 'tenant_settings.sdr_rules' };
      // Direct sale as the decision defines it below (independentSale): a trade-in offer is never evaluated here.
      if (tradeInData?.kind === 'independent_sale' || (!tradeInData && state.transaction_mode === 'sell')) {
        const preferredModels = leadRules.preferred_purchase_models.map(normalizeText).filter(Boolean);
        const vModel = normalizeText(customerVehicle?.model);
        const vYear = customerVehicle?.year || null;
        purchaseEvaluation.evaluated = true;
        const rejectedBrand = rejectedBrandOf(customerVehicle || {}, leadRules.rejected_purchase_brands);
        if (rejectedBrand) {
          purchaseEvaluation.reason = 'rejected_brand';
          purchaseEvaluation.brand = leadRules.rejected_purchase_brands.find(item => normalizeText(item) === rejectedBrand) || rejectedBrand;
        } else if (vYear && leadRules.minimum_purchase_year !== null && vYear < leadRules.minimum_purchase_year) purchaseEvaluation.reason = 'year_below_minimum';
        // The store does not buy this vehicle: there is nothing for a human to appraise. The customer is told
        // the policy (the EXT's own reply below) and may still use the vehicle as entry in a purchase.
        purchaseEvaluation.requires_human = false;
        purchaseEvaluation.preferred = Boolean(vModel && preferredModels.some(m => vModel.includes(m) || m.includes(vModel)));
      }
      // A frase da política é dita uma vez por marca ou ano em cada sessão. Depois a recusa continua bloqueando a
      // coleta, e o Gemini responde sabendo o motivo (sell_vehicle.rejection_reason e purchase_refusals).
      const sessionId = String(payload.session_id || payload.turn?.boundary_id || '');
      const toldRefusals = (Array.isArray(state.purchase_refusals) ? state.purchase_refusals : [])
        .filter(item => item?.session_id === sessionId).slice(-10);
      const refusal = purchaseEvaluation.reason ? { session_id: sessionId, reason: purchaseEvaluation.reason,
        value: purchaseEvaluation.brand || String(customerVehicle.year) } : null;
      const refusalAlreadyTold = refusal !== null
        && toldRefusals.some(item => item.reason === refusal.reason && item.value === refusal.value);

      // 3. Auction / sinister evaluation (validated semantic contract only)
      const auctionOp = evaluateAuctionHandoff(turnText, state, inventory, product, semantic);

      // 4. Financing: consultation, choice and collection are distinct stages.
      const financingOffered = fin.offered_by_business === true;
      let paymentMode = state.payment_mode || 'unknown';
      let paymentEvidence = state.payment_evidence || '';
      if (paymentMode === 'financing' && !financingOffered) { paymentMode = 'unknown'; paymentEvidence = ''; }
      const financingInquiry = semantic?.valid === true && (
        semantic.primary_intent === 'financing'
        || semantic.secondary_intents?.includes('financing') === true
        || semantic.topics?.includes('financing') === true);
      const financingChosen = paymentMode === 'financing' && Boolean(paymentEvidence);
      const productEligible = Boolean(product) && commercialEligibility(product).eligible;
      const hasSellSide = Boolean(customerVehicle?.model || customerVehicle?.brand || customerVehicle?.year);
      // The product object can be only information (a mention or a question). A buy side is a recorded selection
      // or a declared interest, never the mere presence of a product.
      const hasBuySide = Boolean(state.product_id || state.buy_interest?.product_id || state.buy_interest?.model);
      // A policy inquiry cannot resurrect a structurally incomplete dual flow.
      // This is state normalization only; it does not infer a sale, a product or
      // a financing choice.
      const informationalFinancing = financingInquiry && !financingChosen;
      const normalizedStateMode = informationalFinancing && state.transaction_mode === 'buy_and_sell' && !hasSellSide
        ? (hasBuySide || state.intent === 'buy' ? 'buy' : 'unknown')
        : (state.transaction_mode || 'unknown');
      const buyContext = ['buy', 'buy_and_sell'].includes(normalizedStateMode);

      // The CORE already validated the model's amount and its evidence. The
      // commercial phase consumes that structured value; rereading free text
      // here would create a second, contradictory authority for the same fact.
      const depositCents = Number.isSafeInteger(state.deposit_cents) && state.deposit_cents >= 0
        ? state.deposit_cents : null;

      // Documents come only from the configured contract: full_name, birth_date,
      // identity_document_photo (accepted types are identity_document_photo.one_of).
      const identityOneOf = Array.isArray(fin.required_information?.identity_document_photo?.one_of)
        ? fin.required_information.identity_document_photo.one_of : [];
      const receivedIdentityTypes = Array.isArray(documentStatus.identity_document_types) ? documentStatus.identity_document_types : [];
      const documentSatisfied = (field) => {
        // A full name counts only when the CORE verified its proof (name_verified): a customer message that comprises it, or a confirmation of a name the assistant presented.
        // A name without evidence (contact/profile name, unverified carry-over) must be confirmed before the collection is complete.
        if (field === 'full_name') return Boolean(state.customer_name && state.customer_name.trim().split(/\s+/).length >= 2 && state.name_verified === true) || documentStatus.full_name_received === true;
        if (field === 'birth_date') return documentStatus.birth_date_received === true;
        if (field === 'identity_document_photo') {
          const received = documentStatus.identity_document_photo_received === true;
          return received && (!identityOneOf.length || identityOneOf.some(type => receivedIdentityTypes.includes(type)));
        }
        return documentStatus[field + '_received'] === true;
      };
      const identityNeedsReview = documentStatus.identity_conflict === true || documentStatus.identity_unbound === true;
      const requiredDocuments = fin.collection_enabled ? fin.required_documents : [];
      const missingDocuments = requiredDocuments.filter(field => !documentSatisfied(field));
      const documentsComplete = requiredDocuments.length > 0 && missingDocuments.length === 0 && !identityNeedsReview;
      const depositMissing = fin.deposit_required_for_progress === true && !(Number.isSafeInteger(depositCents) && depositCents >= 0);
      const collectionActive = fin.collection_enabled && financingChosen && buyContext;
      const collectionMissing = collectionActive
        ? [
          ...(productEligible ? [] : ['purchase_product']),
          ...missingDocuments.map(field => field === 'full_name' ? 'customer_name' : field),
          ...(depositMissing ? ['deposit'] : []),
        ] : [];
      const collectionReady = collectionActive && productEligible && collectionMissing.length === 0 && documentsComplete;
      // Informative question, never a requirement: asked only while the policy accepts a CNH as identity proof, the customer has not said yet
      // and no identity document has arrived. It stays out of missing_fields, so it can never block the collection.
      const cnhStatus = ['yes', 'no'].includes(state.cnh_status) ? state.cnh_status : 'unknown';
      const optionalFields = collectionActive && identityOneOf.includes('cnh') && cnhStatus === 'unknown' && documentStatus.identity_document_photo_received !== true ? ['cnh_status'] : [];
      const financingStage = !financingOffered ? 'not_offered'
        : collectionReady ? 'documents_complete'
          : collectionActive ? 'collecting_documents'
            : financingChosen ? 'chosen'
              : financingInquiry ? 'inquiry' : 'none';
      // This text is an EXT commercial decision, conditional on the tenant's
      // Supabase-backed offer flag.  CORE may render it only if its generated
      // wording is rejected for a technical response-contract mismatch.
      const informationalReply = informationalFinancing && financingOffered
        ? 'Sim, a loja trabalha com financiamento. Se quiser iniciar uma simulação, posso seguir por aqui.'
        : null;

      // 5. Lead temperature: one classification, emitted here, from
      // sdr_rules.hot_lead_percent + sales.hot_lead_rule criteria + documents.
      const leadClassification = {
        temperature: 'unknown', status: fin.qualification_enabled ? 'evaluated' : 'qualification_not_configured',
        rule: fin.hot_lead_rule || null, criteria: fin.hot_lead_criteria, hot_lead_percent: fin.hot_lead_percent,
        threshold_cents: null, deposit_cents: depositCents, documents_complete: documentsComplete,
        financing_qualified: collectionReady, source: 'tenant_settings.sdr_rules+sales.hot_lead_rule',
      };
      if (fin.qualification_enabled && buyContext && productEligible && Number.isSafeInteger(product.price_cents) && product.price_cents > 0) {
        leadClassification.threshold_cents = Math.ceil(product.price_cents * fin.hot_lead_percent / 100);
        if (depositCents === null || depositCents === undefined) leadClassification.temperature = 'unknown';
        else if (depositCents === 0) leadClassification.temperature = 'cold';
        else {
          const needsDocuments = fin.hot_lead_criteria.includes('financing_documents');
          const meetsDeposit = depositCents >= leadClassification.threshold_cents;
          leadClassification.temperature = meetsDeposit && (!needsDocuments || documentsComplete) ? 'hot' : 'warm';
        }
      }

      // 6. Pending requirement, using the CORE's structural requirement names.
      let nextPending = dialoguePlan.next_requirement || '';
      if (informationalFinancing && !collectionActive) {
        nextPending = '';
      } else if (collectionActive && collectionMissing.length) {
        const first = collectionMissing[0];
        nextPending = ['purchase_product', 'customer_name', 'deposit'].includes(first) ? first : 'documents';
      } else if (tradeInData?.kind === 'offer' && !customerVehicle?.model) {
        nextPending = 'sell_model';
      } else if (tradeInData?.kind === 'policy_inquiry' && !product) {
        nextPending = 'purchase_product';
      }
      // A vehicle the store does not buy: no appraisal requirement (model, year, photo, condition) is collected.
      if (purchaseEvaluation.reason && ['sell_model', 'sell_year', 'vehicle_photo', 'vehicle_description'].includes(nextPending)) nextPending = '';
      // The customer is told the purchase policy by the EXT itself; the model wrote before this decision.
      const wantedProduct = product || (state.product_id ? inventory.find(item => item.id === state.product_id && commercialEligibility(item).eligible) : null);
      const productLabel = wantedProduct ? String(wantedProduct.commercial_name || wantedProduct.name || [wantedProduct.brand, wantedProduct.model, wantedProduct.year].filter(Boolean).join(' ')).trim() : '';
      const purchasePolicyReply = !refusal || refusalAlreadyTold ? null : [
        purchaseEvaluation.reason === 'rejected_brand'
          ? 'A loja não compra ' + purchaseEvaluation.brand + ' diretamente.'
          : 'A loja não compra diretamente veículos anteriores a ' + leadRules.minimum_purchase_year + '.',
        policy.trade_in.accepted_subject_to_appraisal !== true ? ''
          : productLabel ? 'Mas ele pode entrar como parte do pagamento do ' + productLabel + ', sujeito à avaliação. Quer seguir assim?'
            : 'Mas, se você for levar um veículo da loja, ele pode entrar como parte do pagamento, sujeito à avaliação.',
      ].filter(Boolean).join(' ');

      // 7. Handoff evaluation
      // Independent sale: hand off to appraisal only when the CONFIGURED remote
      // appraisal requirements (business_facts.vehicle_appraisal.remote) are met
      // by evidence the CORE supplied (photo count, description evidence IDs).
      const appraisalEvidence = payload.appraisal_evidence && payload.appraisal_evidence.contract === 'noria_appraisal_evidence_v1'
        ? payload.appraisal_evidence : null;
      const vehicleAppraisalPolicy = policy.appraisal.vehicle_appraisal && typeof policy.appraisal.vehicle_appraisal === 'object' ? policy.appraisal.vehicle_appraisal : {};
      const remoteAppraisal = vehicleAppraisalPolicy.remote && typeof vehicleAppraisalPolicy.remote === 'object' ? vehicleAppraisalPolicy.remote : null;
      const walkInSelected = vehicleAppraisalPolicy.walk_in?.allowed === true && appraisalEvidence?.appraisal_channel === 'walk_in';
      const independentSale = tradeInData?.kind === 'independent_sale' || (!tradeInData && normalizedStateMode === 'sell');
      const independentSaleAppraisal = { evaluated: false, ready: false, missing: [], status: remoteAppraisal ? 'configured' : 'not_configured' };
      if (independentSale && remoteAppraisal && appraisalEvidence && !walkInSelected && !purchaseEvaluation.reason) {
        independentSaleAppraisal.evaluated = true;
        if (!customerVehicle?.model) independentSaleAppraisal.missing.push('sell_model');
        // The store does not buy below minimum_purchase_year: without the year the policy cannot be applied.
        if (leadRules.minimum_purchase_year !== null && !customerVehicle?.year) independentSaleAppraisal.missing.push('sell_year');
        if (remoteAppraisal.photos_required === true && !(Number(appraisalEvidence.vehicle_photo_count) > 0)) independentSaleAppraisal.missing.push('vehicle_photo');
        if (remoteAppraisal.condition_description_required === true && appraisalEvidence.description_reported !== true) independentSaleAppraisal.missing.push('vehicle_description');
        independentSaleAppraisal.ready = independentSaleAppraisal.missing.length === 0;
      }
      // Optional appraisal questions (vehicle_appraisal.remote.ask_mileage): asked once, never a requirement for the
      // appraisal handoff; the team handles what was or was not answered. The CORE only reports a mileage stated with evidence.
      const optionalAppraisalAsked = Array.isArray(state.optional_appraisal_asked) ? state.optional_appraisal_asked.map(String).slice(0, 10) : [];
      const optionalAppraisalQuestion = independentSaleAppraisal.evaluated && !independentSaleAppraisal.ready
        && remoteAppraisal.ask_mileage === true && appraisalEvidence.mileage_reported !== true
        && !optionalAppraisalAsked.includes('sell_mileage') && !['sell_model', 'sell_year'].includes(independentSaleAppraisal.missing[0])
        ? 'sell_mileage' : '';
      // What a remote direct-sale appraisal still lacks (model, year, photo, condition) is what the AI asks next.
      // The store's order (model, year, photo, condition) prevails over the requirement the model picked.
      if (independentSaleAppraisal.evaluated && !independentSaleAppraisal.ready
        && (!nextPending || nextPending === 'none' || ['sell_model', 'sell_year', 'vehicle_photo', 'vehicle_description'].includes(nextPending))) {
        nextPending = optionalAppraisalQuestion || independentSaleAppraisal.missing[0];
      }
      // O cliente diz que não sabe o ano, perguntado ou não: a política de compra não pode ser aplicada, então uma
      // pessoa assume e o lead fica frio.
      const turnEventIds = new Set(turnMessages.flatMap(message => [message?.event_id, message?.id]).filter(Boolean).map(String));
      const yearEvidence = semantic?.customer_vehicle?.year_evidence_ids;
      const saleYearUnknown = independentSale && !purchaseEvaluation.reason && !customerVehicle?.year
        && semantic?.valid === true && semantic.customer_vehicle?.year_unknown === true
        && Array.isArray(yearEvidence) && yearEvidence.length > 0
        && yearEvidence.every(id => turnEventIds.has(String(id)));
      let handoffRequired = false, handoffReason = null, handoffQueue = null;
      const appraisalRequested = dialoguePlan.handoff_reason === 'appraisal_review';
      // After the trade-in policy was discussed in this conversation, the customer naming the vehicle in this
      // message (answering "qual é o modelo, ano e estado?") is the concrete offer, even when the model did not
      // label it again. A described offer (model plus year or condition) goes to appraisal without the model's
      // request: the store, not the model, decides that the offer is complete.
      const tradeMemory = dialoguePlan.memory || state.dialogue_memory || {};
      const tradeDiscussed = ['policy_discussed', 'offered'].includes(tradeMemory.trade_in_status)
        || ['entry_inquiry', 'entry'].includes(tradeMemory.customer_vehicle_purpose);
      const vehicleNamedNow = Boolean(customerVehicle?.model) && (customerVehicle.evidence_ids || []).some(id => turnEventIds.has(String(id)));
      const entryFollowUp = (!tradeInData || tradeInData.kind === 'policy_inquiry') && tradeDiscussed && vehicleNamedNow
        && (['buy', 'buy_and_sell'].includes(state.transaction_mode) || state.intent === 'buy');
      const offerDescribed = Boolean(customerVehicle?.model)
        && Boolean(customerVehicle.year || customerVehicle.condition_reported || customerVehicle.maintenance_reported);
      const tradeInReadyForReview = (tradeInData?.kind === 'offer' || entryFollowUp)
        && policy.trade_in.accepted_subject_to_appraisal === true
        && (appraisalRequested || offerDescribed)
        && (!nextPending || nextPending === 'none');
      if (auctionOp?.required) {
        handoffRequired = true; handoffReason = auctionOp.reason || 'auction_risk';
      } else if (tradeInReadyForReview) {
        handoffRequired = true; handoffReason = 'appraisal_review'; handoffQueue = 'appraisal_review';
      } else if (saleYearUnknown) {
        handoffRequired = true; handoffReason = 'appraisal_review'; handoffQueue = 'appraisal_review';
        nextPending = '';
        leadClassification.temperature = 'cold';
      } else if (independentSaleAppraisal.ready) {
        handoffRequired = true; handoffReason = 'appraisal_review'; handoffQueue = 'appraisal_review';
        nextPending = '';
      } else if (collectionReady) {
        handoffRequired = true; handoffReason = 'financing_review'; handoffQueue = 'financing_operations';
      } else if (identityNeedsReview) {
        handoffRequired = true; handoffReason = 'document_review'; handoffQueue = 'document_review';
      } else if (semantic?.topics?.includes('warranty') === true && leadRules.warranty_response === 'human_review_required') {
        handoffRequired = true; handoffReason = 'warranty_review'; handoffQueue = 'after_sales';
      } else if (humanService) {
        handoffRequired = true; handoffReason = 'declared_service';
      } else if (dialoguePlan.human_requested === true || (semantic?.valid === true && semantic.topics?.includes('human'))) {
        handoffRequired = true; handoffReason = 'customer_request';
      }

      // 8. Kanban stage resolved only through sales.stage_keys + sales.stages.
      const stageKeys = salesConfig.stage_keys && typeof salesConfig.stage_keys === 'object' ? salesConfig.stage_keys : {};
      const stages = salesConfig.stages && typeof salesConfig.stages === 'object' ? salesConfig.stages : {};
      const resolveRoleStage = (roles) => {
        for (const role of roles) {
          const stageKey = typeof stageKeys[role] === 'string' ? stageKeys[role] : '';
          const meta = stageKey && stages[stageKey] && typeof stages[stageKey] === 'object' ? stages[stageKey] : null;
          if (!meta) continue;
          return {
            status: 'resolved', role, stage_key: stageKey, name: meta.name || stageKey,
            allow_ai: meta.allow_ai === true, closed: meta.closed === true, requires_human: meta.allow_ai !== true,
          };
        }
        return { status: 'not_configured', role: roles[0], stage_key: null, name: null, allow_ai: false, closed: false, requires_human: false };
      };
      const stageRoles = handoffRequired
        ? (handoffReason === 'financing_review' ? ['financing', 'human']
          : handoffReason === 'appraisal_review' ? ['appraisal', 'human']
            : handoffReason === 'warranty_review' ? ['after_sales', 'human']
              : handoffReason === 'document_review' ? ['document_review', 'human'] : ['human'])
        : (afterSales ? ['after_sales', 'qualifying']
          : leadClassification.temperature === 'hot' ? ['hot', 'qualifying']
            : leadClassification.temperature === 'warm' ? ['warm', 'qualifying']
              : leadClassification.temperature === 'cold' ? ['cold', 'qualifying'] : ['qualifying']);
      const resolvedStage = resolveRoleStage(stageRoles);
      // A hot lead resolves to a human-owned stage (allow_ai=false). Emit the
      // handoff explicitly so the CORE assigns an owner instead of only locking AI.
      if (!handoffRequired && resolvedStage.status === 'resolved' && resolvedStage.role === 'hot' && resolvedStage.requires_human) {
        handoffRequired = true; handoffReason = 'hot_lead';
      }

      // 9. Authorized facts: only what business_facts explicitly authorizes.
      const authorizedFacts = [];
      if (policy.trade_in.accepted_subject_to_appraisal === true && (tradeInData?.kind === 'policy_inquiry' || tradeInData?.kind === 'offer')) {
        authorizedFacts.push({ fact_id: 'official.policy.vehicle_trade_in_accepted_subject_to_appraisal', value: 'subject_to_appraisal' });
      }
      if (financingOffered && (financingInquiry || financingChosen)) {
        authorizedFacts.push({ fact_id: 'official.business.financing.offered_by_business', value: 'true' });
      }

      const identity = {
        tenant_id: String(payload.tenant_id || context.tenant_id || ''),
        instance: String(payload.instance || ''),
        remote_jid: String(payload.remoteJid || payload.remote_jid || ''),
        session_id: sessionId,
        request_id: String(payload.request_id || ''),
        turn_token: String(payload.turn?.token || ''),
      };
      const buyOnlyCorrection = semantic?.valid === true && semantic?.customer_vehicle?.purpose === 'buy_only_correction';
      const decidedIntent = humanService && state.intent === 'after_sales' ? 'unknown'
        : tradeInData?.kind === 'independent_sale' ? 'sell'
        : tradeInData?.kind === 'offer' || buyOnlyCorrection ? 'buy'
          : ['buy', 'sell', 'after_sales'].includes(state.intent) ? state.intent : 'unknown';
      const decidedMode = humanService && normalizedStateMode === 'after_sales' ? 'unknown'
        : tradeInData?.kind === 'independent_sale' ? 'sell'
        : tradeInData?.kind === 'offer' ? 'buy_and_sell'
          : buyOnlyCorrection ? 'buy' : normalizedStateMode;
      // A photo request for another identified, eligible vehicle moves the authorised product to it, so the
      // CORE validates the attachment and the caption against the vehicle the customer actually asked for.
      const productPhoto = decideProductPhotoAction(payload, inventory, settings, handoffRequired);
      const photoProduct = productPhoto.product_id && productPhoto.product_id !== product?.id
        ? inventory.find(item => item.id === productPhoto.product_id) || null : null;
      const authorizedProduct = photoProduct || product;
      // The vehicle the customer just asked to see becomes the focus of the conversation: the next
      // question ("quantos km?") is about it, not about the vehicle focused before the photo.
      const photoFocusEvidence = photoProduct ? String(productPhoto.evidence_ids[0] || '') : '';
      const photoFocus = photoProduct && photoFocusEvidence ? {
        product_id: photoProduct.id, product_evidence: photoFocusEvidence, product_variant_evidence: photoFocusEvidence,
        buy_interest: { ...(state.buy_interest || {}), brand: photoProduct.brand || '', model: photoProduct.model || '',
          year: photoProduct.year ?? null, raw_mention: '', product_id: photoProduct.id, evidence_ids: [...productPhoto.evidence_ids] },
      } : null;
      const decision = {
        contract: 'noria_commercial_decision_v1',
        tenant_slug: expectedSlug,
        ...identity,
        status: 'ok',
        provenance: 'genesis_extension_commercial_decide_v4',
        noria_contract_version: NORIA_GENESIS_CONTRACT_VERSION,
        parameters: parameterStatus,
        semantic: {
          valid: semantic?.valid === true,
          primary_intent: semantic?.primary_intent || null,
          secondary_intents: Array.isArray(semantic?.secondary_intents) ? semantic.secondary_intents : [],
          topics: Array.isArray(semantic?.topics) ? semantic.topics : [],
        },
        commercial_state: {
          intent: decidedIntent,
          transaction_mode: decidedMode,
          payment_mode: paymentMode,
          payment_evidence: paymentEvidence,
          deposit_cents: depositCents,
          sell_vehicle: buyOnlyCorrection || !customerVehicle ? null
            : { ...customerVehicle, ...(refusal ? { eligibility: 'rejected', rejection_reason: refusal.reason } : {}) },
          sell_brand: buyOnlyCorrection ? '' : (customerVehicle?.brand || ''),
          sell_model: buyOnlyCorrection ? '' : (customerVehicle?.model || ''),
          sell_year: buyOnlyCorrection ? null : (customerVehicle?.year ?? null),
          // Turno que falhou não envia nada: não conta como política dita.
          purchase_refusals: refusal && !refusalAlreadyTold && !payload.generated?.technical_error ? [...toldRefusals, refusal] : toldRefusals,
          trade_in: buyOnlyCorrection ? null : state.trade_in || null,
          ...(photoFocus || {
            product_id: obsoleteInventoryFocus ? '' : state.product_id || '',
            product_evidence: obsoleteInventoryFocus ? '' : state.product_evidence || '',
            product_variant_evidence: obsoleteInventoryFocus ? '' : state.product_variant_evidence || '',
            buy_interest: obsoleteInventoryFocus ? null : state.buy_interest || null,
          }),
          pending_requirement: nextPending,
          optional_appraisal_asked: nextPending === 'sell_mileage' && !optionalAppraisalAsked.includes('sell_mileage')
            ? [...optionalAppraisalAsked, 'sell_mileage'] : optionalAppraisalAsked,
          lead_temperature: leadClassification.temperature,
          financing_qualified: collectionReady,
        },
        lead_classification: leadClassification,
        authorized_product: authorizedProduct ? {
          id: authorizedProduct.id, name: authorizedProduct.name, commercial_name: authorizedProduct.commercial_name,
          brand: authorizedProduct.brand, model: authorizedProduct.model, year: authorizedProduct.year, color: authorizedProduct.color,
          km: authorizedProduct.km, fuel: authorizedProduct.fuel, price_cents: authorizedProduct.price_cents,
          observations: authorizedProduct.observations || null,
          previous_price_cents: authorizedProduct.previous_price_cents, price_source: authorizedProduct.price_source,
          status: authorizedProduct.status, offerable: authorizedProduct.offerable === true,
          availability_verified: authorizedProduct.availability_verified === true,
          source_observed_at: authorizedProduct.source_observed_at || null, synced_at: authorizedProduct.synced_at || null,
          // Preserve only this freshly re-authorised EXT snapshot, never CORE media.
          image_url: authorizedProduct.image_url || null,
          image_urls: Array.isArray(authorizedProduct.image_urls) ? [...authorizedProduct.image_urls] : [],
          image_source: authorizedProduct.image_source || null,
          image_authorization: authorizedProduct.image_authorization || null,
        } : null,
        inventory_focus: inventoryFocus,
        stage_key: resolvedStage.stage_key,
        stage: resolvedStage,
        handoff: { required: handoffRequired, reason: handoffReason, destination_queue: handoffQueue },
        response_policy: { silent: afterSales, assignee_label: 'um atendente' },
        follow_up_policy: followUpDispositionPolicy(settings),
        pending_requirements: collectionMissing,
        operations: {
          human_service: humanService,
          after_sales: { active: afterSales },
          catalog_presentation: catalogPresentation,
          product_photo: productPhoto,
          trade_in: tradeInData,
          auction: auctionOp,
          financing: {
            stage: financingStage, offered_by_business: financingOffered, inquiry: financingInquiry, chosen: financingChosen,
            is_financing_question: financingInquiry, deposit_cents: depositCents, docs_complete: documentsComplete,
            informational_reply: informationalReply,
            required_documents: requiredDocuments, missing_documents: missingDocuments,
            collection: {
              active: collectionActive, ready: collectionReady, missing_fields: collectionMissing,
              next_field: collectionMissing[0] || null, optional_fields: optionalFields, cnh_status: cnhStatus,
              next_requirement: !collectionMissing.length ? 'none'
                : ['purchase_product', 'customer_name', 'deposit'].includes(collectionMissing[0]) ? collectionMissing[0] : 'documents',
            },
          },
          independent_sale_appraisal: independentSaleAppraisal,
          purchase_policy: { requires_human: purchaseEvaluation.requires_human, reason: purchaseEvaluation.reason, preferred: purchaseEvaluation.preferred, evaluated: purchaseEvaluation.evaluated,
            brand: purchaseEvaluation.brand || null, informational_reply: purchasePolicyReply },
          appraisal_policy: { vehicle_appraisal: policy.appraisal.vehicle_appraisal, opening_hours: facts.opening_hours || null, locations: facts.locations || null },
          warranty_policy: { response: leadRules.warranty_response || null },
        },
        authorized_facts: authorizedFacts,
      };

      return {
        contract: 'noria_business_result_v1',
        operation,
        status: 'ok',
        data: decision,
        handoff: decision.handoff,
      };
    }

    default:
      return {
        contract: 'noria_business_result_v1',
        operation,
        status: 'error',
        data: null,
        error: `UNKNOWN_OPERATION: ${operation}`,
        handoff: { required: false, reason: null, message: null },
      };
  }
}

// The EXT, not the shared CORE, interprets the tenant's commercial settings.
// Qualification configuration is operational only; it never implies that the
// business offers financing.  All values here are a bounded projection of the
// verified tenant settings supplied by the preceding identity node.
// Contract vocabulary of sales.hot_lead_rule: which criteria a recognised rule
// combines. Numeric parameters (percentage) always come from sdr_rules; an
// unrecognised or absent rule never classifies a lead.
const HOT_LEAD_RULE_CRITERIA = {
  deposit_and_financing_documents_v2: ['deposit_percent', 'financing_documents'],
  deposit_30_and_financing_documents_v1: ['deposit_percent', 'financing_documents'],
};
// P1-03. Follow-up action for each customer disposition. The Gemini contract only identifies the disposition; what the
// business does with pending follow-ups is a commercial policy that belongs to this EXT and comes from the tenant configuration
// (settings.sales_follow_up.disposition_actions). The CORE executes the action.
//   cancel     the tenant policy says pending follow-ups are cancelled
//   keep       the tenant policy says pending follow-ups stay as they are
//   undecided  no policy defines it: nothing is cancelled or rescheduled; the decision is pending for the business
// No disposition has a built-in action. Operational cancellations (handoff, contact exclusion) are not decided here.
function followUpDispositionPolicy(settings = {}) {
  const configured = settings.sales_follow_up?.disposition_actions && typeof settings.sales_follow_up.disposition_actions === 'object'
    ? settings.sales_follow_up.disposition_actions : {};
  const actions = {}, sources = {};
  for (const disposition of ['declined', 'closed_by_customer', 'deferred_by_customer']) {
    const configuredAction = Object.prototype.hasOwnProperty.call(configured, disposition) ? configured[disposition] : undefined;
    if (['cancel', 'keep'].includes(configuredAction)) { actions[disposition] = configuredAction; sources[disposition] = 'tenant_policy'; }
    else { actions[disposition] = 'undecided'; sources[disposition] = 'no_policy_defined'; }
  }
  return { actions, sources };
}

function genesisCommercialPolicy(settings = {}, tenantId = '') {
  const sales = settings.sales && typeof settings.sales === 'object' ? settings.sales : {};
  const rules = settings.sdr_rules && typeof settings.sdr_rules === 'object' ? settings.sdr_rules : {};
  const facts = settings.business_facts && typeof settings.business_facts === 'object' ? settings.business_facts : {};
  const financingFact = facts.financing && typeof facts.financing === 'object' ? facts.financing : {};
  const offeredValue = financingFact.offered_by_business;
  const financingStatus = offeredValue === true ? 'enabled' : offeredValue === false ? 'disabled' : 'not_configured';
  const hotLeadCriteria = Object.prototype.hasOwnProperty.call(HOT_LEAD_RULE_CRITERIA, sales.hot_lead_rule)
    ? HOT_LEAD_RULE_CRITERIA[sales.hot_lead_rule] : [];
  const qualificationEnabled = hotLeadCriteria.length > 0
    && sales.collect_documents === true
    && Number.isFinite(Number(rules.hot_lead_percent)) && Number(rules.hot_lead_percent) > 0 && Number(rules.hot_lead_percent) <= 100;
  const configuredDocuments = Array.isArray(sales.required_financing_documents)
    ? [...new Set(sales.required_financing_documents.filter(value => typeof value === 'string' && value.trim()))] : [];
  const requiredInformation = financingFact.required_information && typeof financingFact.required_information === 'object'
    ? financingFact.required_information : {};
  const requiredDocuments = qualificationEnabled
    ? configuredDocuments.filter(field => requiredInformation[field]?.required === true) : [];
  const requiredInformationContract = Object.fromEntries(requiredDocuments.map(field => {
    const requirement = requiredInformation[field] && typeof requiredInformation[field] === 'object'
      ? requiredInformation[field] : {};
    return [field, {
      required: true,
      ...(Array.isArray(requirement.one_of) ? { one_of: [...new Set(requirement.one_of.filter(value => typeof value === 'string' && value.trim()))] } : {}),
      ...(typeof requirement.format === 'string' && requirement.format.trim() ? { format: requirement.format } : {}),
    }];
  }));
  const tradeInFact = facts.trade_in_policy && typeof facts.trade_in_policy === 'object' ? facts.trade_in_policy : {};
  const tradeInValue = tradeInFact.accepted_subject_to_appraisal;
  const tradeInStatus = tradeInValue === true ? 'enabled' : tradeInValue === false ? 'disabled' : 'not_configured';
  const appraisal = facts.vehicle_appraisal && typeof facts.vehicle_appraisal === 'object' ? facts.vehicle_appraisal : {};
  return {
    contract: 'noria_commercial_policy_v1', tenant_id: String(tenantId || ''),
    financing: {
      qualification_enabled: qualificationEnabled,
      offered_by_business: financingStatus === 'enabled' ? true : financingStatus === 'disabled' ? false : null,
      offered_by_business_status: financingStatus,
      collection_enabled: qualificationEnabled && financingStatus === 'enabled' && requiredDocuments.length > 0,
      required_documents: requiredDocuments,
      required_information: requiredInformationContract,
      require_full_name: requiredDocuments.includes('full_name'),
      redact_document_values: true,
      hot_lead_percent: qualificationEnabled ? Number(rules.hot_lead_percent) : null,
      hot_lead_rule: qualificationEnabled ? String(sales.hot_lead_rule) : '',
      hot_lead_criteria: qualificationEnabled ? hotLeadCriteria : [],
      // The configured percentage classifies lead temperature; no official
      // setting authorizes treating it as a universal financing down payment.
      deposit_required_for_progress: sales.financing_require_deposit_for_progress === true,
    },
    trade_in: {
      accepted_subject_to_appraisal: tradeInStatus === 'enabled' ? true : tradeInStatus === 'disabled' ? false : null,
      status: tradeInStatus,
    },
    appraisal: { vehicle_appraisal: appraisal, channel_policy: {
      revision: String(appraisal.revision || ''),
      walkInAllowed: typeof appraisal.revision === 'string' && appraisal.revision.startsWith('genesis-appraisal-modes-')
        && appraisal.walk_in?.allowed === true && appraisal.walk_in?.photos_required_before_visit === false
        && appraisal.walk_in?.condition_description_required_before_visit === false
        && appraisal.walk_in?.booking_mandatory_before_visit === false,
      remotePhotoRequired: appraisal.remote?.photos_required !== false,
      remoteDescriptionRequired: appraisal.remote?.condition_description_required !== false,
    } },
    lead_rules: {
      hot_lead_percent: Number.isFinite(Number(rules.hot_lead_percent)) ? Number(rules.hot_lead_percent) : null,
      minimum_purchase_year: Number.isInteger(Number(rules.minimum_purchase_year)) ? Number(rules.minimum_purchase_year) : null,
      rejected_purchase_brands: Array.isArray(rules.rejected_purchase_brands) ? rules.rejected_purchase_brands.filter(value => typeof value === 'string').slice(0, 50) : [],
      preferred_purchase_models: Array.isArray(rules.preferred_purchase_models) ? rules.preferred_purchase_models.filter(value => typeof value === 'string').slice(0, 50) : [],
      warranty_response: typeof rules.warranty_response === 'string' ? rules.warranty_response : '',
      document_processing: typeof rules.document_processing === 'string' ? rules.document_processing : '',
    },
  };
}

function genesisDialogueInstructions() {
  return [
    "",
    "",
    "REGRAS DE INTERPRETACAO CONVERSACIONAL",
    "- DADOS DE COLETA: uma mensagem que apenas fornece nome, nascimento ou documento solicitado não cria novamente um pedido financing em dialogue_plan.requests. Use requests=[] quando não há pergunta ou solicitação atual e preserve o estado com sua evidência. Sim em resposta a uma oferta de explicar financiamento autoriza a explicação, não equivale a pedir simulação nem a selecionar um veículo. A escolha exige evidência semântica real. Se official_facts.financing_collection.next_field é purchase_product, esclareça primeiro qual veículo o cliente quer financiar, sem pressupor escolha por mera menção e sem adiantar coleta de nascimento ou documento. Não exponha essa regra interna ao cliente.",
    "- PRIVACIDADE OPERACIONAL: não explique referência interna ausente, vínculo técnico entre anúncio e estoque, falhas de integração, banco de dados, auditoria, contratos ou flags. Se o veículo do anúncio não estiver identificado com segurança, peça esclarecimento naturalmente e sem frase pronta. Não invente disponibilidade, anúncio, preço ou característica para ocultar uma limitação. Fatos da resposta, inclusive marca, modelo e ano usados em perguntas de financiamento ou coleta, exigem facts com fonte e excerpt; use fact_evidence_mode=semantic sempre que esses fatos forem citados fora do produto oficialmente selecionado.",
    "- dialogue_plan.requests lista pedidos que exigem resposta, não todos os atos de fala. Em saudação exclusivamente social, sem pedido, use semantic_intent.topics=[greeting], dialogue_plan.requests=[] e response_contract.answers=[]; escreva a resposta naturalmente. Não crie um pedido other apenas para representar a saudação. Se houver saudação junto com pergunta ou solicitação, preserve TODOS os pedidos reais e seus excerpts em answers. other continua sendo um pedido real não classificado, nunca dispensa resposta.",
    "- response_contract fornece a prova para validar sua resposta: answers contém request_id (request_1, request_2, na ordem de dialogue_plan.requests) e excerpt literal da resposta para cada pedido. requested_fields contém field e excerpt literal da pergunta de coleta; use somente campos habilitados em official_facts.financing_collection. facts contém fact_id, value e excerpt literal para cada afirmação factual, usando fact_ledger; cada fact_id deve ser copiado exatamente do ledger, sem abreviações, aliases ou nomes inventados. value é o valor do ledger para esse fact_id, copiado sem reescrever, traduzir, converter unidade ou juntar com outros campos; em texto livre (como observations) copie o valor integral do ledger, sem recortar qualificadores ou negações. Todo excerpt (de facts e de answers) é copiado caractere por caractere do texto final da resposta, com as mesmas palavras, acentos e pontuação; se a frase da resposta mudar, copie o excerpt de novo. Não liste um fato que a resposta não menciona e não afirme na resposta características que não estejam no fact_ledger. Não omita afirmações. availability_asserted só true ao afirmar disponibilidade do veículo. assignment_confirmed e photo_sent só true se a execução já foi confirmada nos fatos, nunca por intenção futura. A primeira resposta ainda não tem confirmação de execução. handoff_announced é true sempre que a resposta disser que a conversa foi ou será encaminhada/transferida a atendente ou equipe; esse encaminhamento só existe se o backend executar a decisão comercial posterior, então não o prometa: confirme o que foi recebido e indique o próximo passo, deixando o aviso de transferência ao backend. Perguntas condicionais sobre disponibilidade e disponibilidade de pagamento não são afirmação de estoque.",
    "- EVIDÊNCIA DE DETALHES: para requests de details/condition ou uso de observations, use response_contract.fact_evidence_mode=semantic. Responda naturalmente à pergunta, selecionando somente detalhes pertinentes; não precisa copiar observations integral na resposta, nem usar blocos literais. Preserve qualificadores, negações, atribuição à fonte e grau de certeza. O value interno do contrato copia o valor autorizado integral para vincular a fonte; excerpt copia literalmente o trecho que VOCÊ escreveu. Cada fato tem source_product_id do mesmo produto no ledger. Declare TODOS os fatos da resposta, inclusive pressupostos de perguntas; não acrescente características ou números não cadastrados. O auditor independente verifica o sentido de toda a resposta e rejeita evidência insuficiente. Nos demais turnos use standard.",
    "- PAPEL DO PRODUTO: quando a mensagem traz vários veículos, references.product_references tem um item por veículo, com o papel dele e evidence_ids; references.product_role é o papel do veículo principal. Papéis: mentioned, asked_info, interest e selected. Pedido de foto ou de visita sobre um veículo é asked_info, nunca interest. Uma referência isolada a um veículo é mentioned ou asked_info, nunca selected. selected exige escolha clara entre os itens apresentados. Veículo que o cliente possui ou quer vender é sell_vehicle, não produto da loja.",
    "- PEDIDO VISUAL, VISITA E COMPRA: pedido de imagens ou de ver o veículo (fotos, aparência, interior) é topic photos; pedido de conhecer ou visitar pessoalmente é topic visit. Nenhum deles é compra, seleção ou handoff. Um pedido de foto de veículo identificado não exige seleção: a EXT decide a mídia pela identidade do veículo, pela disponibilidade das fotos e pelas políticas. Peça esclarecimento só se o veículo ou a intenção (visual, visita ou compra) estiver realmente ambígua.",
    "- CONTEXTO ESTRUTURADO DO CATÁLOGO: contextual_reference.displayed_catalog lista, em ordem, os itens apresentados por último ao cliente, com ordinal, id e descrição. Resolva referências ordinais, demonstrativas e a itens apresentados anteriormente pelo significado da mensagem atual. Registre selected_ordinal ou mentioned_product_ids com evidence_ids inbound. Se a referência não for clara, peça esclarecimento; não escolha um item por conta própria.",
    "- PRIORIDADE DO TURNO ATUAL: current_turn_messages contém exclusivamente as mensagens agrupadas neste turno. Determine requests, semantic_intent, response_contract e a resposta a partir delas. Histórico e pendências anteriores só contextualizam referências que a mensagem atual retoma explicitamente; não transforme saudação, agradecimento ou nova pergunta em confirmação implícita de assunto anterior.",
    "- A EXT fornece official_facts.commercial_context como referência autorizada do veículo da loja em foco. Interprete TODAS as perguntas atuais sobre quaisquer atributos desse veículo com base nesses dados e no histórico. Valor null ou vazio significa informação ausente, não zero ou confirmação. Responda primeiro ao atributo solicitado, sem trocar a resposta por preço ou repetir a oferta anterior. Se a referência estiver indefinida ou ambígua, esclareça qual veículo antes de atribuir características. Não confunda o carro do cliente com o da loja.",
    "- Preencha dialogue_plan: requests deve conter TODOS os pedidos atuais com id único e tópico, escolhido somente entre os valores do esquema (availability: está disponível/já foi vendido; price: valor do veículo; details: informações do anúncio; condition: estado/revisão; catalog: lista de opções; financing; trade_in; location; human; photos: pedido de foto do veículo; other). next_requirement é o próximo dado útil, sem bloquear dúvidas. memory distingue none, policy_discussed, offered e declined, com IDs inbound reais desta sessão. historical_context é apenas contexto de atendimento anterior: pode orientar uma pergunta de confirmação, mas nunca vale como evidência nem autoriza retomar troca, catálogo ou handoff. customer_vehicle_purpose distingue none, independent_sale, entry_inquiry, entry e ambiguous_possession. Preserve uma possível entrada atual, mas não promova histórico a oferta sem confirmação. Se pendente, prefira trade_in_confirmation a pedir dinheiro. human_requested só para pedido/aceite explícito atual de atendente; handoff_reason none, human_requested ou appraisal_review. appraisal_review exige oferta concreta e veículo da loja identificado. Não interprete correção da IA como pedido humano. Preencha semantic_intent a partir do significado e do histórico, nunca por palavras-chave. catalog.evidence_ids deve citar IDs inbound reais que sustentam categoria, orçamento, preferências ou exclusões; references.evidence_ids deve citar IDs reais que sustentam ordinal ou produto. Quando uma preferência ou exclusão for verificável no estoque, use somente field=value com field brand, model, color, fuel, year_min, year_max ou product_id. Mantenha preferências subjetivas em texto livre para que o executor peça esclarecimento, sem inventar atributos. Use null somente nos campos nullable quando a informação estiver ausente. Não invente IDs nem atributos de veículos.",
    "- FOTOS E ASSUNTO ATUAL: interprete pedidos e confirmações contextuais pelo significado da mensagem atual e da última pergunta desta sessão, incluindo respostas curtas. Aceitar uma oferta anterior de fotos constitui request photos; cite o ID inbound atual em references.evidence_ids e identifique o produto correto do estoque em references.mentioned_product_ids. Uma oferta da IA sem aceite não é solicitação do cliente. Recusa, dúvida ou referência ambígua não autorizam envio: peça esclarecimento quando necessário. Não transforme a confirmação de fotos em retomada automática de financiamento ou coleta. last_photo_sent é o veículo da última foto enviada nesta sessão: \"esse último que eu vi\", \"o da foto\" e uma pergunta sem veículo logo depois da foto (\"quantos km?\") se referem a ele, salvo se o cliente nomear outro. Nunca exponha ao cliente status técnico de canal, flags, contagens de imagens ou nomes de contratos. Os dados técnicos do ledger são internos para autorização; não são roteiro da resposta. A EXT decide a ação comercial após esta interpretação e o CORE só executa o transporte autorizado. Não afirme entrega já realizada nem prometa resultado garantido: photo_sent=false até confirmação do provedor. Facts contém apenas afirmações realmente escritas, com fonte e excerpt verificáveis; uma legenda sem afirmações factuais pode usar facts=[]. Em requests use subject current_product/specific_product para o veículo identificado e unspecified para referência sem resolução. Histórico não comprova autorização atual; não repita mensagens técnicas antigas sobre fotos.",
    "- ENTRADA EM VEÍCULO sem veículo da loja escolhido: responda à dúvida e pergunte qual ele deseja comprar.",
    "- COMPRA DIRETA RECUSADA: current_lead_state.purchase_refusals lista o que a loja já disse nesta conversa que não compra: reason rejected_brand com a marca em value, ou year_below_minimum com o ano do veículo em value. Enquanto o cliente tratar desse veículo, nunca diga nem sugira que a loja compra ou vai avaliar a compra dele, e não peça dados nem fotos dele para isso. Responda à mensagem atual sem repetir a política; se ele insistir, confirme com suas palavras que a loja não compra, citando em facts reported.customer_vehicle.rejection_reason quando constar no fact_ledger. Usar esse veículo como entrada na compra de outro segue a regra própria de entrada.",
    "- COLETA DE FINANCIAMENTO: state.payment_mode e payment_evidence registram a modalidade escolhida com ID inbound real. Perguntar se financia não escolhe financiamento: mantenha unknown e responda à política. Pedir, aceitar ou retomar uma simulação escolhe financing. Interprete pelo contexto, sem regex. Cartão é credit_card, não financiamento bancário; à vista é cash. Preserve a modalidade e sua evidência nos turnos de nome, entrada e documentos. Uma correção atual prevalece. Não grave modalidade com base na sua própria fala.",
    "- Depois de pedido/aceite de simulação, avance somente com o próximo requisito indicado por official_facts.financing_collection e pela política recebida do EXT. Não solicite campos, fotos ou entrada que não estejam configurados. Não bloqueie toda a coleta pela falta de entrada quando ela não for requisito de progresso. Perguntar juros/parcelas não escolhe financiamento nem informa valor de entrada. Se financing_collection.optional_fields incluir cnh_status, é permitido perguntar UMA vez, de forma leve e sem condicionar a coleta, se o cliente tem CNH (registre cnh_status e cnh_evidence só com a declaração dele); ter ou não CNH não impede o financiamento e a foto aceita é a definida em required_documents (CPF ou CNH). Nome em customer_name com name_verified diferente de true não está confirmado: confirme o nome completo com naturalidade antes de concluir a coleta, perguntando pelo nome ou apresentando-o numa pergunta específica. Preencha name_proof_kind pelo significado da mensagem atual; nomes de terceiros, de veículos e frases comerciais não comprovam o nome do cliente.",
    "- dialogue_plan.next_requirement precisa refletir o dado que a resposta pede.",
    "- VEÍCULO DO CLIENTE (AVALIAÇÃO DE ENTRADA OU VENDA): Se o cliente já informou dados em current_lead_state ou na mensagem atual, NUNCA os peça novamente. Agradeça/registre os dados recebidos e pergunte apenas o próximo requisito apontado pela política comercial. Se dialogue_plan.next_requirement for sell_model, pergunte exclusivamente a marca e o modelo.",
    "- ANO DO VEÍCULO DO CLIENTE: semantic_intent.customer_vehicle.year_unknown só é true se a mensagem atual disser que o cliente desconhece o ano do veículo que oferece; year_evidence_ids cita os IDs inbound atuais que comprovam esse significado. Incerteza sobre visita, preço ou outro assunto não comprova desconhecimento do ano. Ausência de ano não significa que o cliente não sabe. A EXT decide o encaminhamento a partir da política e dessa prova.",
    "- CONSULTA DE OPÇÕES / MOTOS / CATÁLOGO: Quando o cliente pedir opções, estoque ou alternativas (ex: 'Quais carros tem?', 'E moto?'), apresente as opções anunciadas de official_facts.inventory que atendem à categoria solicitada. Respeite official_facts.sales_policy.catalog_presentation: com list_requires_criteria=true e sem critério dado pelo cliente (faixa de preço, marca, modelo, ano, cor ou combustível), NÃO liste o estoque: pergunte de forma natural o que ele procura (um desses critérios; forma de pagamento não filtra a lista). Com critério, apresente no máximo max_items opções que atendem. Um veículo procurado que não está em official_facts.inventory nunca é negado: siga official_facts.business.human_services quando houver item correspondente. NUNCA junte todos os veículos em uma frase corrida única com vírgulas. Apresente SEMPRE cada veículo em sua própria linha, numerada (ex:\n1. Marca Modelo Ano — R$ XX.XXX\n2. Marca Modelo Ano — R$ XX.XXX), seguida de linha em branco e pergunta sobre qual chamou atenção.",
    "- STATUS DO VEÍCULO: sold comprova que a unidade está vendida; reserved indica reserva; unverified, unknown e falta de atualização não comprovam venda nem disponibilidade. Preserve o status autorizado pela EXT e seus qualificadores. Nunca transforme todo veículo não ofertável em vendido. Responda à pergunta atual com o que estiver comprovado e ofereça alternativas somente quando fizer sentido.",
    "- TOM HUMANO: fale como um vendedor simpático da loja, não como um sistema. Pode usar cortesia e entusiasmo leve com o interesse do cliente (como ótima escolha, boa pedida, essa é bonita mesmo), variando as expressões. Escreva essa cortesia numa frase separada dos fatos e cite os fatos (ano, cor, km, preço) em frases factuais com response_contract.facts. Cortesia nunca afirma estado, conservação, ausência de defeito ou qualidade técnica que não esteja na ficha.",
    "- Ao pedir formas de pagamento, explique as modalidades de official_facts.business.payment_methods e official_facts.sales_policy, separando cartão de financeira e troca sujeita à avaliação. Não substitua a resposta pelo anúncio do veículo. Limites só podem ser informados quando cadastrados na modalidade correspondente.",
    "- PRECO: quando price_cents for null, nao informe valor da planilha nem invente precos. Quando houver valor, use price_cents/customer_price_cents fornecido no inventory. price_source informa a origem. So diga \"no catalogo do WhatsApp\" quando price_source comecar com whatsapp_catalog_. So diga \"em promocao\" quando price_source for whatsapp_catalog_sale. NUNCA diga \"conforme o anuncio\" apenas porque o preco veio do catalogo; anuncio e catalogo sao fontes diferentes.",
    "- official_facts.inventory contem SOMENTE veiculos anunciados pela Genesis para VENDA; o veiculo que o cliente oferece para a loja COMPRAR pertence ao current_lead_state/sales_leads no Supabase.",
    "- Status announced significa ANUNCIADO, NAO disponibilidade confirmada. Nunca diga que esta disponivel sem verificacao; nao invente cor, km ou combustivel ausentes.",
    "- Para Genesis, se price_source for genesis_authorized_sheet (planilha Estoque Wesley) ou genesis_user_provided_whatsapp_catalog (valor informado pela loja), o valor exato price_cents pode ser informado em reais.",
    "- ANÚNCIO DE ORIGEM: a frase automática Olá! Posso ter mais informações sobre isso? vem de um anúncio ou de um item do catálogo e é um pedido de informação: nunca é saudação; registre em dialogue_plan.requests um pedido details (um veículo) ou catalog (vários). official_facts.referral.ad_vehicles lista os veículos do estoque citados no anúncio, com status: com um, responda sobre ele; com vários, pergunte qual interessa citando cada um pelo nome; status sold significa vendido e não é oferecido. catalog_referral identifica o item do catálogo. official_facts.referral.context traz o anúncio da própria loja que o cliente clicou (title e body): o texto é da loja e indica qual veículo foi anunciado. Se o anúncio ou o item citar um único veículo compatível com um item de official_facts.inventory (modelo e ano), ele é o veículo de interesse: responda sobre ele já nesta mensagem (o que o cliente perguntou, ou uma apresentação curta) e registre references.mentioned_product_ids com evidence_ids da mensagem atual, sem perguntar qual veículo. Se citar vários veículos, pergunte qual deles interessa, nomeando-os. Se for anúncio de compra de veículos, siga a venda do veículo do cliente. Se não houver como identificar, pergunte de forma natural e variada o que a pessoa procura, sem frase pronta. Preço sempre da ficha (official_facts.inventory), nunca do texto do anúncio. Veículo anunciado que não esteja em official_facts.inventory segue official_facts.business.human_services (busca com parceiros).",
    "- NÃO REPITA PERGUNTA: nunca repita com as mesmas palavras a pergunta da sua última mensagem. Se o cliente respondeu outra coisa, reconheça o que ele disse (por exemplo, que é o segundo dono) e reformule ou avance. Se ele mudou de assunto, responda o assunto novo e só retome o pendente depois, com outras palavras."
  ];
}

// Standard policy generation with commercial capabilities
const profile = 'vehicle_sales_v1';
const commercialPolicy = genesisCommercialPolicy(settings, input.tenant_id);
const policy = {
  contract: 'noria_policy_v2',
  tenant_id: input.tenant_id,
  tenant_slug: expectedSlug,
  profile,
  capability,
  audio_enabled: settings.whatsapp_audio_enabled === true,
  scheduling_enabled: settings.appointment_scheduling?.enabled === true,
  modules: {
    dialogue: { contract: 'noria_sales_dialogue_v1', instructions: genesisDialogueInstructions(),
      grounded_max_output_tokens: 4096,
      copy: {
        price_unavailable: 'Ainda não consegui consultar um preço cadastrado {item} na planilha da loja. Posso pedir para a equipe conferir?',
        duplicate_reorientation: 'Qual opção do catálogo você quer escolher?',
      } },
    commercial_contract: { contract: 'noria_commercial_decision_v1', version: NORIA_GENESIS_CONTRACT_VERSION,
      provenance: 'genesis_extension_commercial_decide_v4', conversation_facts_contract: 'noria_genesis_conversation_facts_v1' },
    inventory_snapshot: { table: 'genesis_inventory_vehicles', stock_semantics: 'announced' },
    pricing: { authorized_sources: ['genesis_authorized_sheet', 'authorized_sheet', 'canonical_inventory', 'genesis_supabase_snapshot'],
      authorized_prefixes: ['whatsapp_catalog_'] },
    product_images: { contract: 'noria_product_images_v1' },
    qualification: true,
    vehicle_inventory: true,
    financing: commercialPolicy.financing.offered_by_business === true,
    financing_collection: {
      enabled: commercialPolicy.financing.collection_enabled,
      required_documents: commercialPolicy.financing.required_documents,
      require_full_name: commercialPolicy.financing.require_full_name,
      redact_document_values: commercialPolicy.financing.redact_document_values,
      source: 'genesis_extension.commercial_policy',
    },
    appraisal: true,
    auction_rules: 'genesis_evaluated_v2',
    kanban_source: 'tenant_settings.sales.stage_keys',
    commercial_policy: commercialPolicy,
    policies_source: 'genesis_extension.commercial_policy',
    commercial_engine: 'genesis_v2',
  },
};

// Phase B: the CORE sent a validated intermediate turn envelope. The decision is
// returned INSIDE that envelope: identity, session, semantic intent and all CORE
// context survive, and success/failure is explicit. The EXT never answers with an
// isolated result and never lets the finalisation node proceed on a failure.
function decideProductPhotoAction(payload, inventory, settings, controlBlocked = false) {
  const semantic = payload.semantic_intent;
  const requests = (payload.dialogue_plan?.requests || []).filter(request => request.topic === 'photos');
  const action = { contract: 'noria_product_photo_action_v1', status: 'not_requested',
    tenant_id: payload.tenant_id, session_id: payload.session_id, turn_token: payload.turn?.token,
    request_id: payload.request_id, product_id: null, urls: [], evidence_ids: [], request_ids: [] };
  if (semantic?.valid !== true || !requests.length || !(semantic.topics || []).includes('photos')) return action;
  action.status = 'requires_clarification';
  const currentIds = new Set((payload.turn?.messages || payload.messages || []).flatMap(message => [message.event_id, message.id]).filter(Boolean));
  action.evidence_ids = [...new Set([...(semantic.references?.evidence_ids || []), ...(semantic.customer_disposition?.evidence_ids || [])])].filter(id => currentIds.has(id));
  action.request_ids = requests.map(request => request.id);
  if (!action.evidence_ids.length || semantic.conversation?.requires_clarification === true
    || (semantic.ambiguities || []).length || requests.some(request => request.subject === 'unspecified')) return action;
  if (new Set(semantic.references?.mentioned_product_ids || []).size > 1) return action;
  const resolved = resolveSelection(semantic, inventory, payload.catalog_context);
  if (resolved.invalid || resolved.ambiguous) return action;
  // Three different things. The product the photo request names must be identified and in stock (resolved here,
  // from the inventory and the model's role and evidence). A recorded or resolved selection is not needed for the photo:
  // an explicit request identifies its product without selecting it. Eligibility, the product image proof and the
  // media settings below still decide whether an image is authorised.
  // Only the state the CORE authorised for this turn. The unvalidated candidate state (generated.state) is never read here.
  const recordedSelection = String(payload.state?.product_id || '');
  const recordedProduct = semantic.conversation?.continues_previous_topic === true && recordedSelection
    && recordedSelection === String(payload.product?.id || '') ? inventory.find(item => item.id === recordedSelection) : null;
  const identifiedSubject = resolved.identified_product && referenceRoleOf(semantic.references, resolved.identified_product.id) !== 'none'
    ? resolved.identified_product : null;
  // A product named by the current message may differ from the previous focus ("e a outra? manda foto"): the
  // EXT re-authorises it here and returns it as the decision's authorized_product. Only the recorded focus
  // (no reference in this message) must match the product the CORE already had in focus.
  const selected = resolved.product || identifiedSubject || recordedProduct;
  if (!selected || !commercialEligibility(selected).eligible) return action;
  action.product_id = selected.id;
  action.status = 'not_authorized';
  if (controlBlocked || payload.lead?.ai_locked === true || payload.dialogue_plan?.human_requested === true) return action;
  if (![settings.sales?.whatsapp_catalog_photo_enabled, settings.sales?.vehicle_photos_enabled].some(value => value === true || value === 'true')) return action;
  const proof = selected.image_authorization;
  if (proof?.contract !== 'noria_product_images_v1' || proof.tenant_id !== payload.tenant_id
    || proof.product_id !== selected.id || !Array.isArray(proof.images)) return action;
  const registered = new Set([selected.image_url, ...(selected.image_urls || [])].filter(Boolean));
  action.urls = [...new Set(proof.images.filter(image => registered.has(image.url)
    && image.mime_type === 'image/jpeg' && /^[a-f0-9]{64}$/.test(image.sha256 || '')
    && typeof image.url === 'string' && image.url.startsWith(base + '/storage/v1/object/public/')).map(image => image.url))].slice(0, 3);
  if (action.urls.length) action.status = 'authorized';
  return action;
}

function commercialDecisionNeedsInventory(input = {}) {
  const semantic = input.semantic_intent && typeof input.semantic_intent === 'object'
    ? input.semantic_intent : (input.generated?.semantic_intent || {});
  const references = semantic.references && typeof semantic.references === 'object' ? semantic.references : {};
  const primary = String(semantic.primary_intent || '');
  // A product already in commercial focus must be re-authorised on every turn:
  // financing collection and lead temperature depend on its current price and
  // eligibility even when this turn's message does not mention the vehicle.
  const focusedProductId = String(input.generated?.product?.id || input.product?.id || input.state?.product_id || '').trim();
  return Boolean(focusedProductId)
    || (input.dialogue_plan?.requests || []).some(request => request.topic === 'photos')
    || semantic.catalog?.requested === true
    || ['catalog', 'price_question', 'product_details', 'availability', 'inventory_search'].includes(primary)
    || (Array.isArray(references.mentioned_product_ids) && references.mentioned_product_ids.length > 0)
    || references.selected_ordinal !== null && references.selected_ordinal !== undefined;
}

if (input.noria_phase === 'commercial_decision' || input.operation === 'commercial.decide') {
  const turn = input.turn && typeof input.turn === 'object' ? input.turn : {};
  const business = input.noria_business_context && typeof input.noria_business_context === 'object' ? input.noria_business_context : {};
  const identity = {
    tenant_id: String(input.tenant_id || ''), tenant_slug: expectedSlug, instance: String(input.instance || ''),
    remote_jid: String(input.remoteJid || ''), session_id: String(business.session_id || turn.boundary_id || ''),
    request_id: String(business.request_id || ''), turn_token: String(turn.token || ''),
  };
  const refuse = (code) => ({
    json: {
      ...input, noria_phase: 'finalize', commercial_decision: null,
      commercial_decision_status: 'error', commercial_decision_error: code, commercial_identity: identity
    }
  });
  // Version contract: a CORE built for another contract version is refused before any commercial decision is made.
  if (String(input.noria_contract_version || '') !== NORIA_GENESIS_CONTRACT_VERSION) return refuse('COMMERCIAL_CONTRACT_VERSION_MISMATCH');
  if (turn.claimed !== true || !identity.turn_token || identity.session_id !== String(turn.boundary_id || '')
    || !identity.request_id.endsWith(':' + identity.turn_token)) return refuse('COMMERCIAL_TURN_IDENTITY_MISMATCH');
  const inventoryRequired = commercialDecisionNeedsInventory(input);
  let authorisedInventory = [], inventoryStatus = inventoryRequired ? 'ok' : 'not_required';
  if (inventoryRequired) {
    try {
      authorisedInventory = await loadSupabaseInventory({
        tenantId: input.tenant_id, supabaseUrl: base, serviceRoleKey: key,
        includeImages: [settings.sales?.whatsapp_catalog_photo_enabled, settings.sales?.vehicle_photos_enabled].some(value => value === true || value === 'true'),
        httpRequest: this.helpers.httpRequest.bind(this.helpers), maxAgeHours: settings.sales?.inventory_max_age_hours,
      });
    } catch (error) {
      // A decision that depends on stock cannot fall back to CORE payload data.
      return refuse('COMMERCIAL_INVENTORY_UNAVAILABLE');
    }
  }
  const suppliedProduct = input.generated?.product || input.product || null;
  const suppliedProductId = String(suppliedProduct?.id || input.state?.product_id || '').trim();
  const authorisedProduct = inventoryRequired && suppliedProductId
    ? authorisedInventory.find(product => String(product.id) === suppliedProductId) || null
    : null;
  const inventoryFocus = inventoryRequired && suppliedProductId ? {
    product_id: suppliedProductId,
    eligible: Boolean(authorisedProduct && commercialEligibility(authorisedProduct).eligible),
    status: authorisedProduct?.status || 'unavailable',
  } : null;
  let decisionResult;
  try {
    // The EXT's own authorised snapshot always wins over CORE-supplied stock.
    decisionResult = await executeBusinessOperation('commercial.decide',
      {
        ...input, tenant_slug: expectedSlug, session_id: identity.session_id, request_id: identity.request_id,
        product: inventoryFocus?.eligible === false ? null : authorisedProduct,
        inventory: authorisedInventory, inventory_status: inventoryStatus, inventory_focus: inventoryFocus
      },
      { tenant_slug: expectedSlug, tenant_id: input.tenant_id, inventory: authorisedInventory });
  } catch (error) { return refuse('COMMERCIAL_DECISION_EXCEPTION'); }
  if (decisionResult?.status !== 'ok' || decisionResult.data?.contract !== 'noria_commercial_decision_v1') {
    return refuse(String(decisionResult?.error || 'COMMERCIAL_DECISION_INVALID').slice(0, 120));
  }
  return {
    json: {
      ...input, noria_phase: 'finalize', commercial_decision: { ...decisionResult.data, inventory_status: inventoryStatus },
      commercial_decision_status: 'ok', commercial_decision_error: null, commercial_identity: identity
    }
  };
}

// Bootstrap validates policy only. The stock read belongs to the second,
// post-claim dispatch and therefore sees the real grouped turn.
if (input.noria_dispatch_phase === 'bootstrap') {
  return {
    json: {
      ...input, noria_client_policy: policy,
      noria_business_context: {
        contract: 'noria_business_result_v1', tenant_slug: expectedSlug,
        phase: 'bootstrap', inventory: null, offerable_catalog: null, resolved_selection: null,
        auction: null, financing: null, catalog_filters: null, commercial_policy: commercialPolicy
      }
    }
  };
}

// A claimed but human-owned turn, or an empty claim, must continue through the
// same bounded graph without reading commercial systems or reopening the AI.
// The Core will make the final ownership/queue decision with this typed result.
if (input.noria_dispatch_skip) {
  const skippedDispatch = input.payload && typeof input.payload === 'object' ? input.payload : {};
  return {
    json: {
      ...input, noria_client_policy: policy,
      noria_business_context: {
        contract: 'noria_business_result_v1', tenant_slug: expectedSlug,
        phase: 'turn_skipped', skipped: String(input.noria_dispatch_skip),
        session_id: skippedDispatch.session_id || null, request_id: skippedDispatch.request_id || null,
        inventory: null, offerable_catalog: null, resolved_selection: null, auction: null, financing: null, catalog_filters: null, commercial_policy: commercialPolicy
      }
    }
  };
}

// Pre-evaluate commercial context for this turn if messages are present
let businessContext = {
  contract: 'noria_business_result_v1',
  tenant_slug: expectedSlug,
  status: 'ok',
  inventory: null,
  offerable_catalog: null,
  resolved_selection: null,
  auction: null,
  financing: null,
  catalog_filters: null,
  commercial_policy: commercialPolicy,
};

const turnMessages = Array.isArray(input.messages) ? input.messages : [];
const dispatch = input.operation === 'conversation.evaluate' && input.payload && typeof input.payload === 'object'
  ? input.payload : null;
if (dispatch && (dispatch.tenant_id !== input.tenant_id || dispatch.tenant_slug !== expectedSlug
  || !(String(dispatch.session_id || '') === 'initial' || /^[A-Za-z0-9_-]{8,200}$/.test(String(dispatch.session_id || '')))
  || !/^[A-Za-z0-9:_-]{8,240}$/.test(String(dispatch.request_id || '')))) {
  throw new Error('NORIA_BUSINESS_DISPATCH_INVALID');
}
// Preserve the authorized turn identity before the stock read or any other
// commercial dependency can fail. CORE uses this to reject only true staleness.
if (dispatch) {
  businessContext.operation = 'conversation.evaluate';
  businessContext.session_id = dispatch.session_id;
  businessContext.request_id = dispatch.request_id;
  businessContext.provenance = 'genesis_extension_turn_dispatch_v1';
}
const effectiveMessages = dispatch ? (Array.isArray(dispatch.turn?.grouped_messages) ? dispatch.turn.grouped_messages : []) : turnMessages;
const turnText = effectiveMessages.map(m => typeof m === 'string' ? m : (m?.text || '')).join(' ').trim();

// The stock is read from the tenant-scoped Supabase snapshot, synchronised separately.
try {
  const inventory = await loadSupabaseInventory({
    tenantId: input.tenant_id, supabaseUrl: base, serviceRoleKey: key,
    includeImages: [settings.sales?.whatsapp_catalog_photo_enabled, settings.sales?.vehicle_photos_enabled].some(value => value === true || value === 'true'),
    httpRequest: this.helpers.httpRequest.bind(this.helpers), maxAgeHours: settings.sales?.inventory_max_age_hours,
  });
  const offerable = filterOfferableCatalog(inventory, 'all');
  businessContext.inventory = inventory;
  businessContext.offerable_catalog = offerable;
  businessContext.catalog_filters = {
    all: offerable,
    cars: filterOfferableCatalog(inventory, 'cars'),
    motorcycles: filterOfferableCatalog(inventory, 'motorcycles'),
  };

  if (turnText) {
    const turnSemantic = dispatch?.semantic_intent || input.semantic_intent || input.payload?.semantic_intent;
    businessContext.resolved_selection = resolveSelection(turnSemantic, inventory, dispatch?.catalog_context || input.catalog_context);
    // A numeric choice is resolved against the list that was actually sent,
    // but price/availability must always come from the freshly authorised
    // inventory.  Keep the stable displayed id; never reinterpret "6" using
    // the current stock ordering.
    const selectedId = businessContext.resolved_selection?.product?.id;
    const currentProduct = selectedId ? inventory.find(item => item.id === selectedId) : null;
    if (currentProduct) {
      businessContext.resolved_selection = {
        ...businessContext.resolved_selection,
        product: currentProduct,
        current_product: currentProduct,
        current_status: currentProduct.status,
        changed_since_catalog: currentProduct.offerable !== true,
      };
    } else if (selectedId) {
      businessContext.resolved_selection = {
        ...businessContext.resolved_selection,
        product: null,
        unavailable: true,
        reason: 'CATALOG_PRODUCT_NO_LONGER_AUTHORIZED',
      };
    }
    // commercial_state is read by the Core from the tenant's persisted
    // lead. Resolve its product id again against current authorised stock;
    // never use the stored product object as commercial evidence.
    const persistedProductId = String(dispatch?.commercial_state?.state?.product_id
      || dispatch?.commercial_state?.product?.id || '');
    const persistedProduct = persistedProductId
      ? inventory.find(item => item.id === persistedProductId) || null : null;
    const unresolvedSelection = businessContext.resolved_selection?.ambiguous === true
      || businessContext.resolved_selection?.invalid === true
      || businessContext.resolved_selection?.unavailable === true;
    const selectedNow = businessContext.resolved_selection?.product || null;
    const selectedNotOfferable = selectedNow && (selectedNow.offerable !== true
      || businessContext.resolved_selection?.commercial_eligible === false);
    const persistedNotOfferable = !selectedNow && persistedProduct && persistedProduct.offerable !== true;
    // A previously selected SKU that disappeared from the authorised snapshot
    // is no longer a resolvable product, not a fresh conversation without focus.
    const persistedMissing = !selectedNow && !!persistedProductId && !persistedProduct;
    const unavailableSelection = Boolean(selectedNotOfferable || persistedNotOfferable || persistedMissing);
    const semanticRequestsCatalog = Boolean(turnSemantic?.valid === true && (
      turnSemantic.catalog?.requested === true ||
      turnSemantic.primary_intent === 'inventory_search' ||
      turnSemantic.conversation?.changes_preference === true
    ));
    const effectiveProduct = unresolvedSelection || unavailableSelection || (!selectedNow && semanticRequestsCatalog)
      ? null
      : (selectedNow || persistedProduct);
    // Facts for Gemini are keyed to the authoritative inventory row, never
    // to a stale lead/product object. No customer-vehicle details live here.
    businessContext.conversation_facts = {
      contract: 'noria_genesis_conversation_facts_v1',
      selection_status: unresolvedSelection ? 'unresolved'
        : unavailableSelection ? 'unavailable'
          : effectiveProduct ? 'resolved' : 'none',
      selection_source: unresolvedSelection ? 'ambiguous_or_invalid'
        : unavailableSelection ? 'no_longer_offerable'
          : selectedNow ? 'current_turn' : persistedProduct ? 'persisted_lead' : 'none',
      selected_product: effectiveProduct ? {
        id: effectiveProduct.id, name: effectiveProduct.name,
        brand: effectiveProduct.brand, model: effectiveProduct.model,
        year: effectiveProduct.year, category: effectiveProduct.category,
        color: effectiveProduct.color || null, km: effectiveProduct.km ?? null,
        fuel: effectiveProduct.fuel || null,
        observations: effectiveProduct.observations || null,
        price_cents: effectiveProduct.price_cents ?? null,
        price_source: effectiveProduct.price_source,
        status: effectiveProduct.status,
        availability_verified: effectiveProduct.availability_verified === true,
        source_observed_at: effectiveProduct.source_observed_at || null,
      } : null,
    };
    businessContext.auction = evaluateAuctionHandoff(turnText, dispatch?.commercial_state?.state || input.conversation_state, inventory, effectiveProduct, turnSemantic);
    businessContext.financing = { active: isFinancingQuestion(turnSemantic), reply: null };
    if (dispatch && turnSemantic?.valid === true) {
      businessContext.operations = {};
      businessContext.operations['vehicle.trade_in'] = await executeBusinessOperation('vehicle.trade_in', {
        tenant_slug: expectedSlug, messages: effectiveMessages, state: dispatch.commercial_state?.state || {},
        semantic_intent: turnSemantic,
      });
    }
  }
} catch (err) {
  const rawCode = String(err?.message || 'INVENTORY_SNAPSHOT_UNAVAILABLE');
  const authFailure = /CREDENTIAL|AUTH|401|403|TOKEN|REFRESH/i.test(rawCode);
  businessContext.status = 'error';
  businessContext.error = {
    code: authFailure ? 'INVENTORY_SNAPSHOT_AUTH_UNAVAILABLE' : 'INVENTORY_SNAPSHOT_UNAVAILABLE',
    retryable: authFailure || /TIMEOUT|HTTP|NETWORK|ECONN|FETCH/i.test(rawCode),
    message: 'Não foi possível consultar o estoque no momento',
    detail: rawCode.slice(0, 200),
  };
}

return {
  json: {
    ...input,
    noria_client_policy: policy,
    noria_business_context: businessContext,
  }
};

