import { useEffect, useState } from 'react';
import { canSeeFinance, loadTenantModules } from '../../../services/finance/financeDataService.js';

/**
 * Decide se o item "Financeiro" aparece para o usuário no tenant atual.
 *
 * O módulo só existe para tenants que a JIW ativou em tenant_modules e só para
 * dono, administrador ou gerente. Esta checagem serve apenas para esconder o
 * menu: o banco (finance_can_access) continua sendo quem libera os dados.
 *
 * Enquanto os módulos do tenant não carregam, o acesso fica negado e nada é
 * redirecionado. Quando a página aberta é o Financeiro e o acesso não existe,
 * onForbidden é chamado uma vez para devolver o usuário a outra página.
 */
export function useFinanceAccess({ client, tenantId, membershipRole, active, pageId = 'financeiro', onForbidden }) {
  const [state, setState] = useState({ tenantId: null, modules: new Set() });
  const loaded = Boolean(tenantId) && state.tenantId === tenantId;
  const allowed = loaded && canSeeFinance(membershipRole, state.modules);

  useEffect(() => {
    if (!tenantId) return undefined;
    let cancelled = false;
    loadTenantModules(client, tenantId)
      .catch(() => new Set())
      .then((modules) => {
        if (!cancelled) setState({ tenantId, modules });
      });
    return () => { cancelled = true; };
  }, [client, tenantId]);

  useEffect(() => {
    if (active === pageId && loaded && !allowed) onForbidden?.();
  }, [active, pageId, loaded, allowed, onForbidden]);

  return { allowed, loaded };
}
