/** 箱管核实提用，责任方呈交，约定的原场站异人确认。只写用箱及其原号，不改箱档、装拆、货量或费用。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict } from "../../transport-plans/rules";
import { HandoversWorkflow, handoverDenied } from "../context";
import type { HandoversContext } from "../ports";
import { ContainerUsagePage, ContainerUsageQuery, ContainerUsageReceipt, ContainerUsageReceiptLookup, ContainerUsageSchema,
  DecideContainerReturn, IssueContainerUsage, PresentContainerReturn, type ContainerUsage, type ContainerUsageAction } from "./contracts";
import { matchesContainerUsageReceipt, type ContainerUsageExecution, type ContainerUsageStore, type StoredContainerUsageReceipt } from "./ports";

type Context = HandoversContext & { store: ContainerUsageStore };
type Ref = { id: string; version: number };
const time = (at: string) => Date.parse(at);
const same = (a: Ref, b: Ref) => a.id === b.id && a.version === b.version;
const reference = (row: { id: string; revision: number }) => ({ id: row.id, version: row.revision });
const parties = (row: ContainerUsage) => [row.managerEnterpriseId, row.responsibleEnterpriseId, row.destination.enterpriseId];

export class ContainerUsageService {
  private readonly authority: HandoversWorkflow;
  constructor(private readonly execution: ContainerUsageExecution, private readonly clock: () => Date = () => new Date()) {
    this.authority = new HandoversWorkflow(execution, {}, clock);
  }
  private async access(context: Context, enterpriseId: string, write: boolean) {
    if (context.access.supervisionRead) handoverDenied("用箱原凭据仅供实际获权经营方办理和读取");
    return this.authority.enterprise(context, enterpriseId, write ? "handovers:manage" : "handovers:read", write);
  }
  private async getIn(context: Context, enterpriseId: string, id: string) {
    const row = await context.store.containerUsage.get(Id.parse(id));
    if (!row || row.id !== id || row.tenantId !== context.access.tenantId || !parties(row).includes(enterpriseId))
      throw new MultimodalError("not_found", "原用箱记录不存在或不可见");
    return row;
  }
  private nowCheck(occurredAt: string, now: string, floor?: string) {
    if (time(occurredAt) > time(now) || floor && time(occurredAt) < time(floor)) planConflict("实际作业时间不能在未来或早于上一步实物记录");
  }
  private async stationIn(context: Context, ref: Ref) {
    const station = await this.authority.get(context, "station", ref.id);
    expectPlanRevision(station, ref.version);
    const original = await context.store.handovers.version("station", ref.id, ref.version), node = await context.store.transportResources.version(station.node);
    const enterprise = await context.store.find(station.operatorEnterpriseId);
    if (!original || original.tenantId !== station.tenantId || !same(reference(original), ref) || !same(original.node, station.node)
      || original.enterpriseId !== station.enterpriseId || original.operatorEnterpriseId !== station.operatorEnterpriseId
      || station.enterpriseId !== station.operatorEnterpriseId || station.state !== "active" || !enterprise || enterprise.id !== station.enterpriseId
      || enterprise.tenantId !== station.tenantId || enterprise.state !== "active" || !node || node.tenantId !== station.tenantId
      || !same(reference(node), station.node) || node.enterpriseId !== null || node.data.kind !== "node" || node.state !== "published")
      return planConflict("须选择有效企业经营且沿原发布节点建立的实际场站");
    return station;
  }
  private async assertEmptyIn(context: Context, containerId: string, at: string, returning: boolean) {
    const bindings = await context.store.containers.bindings({ containerId });
    // 补录提用允许早于本周期的装箱。呈交后直至场站确认，必须始终有空箱依据。
    for (const row of bindings) {
      if (row.tenantId !== context.access.tenantId || row.containerId !== containerId || row.state !== "unpacked"
        || !row.unpackedAt || !(time(row.packedAt) < time(row.unpackedAt)))
        return planConflict("原箱仍有装箱关系或来源不符，先完成原实际装拆或核清箱货");
      if (time(row.unpackedAt) > time(at) && (returning || time(row.packedAt) <= time(at)))
        return planConflict(returning ? "实际呈交不得早于原箱最后一次拆箱，请核对装拆和归还凭证" : "提用时原箱尚未拆箱，请核对实际时间");
    }
  }
  private async assertReturnStationIn(context: Context, row: ContainerUsage) {
    const basis = row.destination, original = await context.store.handovers.version("station", basis.station.id, basis.station.version),
      current = await this.authority.get(context, "station", basis.station.id);
    if (!original || !same(reference(original), basis.station) || original.tenantId !== row.tenantId || original.enterpriseId !== basis.enterpriseId
      || original.operatorEnterpriseId !== basis.enterpriseId || !same(original.node, basis.node) || current.id !== original.id
      || current.enterpriseId !== basis.enterpriseId || current.operatorEnterpriseId !== basis.enterpriseId
      || !same(current.node, basis.node) || current.state !== "active")
      planConflict("原指定接收方或场站地点已变化，须先核清约定；不能改为已还箱");
  }
  list(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = ContainerUsageQuery.parse(input);
    return this.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.access(context, enterpriseId, false);
      const page = await store.containerUsage.page(enterpriseId, query);
      if (page.rows.some(row => row.tenantId !== access.tenantId || !parties(row).includes(enterpriseId)
        || query.containerId && row.container.id !== query.containerId)) handoverDenied("用箱列表原范围不符");
      return ContainerUsagePage.parse(page);
    });
  }
  read(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.access(context, enterpriseId, false);
      return this.getIn(context, enterpriseId, id);
    });
  }
  private async originalIn(context: Context, enterpriseId: string, operationId: string, stored: StoredContainerUsageReceipt) {
    const { actorId, fingerprint: _fingerprint, ...receipt } = stored;
    if (receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== enterpriseId || actorId !== context.access.userId || receipt.operationId !== operationId)
      handoverDenied("原用箱操作不属于当前办理人");
    const current = await this.getIn(context, enterpriseId, receipt.record.id), original = await context.store.containerUsage.version(current.id, receipt.record.version);
    if (!original || current.revision < original.revision || !matchesContainerUsageReceipt(original, receipt, actorId))
      return planConflict("原收据与实际用箱事件不一致");
    return ContainerUsageReceipt.parse(receipt);
  }
  receipt(principal: CorePrincipal, enterpriseId: string, operationId: string) {
    Id.parse(operationId);
    return this.execution.run({ principal, permission: "handovers:read", purpose: "original_receipt" }, async (store, access) => {
      const context = { principal, store, access }; await this.access(context, enterpriseId, false);
      const original = await store.containerUsage.operation(operationId);
      return ContainerUsageReceiptLookup.parse(original.status === "recorded" ? { status: "recorded", receipt: await this.originalIn(context, enterpriseId, operationId, original.receipt) }
        : { status: "unavailable" });
    });
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, action: ContainerUsageAction,
    target: string, input: Input, work: (context: Context, now: string) => Promise<ContainerUsage>) {
    const fingerprint = requestFingerprint(["container_usage", principal.tenantId, principal.subjectId, principal.audience, enterpriseId, action, target, input]);
    return this.execution.run({ principal, permission: "handovers:manage", purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = { principal, store, access }; await this.access(context, enterpriseId, true);
      const original = await store.containerUsage.operation(input.operationId);
      if (original.status !== "absent") {
        if (original.status !== "recorded" || original.receipt.actorId !== access.userId || original.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "原操作号已用于其他办理，请核对原结果");
        return this.originalIn(context, enterpriseId, input.operationId, original.receipt);
      }
      const row = await work(context, this.clock().toISOString()), receipt = ContainerUsageReceipt.parse({ tenantId: access.tenantId, enterpriseId,
        operationId: input.operationId, action, record: reference(row) });
      await this.access(context, enterpriseId, true);
      await store.containerUsage.saveReceipt({ ...receipt, actorId: access.userId, fingerprint });
      return receipt;
    });
  }
  issue(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = IssueContainerUsage.parse(input);
    return this.change(principal, enterpriseId, "issue", command.container.id, command, async (context, now) => {
      const repository = context.store.containers, box = await repository.get("container", command.container.id);
      if (!box || box.tenantId !== context.access.tenantId || box.enterpriseId !== enterpriseId) return handoverDenied("须由原箱管理企业登记实际提用");
      expectPlanRevision(box, command.container.version);
      const snapshot = await repository.version("container", box.id, box.revision), at = command.issue.occurredAt;
      this.nowCheck(at, now);
      if (!snapshot || requestFingerprint(snapshot) !== requestFingerprint(box) || !same(reference(box), command.container)
        || box.state !== "active" || box.source.confirmation !== "confirmed" || !box.source.confirmedAt || time(box.source.confirmedAt) > time(at)
        || time(at) < time(box.availableFrom) || time(at) > time(box.availableUntil)) return planConflict("原箱准确档案、核实来源或实际提用时段不符");
      if (time(command.dueAt) <= time(at) || command.agreement.freeUntil && time(command.agreement.freeUntil) < time(at))
        return planConflict("归还期限须晚于实际提用，免用期不能早于实际提用");
      const manager = await context.store.find(enterpriseId);
      if (!manager || manager.id !== enterpriseId || manager.tenantId !== box.tenantId || manager.state !== "active")
        return planConflict("原箱管理企业当前不可登记新的提用周期");
      let responsible = manager;
      if (command.grant) {
        const grant = await repository.get("grant", command.grant.id);
        const original = await repository.version("grant", command.grant.id, command.grant.version);
        if (!grant || !original || requestFingerprint(original) !== requestFingerprint(grant) || !same(reference(grant), command.grant)
          || grant.tenantId !== box.tenantId || grant.enterpriseId !== enterpriseId || grant.containerId !== box.id || grant.containerRevision !== box.revision
          || grant.state !== "accepted" || grant.receiverEnterpriseId === enterpriseId || !grant.decidedAt || !grant.decidedBy || !grant.decisionEvidence
          || time(grant.from) > time(at) || time(grant.decidedAt) > time(at) || time(grant.until) < time(at))
          return planConflict("异企实际提用须沿原已接受用箱授权及准确版本");
        const receiver = await context.store.find(grant.receiverEnterpriseId);
        if (!receiver || receiver.id !== grant.receiverEnterpriseId || receiver.tenantId !== box.tenantId || receiver.state !== "active")
          return planConflict("借用责任企业当前不可核实");
        responsible = receiver;
      }
      const pickup = await this.stationIn(context, command.pickupStation), destination = await this.stationIn(context, command.returnStation);
      if (pickup.operatorEnterpriseId !== enterpriseId || destination.operatorEnterpriseId !== enterpriseId)
        return handoverDenied("当前须选择本箱管理方经营的原提用及归还场站；其他收货方需另有原接收约定");
      if (await context.store.containerUsage.active(box.id)) return planConflict("本箱还有未归还的原用箱周期");
      const lastReturn = await context.store.containerUsage.lastReturnAt(box.id);
      if (lastReturn && time(at) < time(lastReturn)) return planConflict("本次实际提用不能早于前一周期的真实接收");
      await this.assertEmptyIn(context, box.id, at, false);
      const basis = (station: typeof pickup) => ({ station: reference(station), enterpriseId: station.operatorEnterpriseId, node: station.node, title: station.title });
      const row = ContainerUsageSchema.parse({ id: randomUUID(), tenantId: box.tenantId, managerEnterpriseId: enterpriseId,
        managerLegalName: manager.legalName, responsibleEnterpriseId: responsible.id, responsibleLegalName: responsible.legalName,
        revision: 1, state: "in_use", container: { ...reference(box), registry: box.registry, identifier: box.identifier,
          containerType: box.containerType, controlBasis: box.controlBasis }, grant: command.grant, pickup: basis(pickup), destination: basis(destination),
        issue: { ...command.issue, operationId: command.operationId, by: context.access.userId, recordedAt: now }, dueAt: command.dueAt,
        agreement: command.agreement, presentation: null, decision: null, updatedAt: now });
      await context.store.containerUsage.save(row, 0); return row;
    });
  }
  present(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = PresentContainerReturn.parse(input);
    return this.change(principal, enterpriseId, "present_return", id, command, async (context, now) => {
      const previous = await this.getIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (enterpriseId !== previous.responsibleEnterpriseId) return handoverDenied("须由原用箱责任方呈交待验凭证");
      if (previous.state !== "in_use" && previous.state !== "return_rejected") return planConflict("当前用箱流程不能再次呈交");
      if (!same(command.station, previous.destination.station)) return planConflict("实物呈交须选择原约定归还场站");
      this.nowCheck(command.occurredAt, now, previous.decision?.occurredAt ?? previous.issue.occurredAt);
      await this.assertEmptyIn(context, previous.container.id, command.occurredAt, true);
      const { expectedRevision: _version, ...observation } = command;
      const row = ContainerUsageSchema.parse({ ...previous, revision: previous.revision + 1, state: "awaiting_receipt",
        presentation: { ...observation, by: context.access.userId, recordedAt: now }, decision: null, updatedAt: now });
      await context.store.containerUsage.save(row, previous.revision); return row;
    });
  }
  decide(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = DecideContainerReturn.parse(input);
    return this.change(principal, enterpriseId, command.decision === "receive" ? "receive_return" : "reject_return", id, command, async (context, now) => {
      const previous = await this.getIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (enterpriseId !== previous.destination.enterpriseId || previous.presentation?.by === context.access.userId)
        return handoverDenied("须由约定的场站实际接收人员异人办理");
      if (previous.state !== "awaiting_receipt" || !previous.presentation) return planConflict("须先有原用箱责任方呈交");
      if (!same(command.station, previous.destination.station) || !same(previous.presentation.station, command.station))
        return planConflict("实际接收地点与原呈交及约定场站不符");
      this.nowCheck(command.occurredAt, now, previous.presentation.occurredAt);
      if (command.decision === "receive") {
        await this.assertReturnStationIn(context, previous);
        await this.assertEmptyIn(context, previous.container.id, previous.presentation.occurredAt, true);
      }
      const { expectedRevision: _version, ...observation } = command;
      const row = ContainerUsageSchema.parse({ ...previous, revision: previous.revision + 1, state: command.decision === "receive" ? "returned" : "return_rejected",
        decision: { ...observation, by: context.access.userId, recordedAt: now }, updatedAt: now });
      await context.store.containerUsage.save(row, previous.revision); return row;
    });
  }
}
