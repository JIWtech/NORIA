-- RHARO: onboarding como clone da configuração do I&C Salon (tenant ic_salon).
-- Copia só configuração: tenant, tenant_settings (prompt incluso), kanban, canal, catálogo de serviços,
-- equipe, política de retry, operador de revisão, vínculo do usuário do painel e fonte de ingresso.
-- Não copia dados de operação (contatos, conversas, agendamentos).
--
-- Diferenças em relação ao Salon (definidas pelo Shtorache em 2026-12-02):
--   nome        "I&C Salon" → "Rharo", ic_salon → rharo, instância ic_saloon → testes
--   endereço    Av. Brás de Pina, 2642, Sala 201, Vista Alegre (sem ponto de referência)
--   equipe      Rômulo, Geovanna e Beatriz; no catálogo: Ítalo→Rômulo, Rose→Geovanna, César e Elisa→Beatriz
--   pagamento   chave Pix e titular do Salon removidos (pagamento segue desligado); conferente do sinal: Rômulo
-- Horários, serviços, preços e regras ficam idênticos aos do Salon.
-- Ficam de fora os backups de prompt do Salon (system_prompt_v11..v16_backup e salon_v17_rollback).
--
-- O tenant nasce DESLIGADO (ai_enabled=false, whatsapp_processing_mode='disabled', ingresso enabled=false).
--
-- IDs pré-atribuídos (precisam bater com o env do noria-ingress-rharo):
--   tenant  b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3
--   ingress f46a15ba-1c01-4ac1-a125-cf016799395d
-- Pré-requisitos no Supabase Auth (ambos já criados):
--   usuário do painel      b5dd7800-fc74-4ef6-b03f-67d623c844e8 (rharo_noria@gmail.com)
--   principal do ingresso  c64e29f5-0b71-423d-b3fb-b4d2ba527ea8
--                          (noria.ingress.rharo.b83a356a-c2a7-44e0-b720-7ced778e8e5b@example.invalid)
-- Rollback: 01_onboarding_rollback.sql.
--
-- Aviso de 24/12/2026: registro do que foi aplicado em 02/12; não recria o Rharo de hoje. O prompt, o horário e a equipe
-- mudaram depois, e a conferência final barra os backups que o I&C Salon ganhou desde então. business_hours sai do I&C
-- Salon, e a coluna vence settings.business_hours no motor: ao usar de modelo, grave o horário do salão novo nos dois.

begin;

do $$
begin
  if not exists (select 1 from public.tenants where slug = 'ic_salon') then
    raise exception 'RHARO_SOURCE_TENANT_MISSING';
  end if;
  if exists (select 1 from public.tenants where slug = 'rharo' or id = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3') then
    raise exception 'RHARO_ALREADY_EXISTS';
  end if;
  if not exists (select 1 from auth.users where id = 'b5dd7800-fc74-4ef6-b03f-67d623c844e8') then
    raise exception 'RHARO_PANEL_USER_MISSING';
  end if;
  if not exists (select 1 from auth.users where id = 'c64e29f5-0b71-423d-b3fb-b4d2ba527ea8') then
    raise exception 'RHARO_INGRESS_PRINCIPAL_MISSING';
  end if;
end $$;

-- Tenant
insert into public.tenants (id, slug, name, industry, plan, status)
select 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', 'rharo', 'Rharo', industry, plan, 'active'
from public.tenants where slug = 'ic_salon';

-- Configurações e prompt
with src as (
  select s.timezone, s.business_hours, s.fallback_message, s.handoff_message,
         replace(replace(
           (s.settings
              - 'system_prompt_v11_backup' - 'system_prompt_v12_backup' - 'system_prompt_v13_backup'
              - 'system_prompt_v14_backup' - 'system_prompt_v15_backup' - 'system_prompt_v16_backup'
              - 'salon_v17_rollback')::text,
           'I&C Salon', 'Rharo'), 'ic_salon', 'rharo')::jsonb as st
  from public.tenant_settings s
  join public.tenants t on t.id = s.tenant_id
  where t.slug = 'ic_salon'
)
insert into public.tenant_settings (tenant_id, timezone, business_hours, fallback_message, handoff_message, settings)
select
  'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3',
  timezone, business_hours, fallback_message, handoff_message,
  st
    || jsonb_build_object(
         'ai_enabled', false,
         'whatsapp_processing_mode', 'disabled',
         'onboarding_status', 'pending',
         'onboarding_created_at', now(),
         'system_prompt',
           replace(replace(replace(st->>'system_prompt',
             'no Cidade Jardim', 'em Vista Alegre'),
             'Av. das Acácias, 207, Loja 4, Cidade Jardim, em frente à praça de esportes, ao lado da açaiteria Jardins.',
             'Av. Brás de Pina, 2642, Sala 201, Vista Alegre.'),
             'Equipe: César, Ítalo, Rose e Elisa.', 'Equipe: Rômulo, Geovanna e Beatriz.'),
         'business_facts',
           ((st->'business_facts') - 'reference')
             || jsonb_build_object(
                  'address', 'Av. Brás de Pina, 2642, Sala 201, Vista Alegre',
                  'professionals', jsonb_build_array('Rômulo', 'Geovanna', 'Beatriz')),
         'payment',
           (st->'payment') || jsonb_build_object('pix_key', '', 'pix_holder', '', 'deposit_verifier', 'Rômulo'),
         'noria_client_policy',
           (st->'noria_client_policy')
             || jsonb_build_object('tenant_id', 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', 'tenant_slug', 'rharo'))
from src;

-- Usuário do painel
insert into public.tenant_members (tenant_id, user_id, email, role, status)
select 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', u.id, u.email, 'owner', 'active'
from auth.users u where u.id = 'b5dd7800-fc74-4ef6-b03f-67d623c844e8';

-- Canal WhatsApp (instância Evolution "testes")
insert into public.channels (tenant_id, type, name, external_id, status, credentials_ref, config)
select 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', c.type, 'WhatsApp - Rharo', 'testes', c.status, c.credentials_ref,
       jsonb_build_object('phone', '5521966614251', 'instance_name', 'testes')
from public.channels c
join public.tenants t on t.id = c.tenant_id
where t.slug = 'ic_salon' and c.type = 'whatsapp';

-- Kanban (quadro + colunas na mesma ordem, com as mesmas chaves e apresentação)
with src_board as (
  select b.* from public.kanban_boards b
  join public.tenants t on t.id = b.tenant_id
  where t.slug = 'ic_salon' and b.is_default
), new_board as (
  insert into public.kanban_boards (tenant_id, name, is_default, settings)
  select 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', name, true, settings from src_board
  returning id
)
insert into public.kanban_columns (
  tenant_id, board_id, name, position, automation_key, icon, tone, owner_role, short_label, description)
select 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', nb.id, c.name, c.position, c.automation_key,
       c.icon, c.tone, c.owner_role, c.short_label, c.description
from public.kanban_columns c
join src_board sb on sb.id = c.board_id
cross join new_board nb;

-- Catálogo de serviços, com os profissionais do Rharo
-- ("César ou Elisa" vira só "Beatriz"; a lista em metadata.professionals perde duplicatas e mantém a ordem)
with src as (
  select c.*,
         replace(replace(replace(replace(replace(coalesce(c.description, ''),
           'Profissionais: César ou Elisa', 'Profissional: Beatriz'),
           'Ítalo', 'Rômulo'), 'Rose', 'Geovanna'), 'Elisa', 'Beatriz'), 'César', 'Beatriz') as new_description,
         replace(replace(replace(replace(coalesce(c.metadata, '{}'::jsonb)::text,
           'Ítalo', 'Rômulo'), 'Rose', 'Geovanna'), 'Elisa', 'Beatriz'), 'César', 'Beatriz')::jsonb as new_metadata
  from public.tenant_service_catalog c
  join public.tenants t on t.id = c.tenant_id
  where t.slug = 'ic_salon'
)
insert into public.tenant_service_catalog (
  tenant_id, external_source, external_id, category, name, description, billing_unit,
  price, estimated_hours, notes, metadata, active)
select 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', 'rharo', external_id, category, name,
       case when description is null then null else new_description end,
       billing_unit, price, estimated_hours, notes,
       case
         when metadata is null then null
         when jsonb_typeof(new_metadata->'professionals') = 'array' then jsonb_set(new_metadata, '{professionals}', (
           select coalesce(jsonb_agg(v order by first_pos), '[]'::jsonb)
           from (select v, min(o) as first_pos
                 from jsonb_array_elements(new_metadata->'professionals') with ordinality e(v, o)
                 group by v) d))
         else new_metadata
       end,
       active
from src;

-- Equipe do painel
insert into public.team_agents (tenant_id, tenant_slug, name, status, is_active)
select 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', 'rharo', n, 'online', true
from unnest(array['Rômulo', 'Geovanna', 'Beatriz']) as n;

-- Fila de turnos: retry e operador de revisão (o dono do painel do RHARO)
-- O trigger trg_provision_turn_retry_policy já cria a política padrão ao inserir o tenant; aqui ela recebe os valores do Salon.
insert into public.conversation_turn_retry_policy (tenant_id, max_attempts, base_backoff_seconds, max_backoff_seconds)
select 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', max_attempts, base_backoff_seconds, max_backoff_seconds
from public.conversation_turn_retry_policy p
join public.tenants t on t.id = p.tenant_id
where t.slug = 'ic_salon'
on conflict (tenant_id) do update
set max_attempts = excluded.max_attempts,
    base_backoff_seconds = excluded.base_backoff_seconds,
    max_backoff_seconds = excluded.max_backoff_seconds;

insert into public.conversation_turn_review_operators (tenant_id, operator_id)
values ('b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', 'b5dd7800-fc74-4ef6-b03f-67d623c844e8');

-- Fonte de ingresso (desligada até a ativação)
insert into public.conversation_turn_ingress_sources (id, tenant_id, instance_name, principal_id, enabled)
values ('f46a15ba-1c01-4ac1-a125-cf016799395d', 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', 'testes',
        'c64e29f5-0b71-423d-b3fb-b4d2ba527ea8', false);

-- Conferência: nada do Salon pode ter sobrado no RHARO; se sobrar, a transação inteira é desfeita
do $$
declare
  leftovers text;
begin
  select string_agg(distinct m[1], ', ') into leftovers
  from (
    select settings::text as body from public.tenant_settings where tenant_id = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3'
    union all
    select coalesce(description, '') || ' ' || coalesce(metadata::text, '') || ' ' || coalesce(notes, '')
      from public.tenant_service_catalog where tenant_id = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3'
  ) x
  cross join lateral regexp_matches(body,
    '(I&C|ic_salon|ic_saloon|76aff8a0|César|Cesar|Ítalo|Italo|Rose|Elisa|Acácias|Cidade Jardim|açaiteria|30361600000146)', 'g') m;
  if leftovers is not null then
    raise exception 'RHARO_SALON_LEFTOVERS: %', leftovers;
  end if;
  if (select count(*) from public.kanban_columns where tenant_id = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3') <> 10
     or (select count(*) from public.tenant_service_catalog where tenant_id = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3') <> 21 then
    raise exception 'RHARO_CLONE_INCOMPLETE';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
