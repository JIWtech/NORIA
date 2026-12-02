import React from 'react';
import { requestWhatsAppConnection } from '../../../services/integration.js';
import { WhatsAppConnectionCard } from './WhatsAppConnectionCard';

// Aba Integrações: conexões da empresa com serviços externos. Por enquanto, só o WhatsApp.
export function IntegrationsPage({ tenantSlug }) {
  return (
    <section className="integrations-page">
      <header className="integrations-header">
        <h1>Integrações</h1>
        <p>Conecte os canais de atendimento da sua empresa.</p>
      </header>
      <div className="integrations-grid">
        <WhatsAppConnectionCard tenantSlug={tenantSlug} send={requestWhatsAppConnection} />
      </div>
    </section>
  );
}
