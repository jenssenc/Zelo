/** 本合同查运成果只释放普通货主进度允许的字段，并绑定执行时的原输入。 */
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { TransportTaskInput } from "./task-contracts";
import { matchesCustomerProjectExplanation } from "./project-explain-contracts";
import { CustomerTransportTaskArtifact, matchesCustomerTransportTracking, transportProgressLimitation, transportTrackingLimitation } from "./task-contracts";
export { CustomerTransportTaskArtifact } from "./task-contracts";

export function readCustomerTransportTaskArtifact(raw: unknown, input: z.infer<typeof TransportTaskInput>) {
  const denied = () => new MultimodalError("denied", "查运成果与原合同、范围或字段用途不符");
  const parsed = CustomerTransportTaskArtifact.safeParse(raw);
  if (!parsed.success) throw denied();
  const result = parsed.data;
  if (result.kind === "customer_project" && input.kind === "customer_project") {
    if (!matchesCustomerProjectExplanation(result, input)) throw denied();
    return result;
  }
  if (result.kind === "customer_project_tracking" && input.kind === "customer_project_tracking") {
    const { projectId, projectRevision, offset, previousOffset, nextOffset, rows } = result, params = result.manualEntry.destination.params;
    if (projectId !== input.projectId || projectRevision !== input.query.expectedProjectRevision || offset !== input.query.offset
      || params.id !== projectId || params.offset !== String(offset) || params.revision !== String(projectRevision)
      || previousOffset !== (offset === 0 ? null : offset - 5) || nextOffset !== null && nextOffset !== offset + 5
      || new Set(rows.map(row => row.progress.orderId)).size !== rows.length
      || rows.some(({ progress, tracking }) => progress.waybills.length !== Math.min(progress.totalWaybills, 4)
        || new Set(progress.waybills.map(row => row.id)).size !== progress.waybills.length
        || tracking.points.length !== Math.min(tracking.total, 4) || new Set(tracking.points.map(point => point.id)).size !== tracking.points.length)) throw denied();
    return result;
  }
  if (result.kind !== "customer_order" || input.kind !== "customer_order") throw denied();
  const segments = result.currentPlan?.segments, { page } = result;
  const complete = (view: { rows: readonly { id: string }[]; total: number; offset: number; limit: number; hasMore: boolean }) =>
    view.rows.length === Math.min(view.limit, Math.max(0, view.total - view.offset))
      && new Set(view.rows.map(row => row.id)).size === view.rows.length && view.hasMore === (view.offset + view.limit < view.total);
  if (result.orderId !== input.orderId || result.orderRevision !== input.query.expectedOrderRevision
    || result.manualEntry.destination.params.id !== input.orderId || page.offset !== input.query.offset || page.limit !== input.query.limit
    || !complete(page) || segments && (segments.limit !== page.limit || !complete(segments))
    || !matchesCustomerTransportTracking(input.orderId, input.tracking, result.tracking, page.limit)
    || result.limitation !== (input.tracking ? transportTrackingLimitation : transportProgressLimitation)) throw denied();
  return result;
}
