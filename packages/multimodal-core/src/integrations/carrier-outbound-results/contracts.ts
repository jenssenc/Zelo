/** 原准备、出站观察与业务收据引用；不维护运输状态、AsyncJob状态或另一业务操作账。 */
import { z } from "zod";
import { Id, PlatformId, Revision } from "../../enterprise-contracts";
import { CarrierBusinessOutcome, CarrierCommand, CarrierObject, CarrierReference } from "../carriers/contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CarrierOutboundEvent, CarrierRemoteResult } from "../carriers/outbound";
const hash = z.string().regex(/^[a-f0-9]{64}$/), at = z.string().datetime({ offset: true });
export const OutboundResultBinding = z.object({ tenantId: PlatformId, enterpriseId: Id, connectionId: Id, connectionRevision: Revision,
  operationId: Id, outboxId: Id.nullable(), executionId: PlatformId, jobId: PlatformId, actionKey: PlatformId,
  kind: z.enum(["command", "event"]), eventId: PlatformId.nullable(), target: CarrierReference, mappingVersion: Revision,
  ruleId: PlatformId, ruleVersion: Revision, ruleHash: hash, action: CarrierReference, actorId: PlatformId, messageDigest: hash,
  command: z.object({ capability: CarrierReference, object: CarrierObject }).strict().nullable().default(null) }).strict();
export type OutboundResultBinding = z.infer<typeof OutboundResultBinding>;
export const OutboundDomainReceipt = z.object({ tenantId: PlatformId, enterpriseId: Id, operationId: Id, actorId: PlatformId, fingerprint: hash }).strict();
export const OutboundDomainResult = z.object({ receipt: OutboundDomainReceipt, outcome: CarrierBusinessOutcome }).strict();
export type OutboundDomainResult = z.infer<typeof OutboundDomainResult>;
export const OutboundResultSnapshot = z.object({ binding: OutboundResultBinding, revision: Revision, attempt: Revision,
  fence: z.number().int().nonnegative(), purpose: z.enum(["execute", "read_original_result"]), recordedAt: at,
  remote: CarrierRemoteResult, local: CarrierBusinessOutcome, domainReceipt: OutboundDomainReceipt.nullable() }).strict().superRefine((value, context) => {
    const b = value.binding, receipt = value.domainReceipt;
    if (value.remote.operationId !== b.operationId || value.remote.business && value.remote.business.originalOperationId !== b.operationId
      || value.local.originalOperationId !== b.operationId || b.executionId !== b.jobId || b.kind === "event" && (!b.eventId || !b.outboxId)
      || b.kind === "command" && b.outboxId !== null || b.kind === "event" && b.command !== null || receipt && (receipt.tenantId !== b.tenantId || receipt.enterpriseId !== b.enterpriseId
        || receipt.operationId !== b.operationId || receipt.actorId !== b.actorId) || !receipt && !["unknown", "unavailable"].includes(value.local.state))
      context.addIssue({ code: "custom", message: "双方观察须关联同一原作业、操作及真实领域收据" });
    const remote = value.remote.business, local = value.local;
    if (remote && remote.state === local.state && ["completed", "rejected"].includes(local.state)) {
      const keys = (result: typeof local) => result.records.map(ref => JSON.stringify([ref.type, ref.id, ref.revision, ref.state])).sort();
      if (JSON.stringify(keys(remote)) !== JSON.stringify(keys(local)) || JSON.stringify(remote.originalReference) !== JSON.stringify(local.originalReference))
        context.addIssue({ code: "custom", message: "双方终态对象或原引用不一致，不能登记为一致的业务结果" });
    }
  });
export type OutboundResultSnapshot = z.infer<typeof OutboundResultSnapshot>;
export const PreparedOutboundCommand = z.object({ binding: OutboundResultBinding, preparedAt: at, message: CarrierCommand,
  preparationHash: hash, approvalReference: PlatformId.nullable() }).strict().superRefine((value, context) => {
    const b = value.binding, message = value.message;
    const { requestDigest, ...request } = message;
    if (b.kind !== "command" || !b.command || b.operationId !== message.operationId || b.connectionId !== message.connection.id
      || b.connectionRevision !== message.connection.version || b.mappingVersion !== message.mappingVersion
      || requestFingerprint(b.command) !== requestFingerprint({ capability: message.capability, object: message.object })
      || b.messageDigest !== requestFingerprint({ kind: "command", value: message }) || requestFingerprint(request) !== requestDigest)
      context.addIssue({ code: "custom", message: "准备记录须保留准确的原命令、原号与固定范围" });
  });
export type PreparedOutboundCommand = z.infer<typeof PreparedOutboundCommand>;
/** 原事件的获权投影与稳定操作号在发送前固定，消息丢失后仍可沿原号核对。 */
export const PreparedOutboundEvent = z.object({ binding: OutboundResultBinding, preparedAt: at, message: CarrierOutboundEvent,
  preparationHash: hash, approvalReference: PlatformId.nullable() }).strict().superRefine((value, context) => {
    const b = value.binding, message = value.message;
    if (b.kind !== "event" || !b.outboxId || !b.eventId || b.command !== null || b.executionId !== b.jobId
      || b.operationId !== message.operationId || b.connectionId !== message.connection.id || b.connectionRevision !== message.connection.version
      || b.mappingVersion !== message.mappingVersion || b.eventId !== message.event.id || b.tenantId !== message.event.tenantId
      || b.messageDigest !== requestFingerprint({ kind: "event", value: message }))
      context.addIssue({ code: "custom", message: "事件准备须保留准确的原出站、事件投影与固定原号" });
  });
export type PreparedOutboundEvent = z.infer<typeof PreparedOutboundEvent>;
export const OutboundCommandResult = z.object({ firstRecordedAt: at, binding: OutboundResultBinding,
  prepared: PreparedOutboundCommand.nullable(), snapshot: OutboundResultSnapshot.nullable() }).strict().superRefine((value, context) => {
    if (!value.prepared && !value.snapshot || value.prepared && requestFingerprint(value.prepared.binding) !== requestFingerprint(value.binding)
      || value.snapshot && requestFingerprint(value.snapshot.binding) !== requestFingerprint(value.binding))
      context.addIssue({ code: "custom", message: "命令查询须来自同一原准备记录或原结果观察" });
  });
export type OutboundCommandResult = z.infer<typeof OutboundCommandResult>;
export interface OutboundCommandWindow { rows: OutboundCommandResult[]; complete: boolean; sourceCount: number }
/** 运输历史消费者取得同一原尝试的双方观察，不能用旧观察表示当前尝试已完成。 */
export const PersistedOutboundResult = z.object({ tenantId: PlatformId, enterpriseId: Id, connectionId: Id, connectionRevision: Revision,
  outboxId: Id, executionId: PlatformId, jobId: PlatformId, actionKey: PlatformId, operationId: Id,
  attempt: Revision, fence: z.number().int().nonnegative(), recordedAt: at, remote: CarrierRemoteResult, local: CarrierBusinessOutcome }).strict();
export type PersistedOutboundResult = z.infer<typeof PersistedOutboundResult>;
