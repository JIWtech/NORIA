-- PROPOSTA, NÃO APLICADA. Aplicar no NORIA-prod somente com autorização explícita do responsável.
-- Rollback: 15_proposta_regra_em_um_lugar_rollback.sql. Teste PGlite: scripts/test_nb_bronze_prompt_v12_proposal.cjs.
--
-- Por que existe: a mesma regra estava em mais de uma chave de business_facts, e a IA recebia as duas no mesmo turno.
-- O que muda:
--   policies[8] "Atendimento exclusivo para o público feminino (não atendemos homens)." sai. A regra é de audience.policy; a frase
--     saía em pergunta de pagamento e usa o tom seco que o prompt proíbe. É o último item: os outros índices não mudam.
--   policies[4] e group_booking.policy deixam de repetir "50%". O percentual fica só em payment.deposit_percentage, que a EXT emite
--     em todo turno e usa para calcular o valor do sinal.
-- Continuam em dois lugares de propósito: a taxa de R$ 10,00 (fees é o número que o código confere; policies[3] é a frase que diz
-- quando ela vale) e os blocos aprovados, que são o texto literal enviado à cliente.
-- Independe das propostas 08 e 12.
--
-- Trava: só aplica sobre policies e group_booking lidos no NORIA-prod em 24/12/2026 (md5). Em qualquer diferença aborta sem gravar.
begin;

do $aplica$
begin
  update public.tenant_settings s
  set settings = jsonb_set(jsonb_set(s.settings,
      '{business_facts,policies}', jsonb_set((s.settings #> '{business_facts,policies}') - 8, '{4}',
        to_jsonb('Agendamento confirmado mediante pagamento antecipado do sinal, sujeito a verificacao humana.'::text))),
      '{business_facts,group_booking,policy}',
        to_jsonb('Cliente e amiga podem agendar juntas quando as duas fizerem procedimento: cada uma tem o seu agendamento, o seu horário e o seu sinal, e o agendamento é feito uma pessoa por vez.'::text)),
    updated_at = now()
  where s.tenant_id = '563a93cd-a5c1-4412-a65f-be2e2d41bb88'::uuid
    and exists (select 1 from public.tenants t where t.id = s.tenant_id and t.slug = 'clinica_nubia_oficial')
    and (s.settings #>> '{payment,deposit_percentage}') = '50'
    and md5((s.settings #> '{business_facts,policies}')::text) = '1c4b5f15ebe2abb85488ddf6d31d2764'
    and md5((s.settings #> '{business_facts,group_booking}')::text) = '810c62a857f30b9c4813b57dbfed634c';
  if not found then
    raise exception 'NB_BRONZE_REGRA_UNICA: policies, group_booking ou o percentual do sinal mudaram desde a leitura; nada foi gravado';
  end if;
end
$aplica$;

commit;
