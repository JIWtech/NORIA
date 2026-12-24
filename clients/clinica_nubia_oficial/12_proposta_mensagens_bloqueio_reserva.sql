-- PROPOSTA, NÃO APLICADA. Aplicar no NORIA-prod somente com autorização explícita do responsável.
-- Rollback: 12_proposta_mensagens_bloqueio_reserva_rollback.sql. Teste PGlite: scripts/test_nb_bronze_prompt_v12_proposal.cjs.
--
-- Por que existe: na hora de reservar, um nome recusado (apelido, frase, primeiro nome isolado) não tinha mensagem própria e caía na
-- política de público: a cliente ouvia que o espaço atende só mulheres, e não que faltava o nome completo.
-- O que muda: só a chave business_facts.audience.invalid_name_message, nova. O bloqueio de público continua explicado por
-- audience.policy; ela não é copiada para ineligible_booking_message, para a mesma regra não ficar em dois lugares.
-- A EXT corrigida já pede o nome mesmo sem esta chave; com ela, quem escolhe as palavras é o tenant.
-- Independe das propostas 08 e 15: pode ser aplicada antes, depois ou sem elas.
--
-- Trava: só aplica sobre o business_facts.audience lido no NORIA-prod em 24/12/2026 (md5). Em qualquer diferença aborta sem gravar.
begin;

do $aplica$
begin
  update public.tenant_settings s
  set settings = jsonb_set(s.settings, '{business_facts,audience,invalid_name_message}',
      to_jsonb('Para registrar o agendamento, preciso do nome e sobrenome reais de quem vai fazer o procedimento ✨ Pode me passar o nome completo dela, por favor?'::text)),
    updated_at = now()
  where s.tenant_id = '563a93cd-a5c1-4412-a65f-be2e2d41bb88'::uuid
    and exists (select 1 from public.tenants t where t.id = s.tenant_id and t.slug = 'clinica_nubia_oficial')
    and md5((s.settings #> '{business_facts,audience}')::text) = 'a478a655a8d8da096ce6e9abef39de3a';
  if not found then
    raise exception 'NB_BRONZE_MENSAGENS_BLOQUEIO: business_facts.audience mudou desde a leitura; nada foi gravado';
  end if;
end
$aplica$;

commit;
