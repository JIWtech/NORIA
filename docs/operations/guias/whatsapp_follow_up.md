# Follow-ups no WhatsApp

O despachante de follow-ups faz parte do CORE compartilhado. Consulte os [exports atuais](../../../n8n/workflows/) e a [implementação](../../../n8n/code/whatsapp_follow_up_dispatch.js).

## Configuração e diagnóstico

- Confira a política aprovada no Supabase para o tenant e canal. Intervalos, habilitação e condições de envio dependem dessa política.
- Acompanhe a criação, elegibilidade, envio ou cancelamento do job. Cruze o histórico da conversa com estados de atendimento humano, agendamento e encerramento.
- Horário de silêncio: `settings.follow_up_quiet_hours`, padrão das 21h às 6h no fuso do tenant. Vale também para os disparos em massa, que continuam sozinhos quando a janela acaba.
- Falha passageira antes do envio (cota, limite do provedor, rede) volta para a fila em 15, 30, 60 e 120 minutos; a quinta tentativa encerra o job como falha. O motivo fica em `error`, com o prefixo `retry:`.
- Investigue entregas incertas antes de reprocessar. Valide idempotência e escopo entre tenants.
- Use a [suíte de follow-up da Gênesis](../../../scripts/test_sales_follow_up.cjs) quando o cenário envolver vendas. Para publicação, siga o [checklist do NORIA](production_deploy_checklist.md).
