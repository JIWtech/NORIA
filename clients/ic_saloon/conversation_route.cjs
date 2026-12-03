'use strict';
const { TENANT_PROFILES } = require('./tenant_profiles.cjs');

// One destination selector shared by webhook turns and recovered turns.
const singleEngine = 'CORE | Motor conversacional único';
const isWorkflowId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value);
const isSafeIdentityPart = value => typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value);

function normalizeRoutes(sharedId, routesOrSalonId) {
  if (!isWorkflowId(sharedId)) throw Error('IC_SALON_ROUTE_INVALID_WORKFLOW_IDS');
  const list = typeof routesOrSalonId === 'string'
    ? [{ ...TENANT_PROFILES.ic_salon, workflowId: routesOrSalonId }]
    : routesOrSalonId;
  if (!Array.isArray(list) || !list.length) throw Error('IC_SALON_ROUTE_INVALID_WORKFLOW_IDS');
  const seenIdentities = new Set();
  const seenWorkflows = new Set();
  return list.map(entry => {
    const workflowId = entry?.workflowId ?? entry?.workflow_id;
    const tenant_id = entry?.tenant_id;
    const tenant_slug = entry?.tenant_slug;
    const instance = entry?.instance;
    if (!isSafeIdentityPart(tenant_id) || !isSafeIdentityPart(tenant_slug) || !isSafeIdentityPart(instance)
        || !isWorkflowId(workflowId) || workflowId === sharedId) {
      throw Error('IC_SALON_ROUTE_INVALID_WORKFLOW_IDS');
    }
    const identityKey = tenant_id + ':' + tenant_slug + ':' + instance;
    if (seenIdentities.has(identityKey) || seenWorkflows.has(workflowId)) {
      throw Error('IC_SALON_ROUTE_INVALID_WORKFLOW_IDS');
    }
    seenIdentities.add(identityKey);
    seenWorkflows.add(workflowId);
    return { tenant_id, tenant_slug, instance, workflowId };
  });
}

function identityCondition(route) {
  return "$json.tenant_id === '" + route.tenant_id
    + "' && $json.tenant_slug === '" + route.tenant_slug
    + "' && $json.instance === '" + route.instance + "'";
}

function salonEngineExpression(sharedId, routesOrSalonId) {
  const routes = normalizeRoutes(sharedId, routesOrSalonId);
  return '={{ '
    + routes.map(route => identityCondition(route) + ' ? ' + JSON.stringify(route.workflowId) + ' : ').join('')
    + JSON.stringify(sharedId) + ' }}';
}

function parseRouteExpression(value) {
  if (typeof value !== 'string' || !value.startsWith('={{')) return null;
  if (!value.startsWith('={{ ') || !value.endsWith(' }}')) throw Error('IC_SALON_ROUTE_EXPRESSION_DRIFT');
  let rest = value.slice(4, -3);
  const routes = [];
  const branchPattern = /^\$json\.tenant_id === '([a-zA-Z0-9_-]+)' && \$json\.tenant_slug === '([a-zA-Z0-9_-]+)' && \$json\.instance === '([a-zA-Z0-9_-]+)' \? "([a-zA-Z0-9_-]+)" : /;
  while (true) {
    const match = branchPattern.exec(rest);
    if (!match) break;
    const [, tenant_id, tenant_slug, instance, workflowId] = match;
    routes.push({ tenant_id, tenant_slug, instance, workflowId });
    rest = rest.slice(match[0].length);
  }
  const tail = /^"([a-zA-Z0-9_-]+)"$/.exec(rest);
  if (!routes.length || !tail) throw Error('IC_SALON_ROUTE_EXPRESSION_DRIFT');
  const sharedId = tail[1];
  if (salonEngineExpression(sharedId, routes) !== value) throw Error('IC_SALON_ROUTE_EXPRESSION_DRIFT');
  return { sharedId, routes };
}

function configuredTenantRoutes(workflow) {
  const value = workflow.nodes.find(node => node.name === singleEngine)?.parameters?.workflowId?.value;
  return parseRouteExpression(value);
}

function configuredSalonId(workflow) {
  const parsed = configuredTenantRoutes(workflow);
  if (!parsed) return null;
  const salon = parsed.routes.find(route =>
    route.tenant_id === TENANT_PROFILES.ic_salon.tenant_id
    && route.tenant_slug === TENANT_PROFILES.ic_salon.tenant_slug
    && route.instance === TENANT_PROFILES.ic_salon.instance);
  if (!salon) throw Error('IC_SALON_ROUTE_EXPRESSION_DRIFT');
  return salon.workflowId;
}

function applySalonRoute(workflow, sharedId, routesOrSalonId) {
  const node = workflow.nodes.find(item => item.name === singleEngine);
  if (node?.type !== 'n8n-nodes-base.executeWorkflow' || node.parameters?.workflowId?.mode !== 'id'
      || node.parameters?.mode !== 'each' || node.parameters?.options?.waitForSubWorkflow !== true) {
    throw Error('IC_SALON_ROUTE_NODE_DRIFT');
  }
  const locator = node.parameters.workflowId;
  const targetRoutes = normalizeRoutes(sharedId, routesOrSalonId);
  const expression = salonEngineExpression(sharedId, targetRoutes);
  if (locator.value !== sharedId && locator.value !== expression) {
    const existing = parseRouteExpression(locator.value);
    if (!existing || existing.sharedId !== sharedId) throw Error('IC_SALON_ROUTE_DESTINATION_DRIFT');
    const matchesTarget = existing.routes.every(route => targetRoutes.some(target =>
      target.tenant_id === route.tenant_id && target.tenant_slug === route.tenant_slug
      && target.instance === route.instance && target.workflowId === route.workflowId));
    if (!matchesTarget) throw Error('IC_SALON_ROUTE_DESTINATION_DRIFT');
  }
  locator.value = expression;
  delete locator.cachedResultUrl;
}

module.exports = {
  applySalonRoute,
  configuredSalonId,
  configuredTenantRoutes,
  isWorkflowId,
  parseRouteExpression,
  salonEngineExpression,
  singleEngine,
};
