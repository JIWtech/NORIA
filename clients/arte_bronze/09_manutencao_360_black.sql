-- ARTE BRONZE: nota da Manutenção Máquina 360 com a validade da Black (06/12/2026, plano de 06/12, tarefa A1).
-- A nota dizia "Valor fixo de R$ 90,00 para retorno de 3 a 15 dias", sem avisar que os R$ 90,00 valem só na Black.
-- No teste de 05/12, a IA deu esse valor a uma cliente que voltaria depois de 10/12, quando o 04_fim_black.sql
-- desativa o item. O preço continua 90,00 e a nota não traz valor em reais: o auditor de preço só aceita o preço
-- cadastrado do serviço.
-- Rollback: 09_manutencao_360_black_rollback.sql.

begin;

do $$
begin
  update public.tenant_service_catalog
  set notes = 'Valor da promoção Black, válido até 10/12, para retorno de 3 a 15 dias.', updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and external_id = 'manutencao_maquina_360'
    and notes = 'Valor fixo de R$ 90,00 para retorno de 3 a 15 dias.';
  if not found then
    raise exception 'ARTE_BRONZE_09_PRECONDITION';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
