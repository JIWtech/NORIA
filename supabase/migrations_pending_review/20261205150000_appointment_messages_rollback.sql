-- Rollback de 20261205150000_appointment_messages.sql (mensagens automáticas de agendamento).
-- Antes de rodar: desligue as mensagens (settings.appointment_messages.<tipo>.enabled = false) e despublique o nó
-- "Processar Mensagens de Agendamento" do roteador, senão o despachante passa a falhar a cada minuto.
-- Apaga o livro de envios: o histórico de mensagens enviadas continua em channel_events. Reaplicável.

begin;

drop function if exists public.magia_release_appointment_message(uuid, uuid);
drop function if exists public.magia_finish_appointment_message(uuid, uuid, text, uuid, text);
drop function if exists public.magia_retry_appointment_message(uuid, uuid, text);
drop function if exists public.magia_check_appointment_message(uuid, uuid);
drop function if exists public.magia_claim_appointment_messages(integer);
drop function if exists public.magia_appointment_message_context(uuid, text, jsonb, integer);
drop function if exists public.magia_appointment_message_blocker(text, jsonb, text, public.appointments, timestamptz);
drop function if exists public.magia_appointment_message_minutes(jsonb, integer);
drop function if exists public.magia_quiet_hours_active(jsonb, text, timestamptz);
drop table if exists public.appointment_message_jobs;

commit;

notify pgrst, 'reload schema';
