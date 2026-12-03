'use strict';

// Perfis dos tenants que compartilham o motor e o adaptador do I&C Salon.
const TENANT_PROFILES = Object.freeze({
  ic_salon: Object.freeze({
    tenant_id: '76aff8a0-0466-42b9-a80d-db186ff3d8bd',
    tenant_slug: 'ic_salon',
    instance: 'ic_saloon',
    label: 'I&C SALON',
    extra_lease_prefix: 'ic_salon_extra:',
    workflow_id: 'yxdKP0PeskDMUFSo',
    workflow_name: 'NORIA EXT | I&C Salon | Atendimento e Agendamentos',
    workflow_file: 'n8n/workflows/NORIA-EXT-IC-Salon-Atendimento-e-Agendamentos--yxdKP0PeskDMUFSo.json',
  }),
  rharo: Object.freeze({
    tenant_id: 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3',
    tenant_slug: 'rharo',
    instance: 'testes',
    label: 'RHARO',
    extra_lease_prefix: 'rharo_extra:',
    workflow_id: 'dH6kDxJtiAIKjK0r',
    workflow_name: 'NORIA EXT | Rharo | Atendimento e Agendamentos',
    workflow_file: 'n8n/workflows/NORIA-EXT-Rharo-Atendimento-e-Agendamentos--dH6kDxJtiAIKjK0r.json',
  }),
});

const REQUIRED_FIELDS = Object.freeze(['tenant_id', 'tenant_slug', 'instance', 'label', 'extra_lease_prefix']);

function validateTenantProfile(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    throw Error('TENANT_ENGINE_PROFILE_INVALID');
  }
  for (const field of REQUIRED_FIELDS) {
    if (typeof profile[field] !== 'string' || !profile[field].trim()) {
      throw Error('TENANT_ENGINE_PROFILE_INVALID');
    }
  }
  if (profile.workflow_id !== undefined && (typeof profile.workflow_id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(profile.workflow_id))) {
    throw Error('TENANT_ENGINE_PROFILE_INVALID');
  }
  if (profile.workflow_name !== undefined && (typeof profile.workflow_name !== 'string' || !profile.workflow_name.trim())) {
    throw Error('TENANT_ENGINE_PROFILE_INVALID');
  }
  if (profile.workflow_file !== undefined && (typeof profile.workflow_file !== 'string' || !profile.workflow_file.trim())) {
    throw Error('TENANT_ENGINE_PROFILE_INVALID');
  }
  return profile;
}

function getTenantProfile(slug) {
  if (typeof slug !== 'string' || !Object.prototype.hasOwnProperty.call(TENANT_PROFILES, slug)) {
    throw Error('TENANT_ENGINE_PROFILE_INVALID');
  }
  return TENANT_PROFILES[slug];
}

module.exports = { TENANT_PROFILES, getTenantProfile, validateTenantProfile };
