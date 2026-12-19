/** Browser-safe client: all calls use the supplied signed customer connection and its lifetime. */
import { ClientError, type ClientLifetime } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "../client";
import { CustomerProjectExplainInput, matchesCustomerProjectExplanation } from "./project-explain-contracts";
import type { z } from "zod";
import { CUSTOMER_TRANSPORT_TASK_PATHS as paths, matchesCustomerTransportTracking, sameCustomerTransportTrackingFocus,
  TransportTaskCreated, TransportTaskCreation, TransportTaskPrepare, TransportTaskPrepared, TransportTaskPreparationReceipt,
  TransportTaskReference, TransportTaskRunObservation, type CustomerTransportTrackingFocus } from "./task-contracts";

export * from "./task-contracts";

export function createCustomerTransportTaskClient(http: OrdersClientRequest, kind: "customer_order" | "customer_project_tracking" | "customer_project" = "customer_order") {
  async function request(path: string, body: unknown, life: ClientLifetime) {
    life.assertCurrent();
    const raw = await http.request(path, { method: "post", body }, life);
    life.assertCurrent();
    return raw;
  }
  async function prepare(path: typeof paths.prepare | typeof paths.preparation, operationId: string, orderId: string, life: ClientLifetime,
    revision?: number, tracking?: CustomerTransportTrackingFocus, offset = 0, section: z.infer<typeof CustomerProjectExplainInput>["section"] = "summary") {
    const body = path === paths.prepare ? TransportTaskPrepare.parse({ operationId, input: kind === "customer_order" ? { kind, orderId,
      query: { expectedOrderRevision: revision, offset: 0 }, ...(tracking ? { tracking } : {}) }
      : kind === "customer_project" ? { kind, shareId: orderId, expectedProjectRevision: revision, section, offset, limit: 20 }
        : { kind, projectId: orderId, query: { expectedProjectRevision: revision, offset } } }) : TransportTaskPreparationReceipt.parse({ operationId });
    const result = TransportTaskPrepared.parse(await request(path, body, life));
    const original = result.original;
    if (result.operationId !== operationId || (result.state === "observed") !== Boolean(original)) throw new ClientError("unavailable");
    if (original) {
      if ("orderId" in original ? kind !== "customer_order" || original.orderId !== orderId
        || revision !== undefined && (original.orderRevision !== revision || !sameCustomerTransportTrackingFocus(tracking, original.tracking))
        : original.kind === "customer_project" ? kind !== "customer_project" || original.shareId !== orderId || original.section !== section
          || original.offset !== offset || original.limit !== 20 || revision !== undefined && original.projectRevision !== revision
          : kind !== "customer_project_tracking" || original.projectId !== orderId || original.offset !== offset
            || revision !== undefined && original.projectRevision !== revision) throw new ClientError("unavailable");
    }
    return result;
  }
  async function creation(path: typeof paths.create | typeof paths.creation, inputRef: string, life: ClientLifetime) {
    const result = TransportTaskCreated.parse(await request(path, TransportTaskCreation.parse({ inputRef }), life));
    if (result.creationKey !== `${kind === "customer_project" ? "transport-t04" : "transport-t05"}:${inputRef}` || (result.state === "observed") !== Boolean(result.task)
      || (result.state === "observed") !== (result.nextAction === "read_original_task")) throw new ClientError("unavailable");
    return result;
  }
  async function observation(path: typeof paths.execute | typeof paths.result, origin: { taskId: string; runId: string } & ({ orderId: string;
    orderRevision: number; tracking?: CustomerTransportTrackingFocus } | { projectId: string; projectRevision: number; offset: number }
    | { shareId: string; projectRevision: number; section: z.infer<typeof CustomerProjectExplainInput>["section"]; offset: number; limit: number }), life: ClientLifetime) {
    const result = TransportTaskRunObservation.parse(await request(path, TransportTaskReference.parse({ taskId: origin.taskId }), life));
    const progress = result.result?.progress;
    if (result.taskId !== origin.taskId || result.runId !== origin.runId
      || result.result && (result.result.status === "succeeded") !== Boolean(progress)) throw new ClientError("unavailable");
    if (progress) {
      if (progress.kind === "customer_order") {
        if (kind !== "customer_order" || !("orderId" in origin) || progress.orderId !== origin.orderId || progress.orderRevision !== origin.orderRevision
          || progress.manualEntry.destination.params.id !== origin.orderId
          || !matchesCustomerTransportTracking(origin.orderId, origin.tracking, progress.tracking, progress.page.limit)) throw new ClientError("unavailable");
      } else if (progress.kind === "customer_project") {
        if (kind !== "customer_project" || !("shareId" in origin) || !matchesCustomerProjectExplanation(progress, {
          kind: "customer_project", shareId: origin.shareId, expectedProjectRevision: origin.projectRevision,
          section: origin.section, offset: origin.offset, limit: origin.limit
        })) throw new ClientError("unavailable");
      } else if (kind !== "customer_project_tracking" || !("projectId" in origin) || progress.projectId !== origin.projectId
        || progress.projectRevision !== origin.projectRevision || progress.offset !== origin.offset || progress.manualEntry.destination.params.id !== origin.projectId
        || progress.manualEntry.destination.params.offset !== String(origin.offset) || progress.manualEntry.destination.params.revision !== String(origin.projectRevision)) throw new ClientError("unavailable");
    }
    return result;
  }
  return Object.freeze({
    prepare: (order: { id: string; revision: number; offset?: number; section?: z.infer<typeof CustomerProjectExplainInput>["section"] }, operationId: string, life: ClientLifetime, tracking?: CustomerTransportTrackingFocus) =>
      prepare(paths.prepare, operationId, order.id, life, order.revision, tracking, order.offset, order.section),
    readPreparation: (orderId: string, operationId: string, life: ClientLifetime, offset = 0, section?: z.infer<typeof CustomerProjectExplainInput>["section"]) => prepare(paths.preparation, operationId, orderId, life, undefined, undefined, offset, section),
    create: (inputRef: string, life: ClientLifetime) => creation(paths.create, inputRef, life),
    readCreation: (inputRef: string, life: ClientLifetime) => creation(paths.creation, inputRef, life),
    execute: (original: Parameters<typeof observation>[1], life: ClientLifetime) => observation(paths.execute, original, life),
    result: (original: Parameters<typeof observation>[1], life: ClientLifetime) => observation(paths.result, original, life)
  });
}
