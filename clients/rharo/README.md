# Rharo

O tenant **Rharo** (`tenant_slug`: `rharo`, `tenant_id`: `b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3`, instância `testes`, workflow n8n `dH6kDxJtiAIKjK0r`) reutiliza o mesmo motor e o mesmo adaptador do I&C Salon ([`clients/ic_saloon/salon_engine.js`](../ic_saloon/salon_engine.js) e [`clients/ic_saloon/conversation_adapter.cjs`](../ic_saloon/conversation_adapter.cjs)), parametrizados pelo perfil `rharo` em [`clients/ic_saloon/tenant_profiles.cjs`](../ic_saloon/tenant_profiles.cjs).

## Simulador

Os cenários de conversa do Rharo ficam em [`clients/rharo/simulador/cenarios.json`](simulador/cenarios.json).

- Modo seco (sem chamar o Gemini):
  `SIM_SECO=1 node scripts/simulador/simular_tenant.cjs --tenant rharo --sem-atualizar`
- Simulação completa (atualiza a cópia local e usa o Gemini dentro dos tetos padrão):
  `node scripts/simulador/simular_tenant.cjs --tenant rharo`
