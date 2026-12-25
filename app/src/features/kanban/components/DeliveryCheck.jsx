import React from 'react';
import { AlertTriangle } from 'lucide-react';

// Entrega não comprovada no WhatsApp: a equipe confere na conversa e responde. Nunca reenvia.
export function DeliveryCheck({ disabled, onResolve }) {
  const resolve = (event, resolution) => {
    event.stopPropagation();
    onResolve(resolution);
  };
  return (
    <>
      <span className="appointment-request-alert"><AlertTriangle size={12} /> Veja no WhatsApp se a mensagem chegou</span>
      <div className="appointment-request-buttons">
        <button type="button" className="confirm-signal-button" disabled={disabled} onClick={(event) => resolve(event, 'delivered')}>Chegou</button>
        <button type="button" className="appointment-request-secondary" disabled={disabled} onClick={(event) => resolve(event, 'not_delivered')}>Não chegou</button>
      </div>
    </>
  );
}
