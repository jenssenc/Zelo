/** 原事项就是待办存储。当前身份下从可靠事件/收据重读，不创建通知、工单、任务账或调度器。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../../contracts";
import type { MultimodalExecution } from "../../service";
import { SupervisionCaseSchema, SupervisionCaseEventSchema } from "../../reporting/contracts";
import { EventOrigin, parseEventInputRef, type EventWorkItem, type EventWorkItems } from "./contracts";
import type { CommittedCommunication, EventContext, EventRecords, EventServices } from "./ports";
import { orderEventItems } from "./orders";
import { governanceEventItems } from "./governance";
import { supervisionEventItems } from "./supervision";
import { readOrderEventReceiptIn } from "./receipt-sources";
import { communicationEnvelope, communicationEventId } from "../events";

export type { EventWorkItems } from "./contracts";
export class MultimodalEventConsumerService {
  constructor(private readonly execution: MultimodalExecution, private readonly records: EventRecords, private readonly services: EventServices,
    private readonly clock: () => Date = () => new Date()) {}
  /** 普通消息详情贡献：只接本人原收件引用，不另建一个消息列表。 */
  forMessage(principal: CorePrincipal, messageId: string) {
    Id.parse(messageId);
    return this.execution.run({ principal, permission: "messages:read", purpose: "original_receipt",
      targetAudience: principal.audience === "client" ? "client" : "operator" }, async (store, access) => {
      const context = { store, access, principal };
      return this.records.withNative(context, async () => {
        const row = await this.messageIn(context, messageId);
        const result = await this.readIn(context, { kind: "communication", eventId: row.event.id });
        const current = await this.messageIn(context, messageId);
        if (requestFingerprint(row.event) !== requestFingerprint(current.event))
          throw new MultimodalError("revision_conflict", "本人原消息来源在读取期间已变化");
        return result;
      });
    });
  }
  read(principal: CorePrincipal, input: unknown) {
    const origin = EventOrigin.parse(input);
    return this.execution.run({ principal, permission: origin.kind === "supervision" ? "reporting:read" : "messages:read",
      purpose: "original_receipt", targetAudience: principal.audience === "client" ? "client" : "operator" },
    (store, access) => this.readIn({ store, access, principal }, origin));
  }
  /** 原监管详情按事项进入；从最新真实要求修订定位原号，保留原事件消费者的同一意图。 */
  forSupervisionCase(principal: CorePrincipal, enterpriseId: string, caseId: string) {
    Id.parse(enterpriseId); Id.parse(caseId);
    return this.execution.run({ principal, permission: "reporting:read", purpose: "original_receipt", targetAudience: "operator" },
      (store, access) => {
        const context = { store, access, principal };
        return this.records.withNative(context, async () => {
          const before = await this.supervisionOriginIn(context, enterpriseId, caseId);
          const result = await this.readIn(context, before.origin);
          const after = await this.supervisionOriginIn(context, enterpriseId, caseId);
          if (before.fingerprint !== after.fingerprint || requestFingerprint(before.origin) !== requestFingerprint(after.origin)
            || result.items.some(item => item.target.kind !== "supervision_case" || item.target.id !== caseId
              || item.currentRevision !== after.revision))
            throw new MultimodalError("revision_conflict", "原监管要求或事项在读取期间已变化");
          return result;
        });
      });
  }
  private async supervisionOriginIn(context: EventContext, enterpriseId: string, caseId: string) {
    await this.services.core.reporting.authorizeReportIn(context.store, context.access, context.principal, enterpriseId);
    const raw = await context.store.reporting.supervisionCase(enterpriseId, caseId);
    if (!raw) throw new MultimodalError("not_found", "原监管事项不存在或当前不可读取");
    const current = SupervisionCaseSchema.parse(raw);
    if (current.tenantId !== context.access.tenantId || current.enterpriseId !== enterpriseId || current.id !== caseId)
      throw new MultimodalError("state_conflict", "原监管事项越出当前企业或租户");
    const events = (await context.store.reporting.caseEvents(enterpriseId, caseId)).map(value => SupervisionCaseEventSchema.parse(value));
    if (events.some(value => value.tenantId !== current.tenantId || value.enterpriseId !== enterpriseId || value.caseId !== caseId
      || value.caseRevision > current.revision)) throw new MultimodalError("state_conflict", "原监管往返与当前事项不一致");
    const requests = events.filter(value => value.actorKind === "government" && ["requested", "supplement_requested"].includes(value.kind))
      .sort((left, right) => right.caseRevision - left.caseRevision);
    if (!requests.length || new Set(requests.map(value => value.caseRevision)).size !== requests.length)
      throw new MultimodalError("state_conflict", "原监管要求的版本缺失或重复");
    const operationId = await this.records.supervisionOperation(context, enterpriseId, caseId, requests[0].caseRevision);
    // 回复或办结不一定更换要求原号，末次释放仍须核完整当前事项与往返。
    return { origin: EventOrigin.parse({ kind: "supervision", enterpriseId, operationId }), revision: current.revision,
      fingerprint: requestFingerprint({ current, events }) };
  }
  async readIn(context: EventContext, input: unknown): Promise<EventWorkItems> {
    const origin = EventOrigin.parse(input);
    return this.records.withNative(context, async () => {
      const before = await this.projectIn(context, origin), current = await this.projectIn(context, origin);
      // 同Native仍可能跨异步观察到办理／换责或清空收件；释放前重读原有限投影，不缓存授权。
      if (requestFingerprint(before) !== requestFingerprint(current))
        throw new MultimodalError("revision_conflict", "原待办对象、版本或本人投递在读取期间已变化");
      return current;
    });
  }
  private async messageIn(context: EventContext, messageId: string) {
    const row = await context.store.communications.message(context.access.userId,
      context.principal.audience === "client" ? "client" : "operator", messageId);
    if (!row || row.id !== messageId || row.clearedAt) throw new MultimodalError("not_found", "本人原收件引用不存在或已清除");
    await this.services.core.communications.assertMessage(context, row);
    return row;
  }
  private async deliveryIn(context: EventContext, original: CommittedCommunication) {
    const delivery = await this.records.delivery(context, original.event.id);
    if (delivery.state === "in_app_recorded") {
      if (!delivery.messageId) throw new MultimodalError("state_conflict", "原投递缺少本人收件引用");
      const row = await this.messageIn(context, delivery.messageId);
      if (row.event.id !== original.event.id || requestFingerprint(row.event) !== original.fingerprint)
        throw new MultimodalError("state_conflict", "本人收件与原已确认事件不一致");
    } else if (delivery.state !== "not_received" || delivery.messageId !== null)
      throw new MultimodalError("state_conflict", "原业务事件投递状态或本人引用不一致");
    return delivery;
  }
  private async projectIn(context: EventContext, origin: EventOrigin): Promise<EventWorkItems> {
    const { principal, access } = context;
    if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !["operator", "client"].includes(principal.audience))
      throw new MultimodalError("denied", "原身份与当前事件受众不符");
    let items: EventWorkItem[], waiting = false;
    if (origin.kind === "supervision") {
      const index = await this.records.operationIndex(context, origin.operationId);
      items = await supervisionEventItems(context, origin, this.services, index, async event => {
        if (!access.communicationPermissions.includes("messages:read")) return { state: "not_connected", messageId: null };
        const original = await this.records.communication(context, communicationEventId(event));
        // 历史签发和未装配消息的宿主只有原监管操作。缺事件不推定已收到，也不补发。
        if (!original) return { state: "not_connected", messageId: null };
        if (original.operationId !== origin.operationId || requestFingerprint(communicationEnvelope(event, original.event.coreVersion)) !== original.fingerprint)
          throw new MultimodalError("state_conflict", "监管要求与原消息来源不一致");
        return this.deliveryIn(context, original);
      });
    }
    else {
      const original = await this.records.communication(context, origin.eventId);
      if (!original) throw new MultimodalError("state_conflict", "原事件尚未持久确认");
      await this.services.core.communications.assertEvent(context, original.event);
      const delivery = await this.deliveryIn(context, original);
      switch (original.event.type) {
        case "supervision.requested": case "supervision.supplement.requested": case "supervision.reminded": {
          const { object, payload } = original.event;
          const enterpriseId = Id.parse(payload.enterpriseId);
          const operationId = await this.records.supervisionOperation(context, enterpriseId, object.objectId, Number(object.revision));
          const index = await this.records.operationIndex(context, operationId);
          items = await supervisionEventItems(context, { kind: "supervision", enterpriseId, operationId }, this.services, index, async () => delivery);
          break;
        }
        case "demand.submitted": case "inquiry.assigned": case "quote.ready":
          items = await orderEventItems(context, original, this.services, delivery, this.clock());
          if (!items.length && original.event.type === "demand.submitted") {
            const receipt = await readOrderEventReceiptIn(context, original);
            waiting = !receipt.records.some(row => row.kind === "inquiry");
          }
          break;
        case "support.assigned": case "support.assignment.accepted":
          items = await governanceEventItems(context, original, this.services, delivery); break;
        default: items = [];
      }
    }
    if (items.length > 20 || new Set(items.map(item => item.key)).size !== items.length)
      throw new MultimodalError("state_conflict", "原事件待办集合重复或越界");
    return { state: items.length ? "available" : waiting ? "waiting_assignment" : "not_applicable", items,
      storage: "original_business_objects", businessExecution: false };
  }
  async resolveInputIn(context: EventContext, inputRef: string) {
    const parsed = parseEventInputRef(inputRef), result = await this.readIn(context, parsed.origin);
    const item = result.items.find(value => value.target.id === parsed.targetId);
    if (!item) throw new MultimodalError("denied", "原事件目标已撤回、换责或当前不可见");
    return item;
  }
}
