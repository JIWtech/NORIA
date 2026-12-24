// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Catálogo de serviços do tenant: preço formatado e contexto do
// catálogo para o modelo. Usa encodeFilter e supabaseGet.
function formatCatalogPrice(item = {}) {
  if (item.price === null || item.price === undefined || item.price === '') {
    return 'preço sob consulta';
  }

  const numeric = Number(item.price);

  if (!Number.isFinite(numeric)) {
    return String(item.price);
  }

  return 'R$ ' + numeric.toFixed(2).replace('.', ',');
}

function catalogRowsToContext(rows = []) {
  return rows.map((item, index) => {
    const price =
      item.price === null || item.price === undefined
        ? 'preco sob consulta'
        : 'R$ ' + Number(item.price).toFixed(2).replace('.', ',');

    const unit = item.billing_unit
      ? ' Unidade: ' + item.billing_unit + '.'
      : '';

    const notes = item.notes
      ? ' Observacoes: ' + item.notes + '.'
      : '';

    return `${index + 1}. ${item.name || 'Item'} (${item.category || 'geral'}): ${item.description || 'sem descricao'}. Valor: ${price}.${unit}${notes}`;
  }).join('\n');
}

async function loadCatalogContext(context) {
  // Small service catalogs must also be present for follow-ups like "e o valor?".
  const rows = await supabaseGet('/rest/v1/tenant_service_catalog?select=external_id,category,name,description,price,billing_unit,estimated_hours,notes,active'
    + '&tenant_id=eq.' + encodeFilter(context.tenant.id) + '&active=eq.true&order=category.asc,name.asc&limit=101');
  if (!Array.isArray(rows)) throw new Error('Invalid service catalog');
  const matches = rows.slice(0, 100);
  return {
    matches, context: catalogRowsToContext(matches), mode: 'tenant_active_catalog',
    isComplete: rows.length <= 100, validation: { valid: true }, error: ''
  };
}
