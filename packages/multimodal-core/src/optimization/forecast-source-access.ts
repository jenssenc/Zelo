/** 保存过的预测只保留依据；读取时沿原领域当前关系复权，不使历史快照成为授权。 */
import { MultimodalError } from "../contracts";
import type { MultimodalOrdersService } from "../orders/service";
import type { MultimodalTransportPlansService } from "../transport-plans/service";
import type { MultimodalWaybillsService } from "../waybills/service";
import type { ForecastContext } from "./forecast-ports";
import type { ForecastReference } from "./forecast-contracts";
export interface ForecastOriginalServices {
  orders: Pick<MultimodalOrdersService, "assertReadIn">;
  plans: Pick<MultimodalTransportPlansService, "assertReadIn" | "workflow" | "projects">;
  waybills: Pick<MultimodalWaybillsService, "assertReadIn" | "workflow" | "resources">;
}
export const forecastRef = (kind: ForecastReference["kind"], value: { id: string; revision: number }): ForecastReference => ({ kind, id: value.id, revision: value.revision });
function denied(): never { throw new MultimodalError("denied", "原预测依据不存在或已不在当前读取范围"); }
export async function assertForecastReferences(context: ForecastContext, enterpriseId: string, references: readonly ForecastReference[], original: ForecastOriginalServices) {
  await original.waybills.workflow.enterprise(context, enterpriseId, "waybills:read");
  const queue = [...references], seen = new Set<string>();
  for (let i = 0; i < queue.length; i++) {
    if (queue.length > 100000) denied();
    const ref = queue[i], key = `${ref.kind}:${ref.id}:${ref.revision}`;
    if (seen.has(key)) continue; seen.add(key);
    if (ref.kind === "order") {
      const current = await context.store.orders.get("order", ref.id), version = await context.store.orders.version("order", ref.id, ref.revision);
      if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId
        || current.enterpriseId !== enterpriseId || version.enterpriseId !== enterpriseId) denied();
      await original.orders.assertReadIn(context, { kind: "order", value: current }, "enterprise", enterpriseId);
    } else if (ref.kind === "plan" || ref.kind === "commission") {
      const current = await context.store.transportPlans.get(ref.kind, ref.id), version = await context.store.transportPlans.version(ref.kind, ref.id, ref.revision);
      if (!current || !version || version.tenantId !== context.access.tenantId || current.enterpriseId !== version.enterpriseId) denied();
      const side = current.enterpriseId === enterpriseId ? "owner" : "supplier";
      if (ref.kind === "plan" && "segments" in current) await original.plans.assertReadIn(context, { kind: "plan", value: current }, enterpriseId, side);
      else if (ref.kind === "commission" && "supplierEnterpriseId" in current && "supplierEnterpriseId" in version) {
        if (side === "supplier" && version.supplierEnterpriseId !== enterpriseId) denied();
        await original.plans.assertReadIn(context, { kind: "commission", value: current }, enterpriseId, side);
      } else denied();
    } else if (ref.kind === "project_plan") {
      const current = await context.store.transportPlans.projects.get("plan", ref.id), version = await context.store.transportPlans.projects.version("plan", ref.id, ref.revision);
      if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId || current.projectId !== version.projectId) denied();
      await original.plans.workflow.enterprise(context, enterpriseId, "plans:read");
      await original.plans.projects.workflow.authority(context, enterpriseId, current.projectId, false, true);
    } else if (ref.kind === "transport") {
      const current = await context.store.transportResources.get(ref.id), version = await context.store.transportResources.version({ id: ref.id, version: ref.revision });
      if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId
        || current.enterpriseId !== version.enterpriseId || current.state === "deleted" || version.enterpriseId !== null && version.enterpriseId !== enterpriseId
        || version.enterpriseId === null && (version.kind !== "node" || version.state !== "published")) denied();
    } else if (ref.kind === "safety") {
      const current = await context.store.resourceSafety.get(ref.id), version = await context.store.resourceSafety.version({ id: ref.id, version: ref.revision });
      if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId
        || current.enterpriseId !== version.enterpriseId || version.enterpriseId !== null && version.enterpriseId !== enterpriseId) denied();
    } else if (ref.kind === "forecast") {
      const current = await context.store.capacityForecasts.get(ref.id), version = await context.store.capacityForecasts.version(ref.id, ref.revision);
      if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId
        || current.enterpriseId !== enterpriseId || version.enterpriseId !== enterpriseId) denied();
      queue.push(...version.preview.references);
    } else {
      const current = await context.store.waybills.get(ref.kind, ref.id), version = await context.store.waybills.version(ref.kind, ref.id, ref.revision);
      if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId
        || ("operatorEnterpriseId" in version ? version.operatorEnterpriseId : version.enterpriseId) !== enterpriseId) denied();
      if (ref.kind === "trip" && "assignment" in current) await original.waybills.assertReadIn(context, enterpriseId, { kind: "trip", value: current });
      else if (ref.kind === "waybill" && "flowId" in current) await original.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: current });
      else if (ref.kind === "capacity" && "target" in current) await original.waybills.assertReadIn(context, enterpriseId, { kind: "capacity", value: current });
      else if (ref.kind === "booking" && "requestedSchedule" in current) await original.waybills.assertReadIn(context, enterpriseId, { kind: "booking", value: current });
      else denied();
    }
  }
}
