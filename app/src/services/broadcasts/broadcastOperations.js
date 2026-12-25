import { computeIdempotencyKey, RECIPIENT_STATUS } from './broadcastStateMachine.js';

// O painel cria, enfileira, controla e reconcilia campanhas. Reservar, enviar, gravar o resultado e recuperar envios
// presos é só do servidor (n8n/code/broadcast_campaign_worker.js e as funções broadcast_* do banco).
export function createBroadcastOperations({ getClient, loadTenant, currentUserId, getTenantSlug }) {
  async function tenantId() {
    const slug = getTenantSlug?.();
    if (!slug) throw new Error('Tenant ativo nao informado');
    const tenant = await loadTenant(slug);
    if (!tenant?.id) throw new Error('Tenant nao encontrado');
    return tenant.id;
  }

  async function authorizeRpc(supabase, table, id, tenant) {
    const { data, error } = await supabase.from(table).select('id').eq('id', id).eq('tenant_id', tenant).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Registro nao encontrado no tenant ativo');
  }

  async function upsertBroadcastContacts(activeTenantSlug, contacts) {
    const supabase = getClient();
    if (!supabase) throw new Error('Supabase nao configurado');
    if (!String(activeTenantSlug || '').trim()) throw new Error('Tenant ativo nao informado');
    const tenant = await loadTenant(activeTenantSlug);
    if (!tenant) throw new Error('Tenant nao encontrado');
    const clean = contacts
      .map((contact) => ({
        tenant_id: tenant.id,
        name: contact.name || 'Contato',
        channel_type: contact.channelType || contact.channel_type || 'telegram',
        external_conversation_id: String(contact.externalConversationId || contact.external_conversation_id || '').trim(),
        phone: contact.phone || null,
        email: contact.email || null,
        source: contact.source || 'manual',
        tags: contact.tags || [],
        metadata: contact.metadata || {},
      }))
      .filter((contact) => contact.external_conversation_id);
    if (!clean.length) return [];
    const { data, error } = await supabase
      .from('broadcast_contacts')
      .upsert(clean, { onConflict: 'tenant_id,channel_type,external_conversation_id' })
      .select('*');
    if (error) throw error;
    return data || [];
  }

  async function createBroadcastCampaign(activeTenantSlug, campaign, recipients) {
    const supabase = getClient();
    if (!supabase) throw new Error('Supabase nao configurado');
    if (!String(activeTenantSlug || '').trim()) throw new Error('Tenant ativo nao informado');
    const tenant = await loadTenant(activeTenantSlug);
    if (!tenant) throw new Error('Tenant nao encontrado');
    // Contato sem identificador sai antes de gravar: não entra no total nem deixa a campanha criada pela metade.
    const reachable = recipients
      .map((recipient) => ({ recipient, externalId: String(recipient.external_conversation_id || recipient.externalConversationId || '').trim() }))
      .filter(({ externalId }) => externalId);
    const userId = await currentUserId();
    const { data: campaignRow, error: campaignError } = await supabase
      .from('broadcast_campaigns')
      .insert({
        tenant_id: tenant.id,
        name: campaign.name,
        channel_type: campaign.channelType || 'telegram',
        message_text: campaign.messageText || campaign.message_template || '',
        status: campaign.status || 'queued',
        total_recipients: reachable.length,
        unknown_count: 0,
        created_by: userId,
      })
      .select('*')
      .single();
    if (campaignError) throw campaignError;

    const campaignId = campaignRow.id;
    const recipientRows = reachable.map(({ recipient, externalId }) => ({
      tenant_id: tenant.id,
      campaign_id: campaignId,
      contact_id: recipient.id || null,
      channel_type: recipient.channel_type || recipient.channelType || campaign.channelType || 'telegram',
      external_conversation_id: externalId,
      contact_name: recipient.name || recipient.contact_name || 'Contato',
      status: RECIPIENT_STATUS.QUEUED,
      idempotency_key: computeIdempotencyKey(campaignId, externalId),
      attempt_count: 0,
    }));

    if (recipientRows.length) {
      const { error: recipientsError } = await supabase
        .from('broadcast_campaign_recipients')
        .insert(recipientRows);
      if (recipientsError) throw recipientsError;
    }

    return campaignRow;
  }

  async function updateBroadcastCampaign(campaignId, patch) {
    const supabase = getClient();
    if (!supabase) throw new Error('Supabase nao configurado');
    const tenant = await tenantId();
    if (patch?.tenant_id !== undefined && patch.tenant_id !== tenant) throw new Error('Tenant invalido no payload');
    const { data, error } = await supabase
      .from('broadcast_campaigns')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', campaignId)
      .eq('tenant_id', tenant)
      .select('*')
      .single();
    if (error) throw error;
    return data;
  }

  async function getBroadcastCampaignRecipients(campaignId) {
    const supabase = getClient();
    if (!supabase) return [];
    const tenant = await tenantId();
    const { data, error } = await supabase
      .from('broadcast_campaign_recipients')
      .select('*')
      .eq('campaign_id', campaignId)
      .eq('tenant_id', tenant);
    if (error) throw error;
    return data || [];
  }

  // O envio é do servidor (n8n), que respeita a cadência de proteção do número. O painel só enfileira.
  async function enqueueBroadcastCampaign(campaignId, { scheduledAt = null, consentConfirmed = false } = {}) {
    if (consentConfirmed !== true) throw new Error('Confirme o consentimento dos contatos antes de enfileirar o disparo.');
    const supabase = getClient();
    if (!supabase || typeof supabase.rpc !== 'function') throw new Error('Supabase nao configurado');
    const tenant = await tenantId();
    await authorizeRpc(supabase, 'broadcast_campaigns', campaignId, tenant);
    const { data, error } = await supabase.rpc('broadcast_enqueue_campaign', {
      p_campaign_id: campaignId, p_scheduled_at: scheduledAt, p_consent_confirmed: true,
    });
    if (error) throw error;
    return data;
  }

  const CONTROL_ACTIONS = new Set(['pause', 'resume', 'cancel']);
  async function controlBroadcastCampaign(campaignId, action) {
    if (!CONTROL_ACTIONS.has(action)) throw new Error('Acao de campanha invalida');
    const supabase = getClient();
    if (!supabase || typeof supabase.rpc !== 'function') throw new Error('Supabase nao configurado');
    const tenant = await tenantId();
    await authorizeRpc(supabase, 'broadcast_campaigns', campaignId, tenant);
    const { data, error } = await supabase.rpc('broadcast_control_campaign', { p_campaign_id: campaignId, p_action: action });
    if (error) throw error;
    return data;
  }

  /**
   * Reconcilia destinatário em estado incerto ('unknown').
   */
  async function reconcileUnknownRecipient(campaignId, recipientId, targetStatus, notes = '') {
    const supabase = getClient();
    if (!supabase) throw new Error('Supabase nao configurado');

    if (![RECIPIENT_STATUS.SENT, RECIPIENT_STATUS.FAILED, RECIPIENT_STATUS.CANCELLED].includes(targetStatus)) {
      throw new Error(`Status de reconciliação inválido: ${targetStatus}`);
    }

    const tenant = await tenantId();
    const patch = {
      status: targetStatus,
      error: notes ? `Reconciliado manualmente: ${notes}` : 'Reconciliado manualmente pelo operador',
      lease_token: null,
      locked_until: null,
    };
    if (targetStatus === RECIPIENT_STATUS.SENT) {
      patch.sent_at = new Date().toISOString();
    }

    const { error } = await supabase
      .from('broadcast_campaign_recipients')
      .update(patch)
      .eq('id', recipientId)
      .eq('tenant_id', tenant)
      .eq('campaign_id', campaignId)
      .eq('status', RECIPIENT_STATUS.UNKNOWN);

    if (error) throw error;
    return { ok: true, recipientId, targetStatus };
  }

  return {
    upsertBroadcastContacts,
    createBroadcastCampaign,
    updateBroadcastCampaign,
    getBroadcastCampaignRecipients,
    enqueueBroadcastCampaign,
    controlBroadcastCampaign,
    reconcileUnknownRecipient,
  };
}
