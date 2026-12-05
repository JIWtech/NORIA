-- Rollback de 08_mensagens_agendamento.sql (ARTE BRONZE): tira a chave settings.appointment_messages.
-- Sem a chave, nenhuma mensagem de agendamento sai para o tenant, mesmo ligada. O que já foi enviado continua em
-- channel_events e no livro appointment_message_jobs. Reaplicável.

begin;

update public.tenant_settings
set settings = settings - 'appointment_messages', updated_at = now()
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  and settings ? 'appointment_messages';

commit;
