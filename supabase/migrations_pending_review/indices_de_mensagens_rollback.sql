-- PROPOSTA, NÃO APLICADA. Desfaz indices_de_mensagens.sql: voltam os dois índices como estavam em 25/12/2026.
begin;
set local lock_timeout = '5s';

create unique index channel_events_external_message_unique_v2 on public.channel_events
  (tenant_slug, channel_type, external_conversation_id, external_message_id) where external_message_id is not null;
create index channel_events_conversation_created_idx on public.channel_events
  (tenant_slug, channel_type, external_conversation_id, created_at);
drop index public.channel_events_external_message_unique_v3;

commit;
