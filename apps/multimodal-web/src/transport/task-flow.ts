/** Website task continuation. Persist only original references in the shared client store. */
import { ClientError, clientOperationOwnerKey, type ClientLifetime, type ClientOperationReference,
  type ClientOperationStore, type ClientScope } from "@rental-os/platform-client-contracts";
import { createCustomerTransportTaskClient, TransportTaskId, type CustomerTransportTrackingFocus } from "@rental-os/multimodal-core/client-transport-task";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

const coreId = "multimodal";
const phases = ["prepare", "create", "execute"] as const;
type Phase = typeof phases[number];
type Order = { id: string; revision: number; offset?: number; section?: "summary" | "cargo" | "prices" | "plans" };
type Client = ReturnType<typeof createCustomerTransportTaskClient>;
type Original = NonNullable<Awaited<ReturnType<Client["readPreparation"]>>["original"]>;
type Observation = Awaited<ReturnType<Client["result"]>>;
type Basis = Parameters<Client["result"]>[0];
type State = { kind: "empty" | "checking" | "changed" }
  | { kind: "prepared"; original: Original }
  | { kind: "queued"; basis: Basis; inputRef: string }
  | { kind: "finished"; observation: Observation };
export type CustomerTransportTaskState = State;

export function createCustomerTransportTaskFlow(http: OrdersClientRequest, store: ClientOperationStore,
  kind: "customer_order" | "customer_project_tracking" | "customer_project" = "customer_order") {
  const client = createCustomerTransportTaskClient(http, kind), pending = new Set<string>();
  const routeId = kind === "customer_order" ? "multimodal.transport-order" : kind === "customer_project" ? "multimodal.transport-project" : "multimodal.transport-project-tracking";
  const target = (order: Order) => kind === "customer_order" ? order.id : kind === "customer_project"
    ? `${order.id}:${order.section ?? "summary"}:${order.offset ?? 0}` : `${order.id}:${order.offset ?? 0}`;

  async function retained(order: Order, owner: ClientScope, life: ClientLifetime) {
    life.assertCurrent();
    if (owner.principal.audience !== "client" || !TransportTaskId.safeParse(order.id).success) throw new ClientError("denied");
    const refs = new Map<Phase, ClientOperationReference>();
    for (const ref of await store.read(owner)) {
      if (ref.coreId !== coreId || ref.routeId !== routeId || ref.targetId !== target(order)) continue;
      const phase = phases.find(value => ref.actionId === value);
      if (!phase || refs.has(phase) || !TransportTaskId.safeParse(ref.operationKey).success) throw new ClientError("unavailable");
      refs.set(phase, ref);
    }
    life.assertCurrent();
    if (!refs.has("prepare") && refs.size || refs.has("execute") && !refs.has("create")) throw new ClientError("unavailable");
    return refs;
  }

  async function remember(order: Order, owner: ClientScope, life: ClientLifetime, phase: Phase, original: string) {
    life.assertCurrent();
    await store.save(owner, { coreId, routeId, actionId: phase, targetId: target(order), operationKey: TransportTaskId.parse(original) });
    life.assertCurrent();
  }

  const known = (observation: Observation): State => observation.result ? { kind: "finished", observation } : { kind: "checking" };
  const originalBasis = (task: { taskId: string; runId: string }, original: Original): Basis => ({
    taskId: task.taskId, runId: task.runId, ...("orderId" in original
      ? { orderId: original.orderId, orderRevision: original.orderRevision, tracking: original.tracking }
      : original.kind === "customer_project" ? { shareId: original.shareId, projectRevision: original.projectRevision, section: original.section, offset: original.offset, limit: original.limit }
        : { projectId: original.projectId, projectRevision: original.projectRevision, offset: original.offset })
  });
  async function inspect(order: Order, refs: Awaited<ReturnType<typeof retained>>, life: ClientLifetime): Promise<State> {
    const request = refs.get("prepare");
    if (!request) return { kind: "empty" };
    const { original } = await client.readPreparation(order.id, request.operationKey, life, order.offset, order.section);
    if (!original) return { kind: "checking" };
    const attemptedCreate = refs.get("create"), attemptedExecute = refs.get("execute");
    if (attemptedCreate && attemptedCreate.operationKey !== original.inputRef) throw new ClientError("unavailable");
    const creation = await client.readCreation(original.inputRef, life);
    const currentBasis = ("orderRevision" in original ? original.orderRevision : original.projectRevision) === order.revision && Date.parse(original.expiresAt) > Date.now();
    if (!creation.task) {
      // Even a definitive observation of absence cannot retry a phase already sent from this site.
      if (attemptedCreate || creation.state !== "not_observed") return { kind: "checking" };
      return currentBasis ? { kind: "prepared", original } : { kind: "changed" };
    }
    if (attemptedExecute && attemptedExecute.operationKey !== creation.task.taskId) throw new ClientError("unavailable");
    const basis = originalBasis(creation.task, original);
    const observation = await client.result(basis, life);
    if (observation.result) return known(observation);
    const stillQueued = observation.taskStatus === "queued" && observation.runStatus === "queued"
      && observation.taskRevision === 1 && observation.runRevision === 1;
    if (attemptedExecute || !stillQueued) return { kind: "checking" };
    return currentBasis ? { kind: "queued", basis, inputRef: original.inputRef } : { kind: "changed" };
  }

  async function execute(order: Order, basis: Basis, owner: ClientScope, life: ClientLifetime) {
    await remember(order, owner, life, "execute", basis.taskId);
    return known(await client.execute(basis, life));
  }
  async function create(order: Order, original: Original, owner: ClientScope, life: ClientLifetime) {
    await remember(order, owner, life, "create", original.inputRef);
    const { task } = await client.create(original.inputRef, life);
    if (!task) return { kind: "checking" } as const;
    return execute(order, originalBasis(task, original), owner, life);
  }

  return Object.freeze({
    async read(order: Order, owner: ClientScope, life: ClientLifetime): Promise<State> {
      return inspect(order, await retained(order, owner, life), life);
    },
    async advance(order: Order, repeat: boolean, owner: ClientScope, life: ClientLifetime,
      focus: CustomerTransportTrackingFocus = { kind: "contract" }): Promise<State> {
      const key = JSON.stringify([clientOperationOwnerKey(owner), routeId, target(order)]);
      if (pending.has(key)) throw new ClientError("operation_pending");
      pending.add(key);
      try {
        const refs = await retained(order, owner, life), current = await inspect(order, refs, life);
        if (repeat && current.kind !== "finished") return current;
        if (current.kind === "finished" && repeat) {
          // A deliberate new query is available only after the server returned the original terminal result.
          for (const phase of [...phases].reverse()) {
            const ref = refs.get(phase);
            if (ref) { life.assertCurrent(); await store.remove(owner, ref); }
          }
          life.assertCurrent();
          if ((await retained(order, owner, life)).size) throw new ClientError("operation_pending");
        } else if (current.kind === "queued") {
          // Restore the original create locator even if its receipt arrived in a different tab.
          if (!refs.has("create")) await remember(order, owner, life, "create", current.inputRef);
          return execute(order, current.basis, owner, life);
        } else if (current.kind === "prepared") return create(order, current.original, owner, life);
        else if (current.kind !== "empty") return current;

        const operationId = globalThis.crypto.randomUUID();
        // 仅对全新定位检查选装宿主。缺少服务时不留下永远无法核对的待办，旧操作仍只查原号。
        const probe = await client.readPreparation(order.id, operationId, life, order.offset, order.section);
        life.assertCurrent();
        if (probe.state !== "not_observed" || (await retained(order, owner, life)).size)
          throw new ClientError("operation_pending");
        await remember(order, owner, life, "prepare", operationId);
        const { original } = await client.prepare(order, operationId, life, focus);
        return original ? create(order, original, owner, life) : { kind: "checking" };
      } finally { pending.delete(key); }
    }
  });
}
export type CustomerTransportTaskFlow = ReturnType<typeof createCustomerTransportTaskFlow>;
