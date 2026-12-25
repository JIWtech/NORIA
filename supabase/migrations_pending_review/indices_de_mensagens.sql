-- PROPOSTA, NÃO APLICADA. Banco lido em 25/12/2026 (90.559 linhas em channel_events). Desfazer: indices_de_mensagens_rollback.sql.
-- 1. Buscar uma mensagem pelo id do WhatsApp (n8n/code/whatsapp_capture_manual_reply.js) é a consulta mais cara do banco: o id é
--    a última coluna do índice único, então o banco percorre o índice inteiro (237 ms em média, 4.070 chamadas). A mesma regra
--    de unicidade, com o id na frente, acha a mensagem direto.
--    As gravações usam "on conflict do nothing" sem citar colunas nem o nome do índice: a ordem das colunas não muda nada nelas.
-- 2. Sai channel_events_conversation_created_idx (12 MB, nunca usado): channel_events_conversation_latest_idx tem as mesmas
--    colunas e o banco o lê nos dois sentidos.
-- Durante a criação, gravações em channel_events esperam. lock_timeout: se a tabela estiver ocupada, aborta sem mudar nada.
-- Aplicar fora do horário de movimento.
begin;
set local lock_timeout = '5s';

create unique index channel_events_external_message_unique_v3 on public.channel_events
  (external_message_id, external_conversation_id, tenant_slug, channel_type) where external_message_id is not null;
drop index public.channel_events_external_message_unique_v2;
drop index public.channel_events_conversation_created_idx;

commit;
