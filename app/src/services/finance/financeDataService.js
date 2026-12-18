// Acesso do painel ao módulo Financeiro. O banco confere tudo (módulo ligado e papel de dono ou gerente); aqui só se
// escondem o menu e a tela de quem não teria acesso, para não poluir o painel dos outros clientes.

export const FINANCE_MODULE = 'finance';
export const FINANCE_ROLES = new Set(['owner', 'admin', 'manager']);

export function canSeeFinance(membershipRole, modules) {
  return FINANCE_ROLES.has(String(membershipRole || '').toLowerCase()) && modules instanceof Set && modules.has(FINANCE_MODULE);
}

export function financeErrorMessage(error) {
  const text = String(error?.message || error || '');
  if (/FINANCE_FORBIDDEN|row-level security|permission denied/i.test(text)) return 'Você não tem acesso ao Financeiro desta empresa.';
  if (/FINANCE_INVALID_PERIOD/i.test(text)) return 'Período inválido. Escolha um intervalo de até 400 dias.';
  if (/check constraint/i.test(text)) return 'Algum valor está fora da faixa permitida. Confira os campos e tente de novo.';
  if (/duplicate key/i.test(text)) return 'Já existe um preço cadastrado para esse serviço.';
  return 'Não foi possível carregar o Financeiro agora. Tente de novo em instantes.';
}

const requireClient = client => {
  if (!client) throw new Error('Supabase não configurado');
  return client;
};
const requireTenant = tenantId => {
  if (!/^[0-9a-f-]{36}$/i.test(String(tenantId || ''))) throw new Error('Empresa não identificada');
  return tenantId;
};

// Módulos ligados para a empresa (só leitura no painel). Falha de leitura esconde o módulo, nunca o mostra.
export async function loadTenantModules(client, tenantId) {
  if (!client || !tenantId) return new Set();
  const { data, error } = await client.from('tenant_modules').select('module_key, enabled').eq('tenant_id', tenantId);
  if (error) return new Set();
  return new Set((data || []).filter(row => row.enabled === true).map(row => row.module_key));
}

export async function loadFinanceReport(client, tenantId, from, to) {
  const { data, error } = await requireClient(client).rpc('finance_report', { p_tenant_id: requireTenant(tenantId), p_from: from, p_to: to });
  if (error) throw error;
  return data;
}

const SETTINGS_FIELDS = ['average_ticket_cents', 'attendance_rate', 'sale_conversion_rate', 'monthly_goal_cents',
  'human_monthly_cost_cents', 'human_hours_per_day', 'human_minutes_per_reply', 'follow_up_window_days'];

export async function saveFinanceSettings(client, tenantId, values) {
  const row = { tenant_id: requireTenant(tenantId) };
  for (const field of SETTINGS_FIELDS) if (field in values) row[field] = values[field];
  const { error } = await requireClient(client).from('tenant_finance_settings').upsert(row, { onConflict: 'tenant_id' });
  if (error) throw error;
}

export async function listServicePrices(client, tenantId) {
  const { data, error } = await requireClient(client).from('tenant_finance_service_prices')
    .select('id, service_name, price_cents, updated_at').eq('tenant_id', requireTenant(tenantId)).order('service_name');
  if (error) throw error;
  return data || [];
}

export async function saveServicePrice(client, tenantId, { id, serviceName, priceCents }) {
  const name = String(serviceName || '').trim();
  if (!name) throw new Error('Informe o nome do serviço');
  if (!Number.isSafeInteger(priceCents) || priceCents < 0) throw new Error('Informe um preço válido');
  const supabase = requireClient(client);
  const query = id
    ? supabase.from('tenant_finance_service_prices').update({ service_name: name, price_cents: priceCents })
      .eq('id', id).eq('tenant_id', requireTenant(tenantId))
    : supabase.from('tenant_finance_service_prices').insert({ tenant_id: requireTenant(tenantId), service_name: name, price_cents: priceCents });
  const { error } = await query;
  if (error) throw error;
}

export async function deleteServicePrice(client, tenantId, id) {
  const { error } = await requireClient(client).from('tenant_finance_service_prices').delete()
    .eq('id', id).eq('tenant_id', requireTenant(tenantId));
  if (error) throw error;
}

// "R$ 1.234,56", "1234,5", "1.234" → centavos. Vazio → null. Texto inválido → NaN.
export function parseMoneyInput(text) {
  const raw = String(text ?? '').replace(/[R$\s]/g, '');
  if (!raw) return null;
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(raw)) return NaN;
  const normalized = /,/.test(raw) || /^\d{1,3}(\.\d{3})+$/.test(raw) ? raw.replace(/\./g, '').replace(',', '.') : raw;
  return Math.round(Number(normalized) * 100);
}

export function formatMoneyInput(cents) {
  if (cents === null || cents === undefined || cents === '') return '';
  return (Number(cents) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
