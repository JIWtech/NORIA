-- APLICADO no NORIA-prod em 04/12/2026, com autorização do responsável.
-- Rollback: 10_group_booking_rollback.sql.
--
-- Pedido para mais de uma pessoa (caso real de 04/12: "Teria duas vagas pra hoje? Bronze premium" caía na contingência).
-- Origem da regra: questionário 4.2.7 (grupos com nomes e sinais individuais) e primeira versão da proposta 08.
-- A EXT Núbia v2 lê business_facts.group_booking:
--   mode one_at_a_time + policy -> fato policy.group_booking e agendamento de uma pessoa por vez;
--   sem a chave -> a equipe organiza (GROUP_BOOKING_REQUIRES_TEAM).
-- Pendência aberta: D17 do plano mestre (conflito 4.2.6 x 4.2.7). Este texto assume que grupos são permitidos.
begin;

update public.tenant_settings s
set settings = jsonb_set(s.settings, '{business_facts,group_booking}', jsonb_build_object(
  'mode', 'one_at_a_time',
  'policy', 'Cliente e amiga podem agendar juntas quando as duas fizerem procedimento: cada uma tem o seu agendamento, o seu horário e o seu sinal de 50%, e o agendamento é feito uma pessoa por vez.'
), true)
from public.tenants t
where t.id = s.tenant_id and t.slug = 'clinica_nubia_oficial'
  and jsonb_typeof(s.settings->'business_facts') = 'object'
  and not (s.settings->'business_facts' ? 'group_booking');

commit;
