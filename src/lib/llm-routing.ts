import { effectiveLlmHealth, type LlmSnapshot, type LlmWorkflow } from "./llm-admin";
/** A model a route names, if it is enabled, verified for its connection's settings and has these capabilities. Health aside. */
export function routedModel(snapshot: LlmSnapshot, id: string, capabilities: string[]) {
  const model = snapshot.models.find((m) => m.id === id);
  const connection = model && snapshot.connections.find((c) => c.id === model.connection_id);
  if (!model || !connection || !model.enabled || !model.verified_at || model.verified_version !== connection.applied_version ||
    !connection.enabled || connection.applied_version < 1) return null;
  if (!capabilities.every((c) => model.capabilities.includes(c))) return null;
  return { model, connection };
}
export function planLlmCandidates(
  snapshot: LlmSnapshot,
  workflow: LlmWorkflow,
  preferredModel?: string,
  capabilities = ["json"],
  now = Date.now(),
  preserveAssignment = false,
  allowVerifiedRecoveryProbe = false,
) {
  const route = snapshot.routes.find((r) => r.workflow === workflow);
  if (!route) return [];
  const ids = preserveAssignment && preferredModel ? [preferredModel] : route.model_ids;
  return ids.flatMap((id) => {
    const routed = routedModel(snapshot, id, capabilities);
    if (!routed) return [];
    const { model, connection } = routed;
    const health=effectiveLlmHealth(connection,now);
    const staleVerifiedProbe=allowVerifiedRecoveryProbe&&health==="untested"&&connection.last_success_at&&connection.checked_at&&
      Number.isFinite(Date.parse(connection.checked_at))&&now-Date.parse(connection.checked_at)>600000&&
      ["working","degraded","unreachable","rate_limited"].includes(connection.health);
    if (!["working", "degraded"].includes(health)&&!staleVerifiedProbe) return [];
    if (connection.retry_after && Date.parse(connection.retry_after) > now) return [];
    const modelRef = `${connection.provider}/${model.model_key}`;
    if (preferredModel && ![modelRef, model.id].includes(preferredModel)) return [];
    return [{ connection, model, modelRef, routeVersion: route.version }];
  });
}
export type LlmSelection = ReturnType<typeof planLlmCandidates>[number];
