-- Rollback de 10_group_booking.sql: remove business_facts.group_booking da NB Bronze.
-- Sem a chave, a EXT Núbia v2 volta a mandar pedidos para mais de uma pessoa à equipe (GROUP_BOOKING_REQUIRES_TEAM).
begin;

update public.tenant_settings s
set settings = s.settings #- '{business_facts,group_booking}'
from public.tenants t
where t.id = s.tenant_id and t.slug = 'clinica_nubia_oficial'
  and s.settings->'business_facts' ? 'group_booking';

commit;
