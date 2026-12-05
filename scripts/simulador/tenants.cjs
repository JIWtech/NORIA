'use strict';
// Tenants que o simulador sabe simular e a EXT de decisão de cada um.
// O motor e a rota não ficam aqui: quem decide é o roteador real (n8n/sources/noria_router.js), rodado sobre a cópia.
// A EXT fica aqui porque, em produção, cada rota chama o workflow de EXT do tenant pelo ID, montado pelo gerador
// (scripts/build_noria_workflows.cjs). Royal 4x4 e Universo Prata ficam fora (decisão de 27/11).

module.exports = {
  clinica_nubia_oficial: { ext: 'n8n/sources/nubia_extension.js' },
  joyeria: { ext: 'n8n/sources/joyeria_extension.js' },
  // Motor próprio, sem EXT de decisão: o nó do Salon é o motor + o adaptador do tenant (adaptadores/salon.cjs).
  // A pasta do cliente no repositório tem outro nome que o slug.
  ic_salon: { ext: null, pasta: 'ic_saloon' },
  rharo: { ext: null, pasta: 'rharo' },
  arte_bronze: { ext: null, pasta: 'arte_bronze' },
};
