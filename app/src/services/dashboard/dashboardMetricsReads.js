// Números do Dashboard por período. O painel só carrega os eventos mais recentes, que não bastam para 7, 14 ou 30 dias;
// a função dashboard_period_metrics do banco conta o período inteiro e confere se quem pede é membro da empresa.
export async function loadDashboardPeriodMetrics(client, {
  tenantSlug, since = null, timeZone = 'America/Sao_Paulo', bucket = 'day',
} = {}) {
  if (!client) throw new Error('Supabase nao configurado');
  const slug = String(tenantSlug || '').trim();
  if (!slug) throw new Error('Tenant ativo nao informado');
  const { data, error } = await client.rpc('dashboard_period_metrics', {
    p_tenant_slug: slug,
    p_since: since ? since.toISOString() : null,
    p_time_zone: timeZone,
    p_bucket: bucket,
  });
  if (error) throw error;
  return data;
}
