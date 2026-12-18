/** T30把原C05持久批准附着到唯一通知事务；只核通知原版本/收据/接收行，不创建提案、Task、执行器或批准账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { assertLegacyMultimodalOperation } from "../../operation-index";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { CommunicationOperationRow } from "../postgres";
import { NotificationPreview, NotificationRecipient, SendNotification } from "./contracts";
import { matchNotificationPublicationVersions, publishingEventId } from "./events";
import { createPostgresPublishingApprovedCall, decodePublishingNotification, decodePublishingReceipt } from "./postgres";
import type { PublishingApprovalBinding, PublishingApprovalEffect, PublishingApprovedCall } from "./ports";
import { publishingReceiptReference } from "./service";
import { multimodalSql as mmSql } from "../../postgres-sql";


type Proposal = AiProposalPayloadDraft<string, string>;
/** 领域只读取所需定位字段；泛型保持完整原held及lease，不复制C05 DTO，也不把可选AI模型带入普通Core编译。 */
export interface PublishingApprovalReference {
  context: AiExecutionContext; taskId: string; actionId: string; proposalId: string; proposalRevision: number; businessIdempotencyKey: string;
}
type Material<Reference extends PublishingApprovalReference> = {
  principal: CorePrincipal; held: Reference; proposal: Proposal; command: SendNotification; preview: NotificationPreview;
};
/** 与原ApprovalEffectSource按结构兼容；Native及完整Reference由原attachEffect推断，领域只查询本Core原表。 */
export interface PublishingApprovalEffectSource<Reference extends PublishingApprovalReference, Native extends MultimodalSqlTransaction> {
  resolve(reference: Readonly<Reference>, binding: Readonly<PublishingApprovalBinding>, action: "execute" | "replay", native?: Native): Promise<AiExecutionContext>;
  assertCommitted(native: Native, binding: Readonly<PublishingApprovalBinding>, resultRef: string): Promise<void>;
}
export interface PublishingApprovalPersistence<Reference extends PublishingApprovalReference, Native extends MultimodalSqlTransaction> {
  attachEffect(reference: Reference, toolCode: string, source: PublishingApprovalEffectSource<Reference, Native>): PublishingApprovalEffect<Native>;
}
const same = (left: unknown, right: unknown) => requestFingerprint(left) === requestFingerprint(right);
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const materialHash = (value: { command: SendNotification; preview: NotificationPreview }) => requestFingerprint({
  version: "multimodal-notification-send-1", command: value.command, preview: value.preview
});
function contextIdentity(context: AiExecutionContext) {
  const { requestId: _request, authorizedAt: _authorized, ...identity } = context;
  return identity;
}
function assertContext(context: AiExecutionContext, principal: CorePrincipal) {
  if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, context, AI_EXECUTION_CONTEXT_SCHEMAS)
    || principal.audience !== "operator" || context.audience !== "operator" || context.actor.kind !== "user"
    || context.actor.userId !== principal.subjectId || context.scope.kind !== "tenant" || context.scope.tenantId !== principal.tenantId
    || !("access" in context) || context.access.locationScope.mode !== "all" || context.access.dataScope === "store"
    || context.access.dataScope === "organization" && !context.access.organizationId)
    denied("通知批准只能沿当前原用户、租户及完整地点范围办理");
}
function material<Reference extends PublishingApprovalReference>(input: Material<Reference>): Material<Reference> {
  const value: Material<Reference> = { principal: structuredClone(input.principal), held: structuredClone(input.held), proposal: structuredClone(input.proposal),
    command: SendNotification.parse(input.command), preview: NotificationPreview.parse(input.preview) };
  const { command, preview, held, proposal } = value, action = proposal.actions[0];
  assertContext(held.context, value.principal);
  if (command.enterpriseId !== preview.enterpriseId || command.draftId !== preview.draftId || command.expectedRevision !== preview.revision
    || command.previewHash !== requestFingerprint(preview) || preview.channel !== "in_app" || preview.channelStatus !== "available"
    || new Set(preview.recipientIds).size !== preview.recipientIds.length)
    conflict("原已审核通知、预览摘要或站内接收范围不符");
  if (proposal.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || proposal.audience !== "operator" || proposal.atomicity !== "single_action"
    || proposal.failurePolicy !== "stop_and_reconcile" || proposal.actions.length !== 1 || !same(proposal.scope, held.context.scope)
    || held.proposalId !== proposal.proposalId || held.proposalRevision !== proposal.revision || held.taskId !== proposal.taskId
    || held.actionId !== action.actionId || held.businessIdempotencyKey !== command.operationId
    || action.toolCode !== "multimodal.notification.send" || action.toolVersion !== "1" || !same(action.input, action.preview)
    || action.input.contentHash !== materialHash(value) || action.target.resourceType !== "multimodal-notification"
    || action.target.resourceId !== command.draftId || action.target.version !== String(command.expectedRevision))
    denied("原C05的Task、动作、操作号或持久通知材料不一致");
  return value;
}
function assertBinding(value: Material<PublishingApprovalReference>, binding: Readonly<PublishingApprovalBinding>) {
  if (!same(binding.principal, value.principal) || !same(binding.command, value.command)
    || binding.previewHash !== value.command.previewHash || binding.inputHash !== materialHash(value))
    denied("通知事务不能替换原批准的主体、命令或材料");
}

/** 回调必须由原宿主接当前Task/Run/Step/lease、Core和对象字段权威；此适配不提供恒真回退。
 * execute的提交前/后复权都须可核原审核版本；replay只读原结果，暂停、过期和无结果均不授重发权。 */
export type PublishingApprovalCurrentSource<Reference extends PublishingApprovalReference, Native extends MultimodalSqlTransaction> =
  Pick<PublishingApprovalEffectSource<Reference, Native>, "resolve">;

/** 原公共C05调用assertCommitted时传入caller Native；直接读取唯一operations和原通知版本/收件关系。 */
export function createPublishingApprovalEffectSource<Reference extends PublishingApprovalReference, Native extends MultimodalSqlTransaction>(
  input: Material<Reference> & { current: PublishingApprovalCurrentSource<Reference, Native> }
): PublishingApprovalEffectSource<Reference, Native> {
  const original = material(input);
  if (typeof input.current?.resolve !== "function") denied("通知原Task及当前业务批准权威未接入");
  const resolve = input.current.resolve.bind(input.current);
  return {
    async resolve(held, binding, action, native) {
      assertBinding(original, binding);
      if (!same(held, original.held)) denied("通知批准的原任务、租约或动作定位已变化");
      const context = structuredClone(await resolve(held, binding, action, native));
      assertContext(context, original.principal);
      if (!same(contextIdentity(context), contextIdentity(original.held.context))) denied("通知批准的当前授权范围已变化");
      return context;
    },
    async assertCommitted(native, binding, resultRef) {
      assertBinding(original, binding);
      const { principal, command, preview, proposal } = original;
      if (resultRef !== publishingReceiptReference(command.operationId)) conflict("通知C05消费没有返回唯一原操作引用");
      const rows = await native.$queryRaw<CommunicationOperationRow[]>(mmSql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,communications_result AS "communicationResult"
        FROM "multimodal_operations" WHERE tenant_id=${principal.tenantId} AND operation_id=${command.operationId} LIMIT 2`);
      if (rows.length !== 1) conflict("原通知操作尚未持久成立");
      // 旧收据正文不能代替全域唯一号；提交证明与原operation读取共用同一Native索引围栏。
      await assertLegacyMultimodalOperation(native, principal.tenantId, command.operationId, rows[0]);
      const receipt = decodePublishingReceipt(principal.tenantId, command.operationId, rows[0]);
      const fingerprint = requestFingerprint({ principal, permission: "notifications:publish", action: "notification.sent", input: command,
        proposal: [proposal.proposalId, proposal.revision] });
      if (!receipt || receipt.actorId !== principal.subjectId || receipt.fingerprint !== fingerprint || receipt.enterpriseId !== command.enterpriseId
        || receipt.communications.kind !== "notification" || receipt.communications.action !== "notification.sent"
        || receipt.communications.actorAudience !== "operator" || receipt.communications.id !== command.draftId
        || receipt.communications.revision !== command.expectedRevision + 1 || receipt.communications.state !== "in_app_recorded"
        || receipt.communications.channel !== "in_app" || receipt.communications.sourceVersion !== preview.sourceVersion
        || receipt.communications.recipients !== preview.recipientIds.length || !receipt.communications.eventId)
        return conflict("原通知收据与批准的版本、摘要或实际站内状态不符");
      const versions = await native.$queryRaw<Array<{ id: string; revision: number | bigint; body: unknown }>>(mmSql`SELECT id,revision,body
        FROM "multimodal_notification_versions" WHERE tenant_id=${principal.tenantId} AND id=${command.draftId}
          AND revision IN (${command.expectedRevision},${command.expectedRevision + 1}) ORDER BY revision`);
      if (versions.length !== 2) conflict("原通知的审核及发布版本尚未持久成立");
      const [reviewed, published] = versions.map(row => {
        const value = decodePublishingNotification(principal.tenantId, row);
        if (value.id !== command.draftId || value.enterpriseId !== command.enterpriseId)
          conflict("原通知正文与不可变版本索引不符");
        return value;
      });
      const publicationProof = matchNotificationPublicationVersions(reviewed, published, command.operationId, principal.subjectId);
      if (!publicationProof || reviewed.revision !== command.expectedRevision || publicationProof.review.previewHash !== command.previewHash || !same(publicationProof.review.preview, preview))
        return conflict("通知原发布没有使用此次批准的审核版本");
      const eventId = publishingEventId({ tenantId: principal.tenantId, enterpriseId: command.enterpriseId, operationId: command.operationId,
        type: "notification_published", record: { kind: "notification", id: command.draftId, revision: published.revision, state: "published" },
        occurredAt: publicationProof.publication.publishedAt });
      if (receipt.communications.eventId !== eventId) conflict("通知C05原收据与唯一发布事件不符");
      const received = await native.$queryRaw<Array<{ userId: string; audience: string }>>(mmSql`SELECT user_id AS "userId",audience FROM "multimodal_message_recipients"
        WHERE tenant_id=${principal.tenantId} AND event_id=${eventId} ORDER BY user_id,audience LIMIT 51`);
      const keys = (values: readonly NotificationRecipient[]) => values.map(value => JSON.stringify([value.userId, value.audience])).sort();
      const expectedRecipients = publicationProof.review.recipients.map(value => NotificationRecipient.parse(value));
      const actualRecipients = received.map(value => NotificationRecipient.parse(value));
      if (actualRecipients.length !== preview.recipientIds.length || !same(keys(actualRecipients), keys(expectedRecipients))
        || !same([...preview.recipientIds].sort(), expectedRecipients.map(value => value.userId).sort()))
        conflict("原站内接收行的完整集合与通知批准不符");
    }
  };
}

/** 只接原createPublicAiApprovalPersistence实例和held批准；调用方无需自行拼装或代填effect方法。 */
export function createPublishingC05ApprovedCall<Reference extends PublishingApprovalReference, Native extends MultimodalSqlTransaction>(input: Material<Reference> & {
  persistence: PublishingApprovalPersistence<Reference, Native>; current: PublishingApprovalCurrentSource<Reference, Native>;
}): PublishingApprovedCall {
  const original = material(input);
  if (typeof input.persistence?.attachEffect !== "function") denied("通知原C05持久消费未接入");
  const source = createPublishingApprovalEffectSource({ ...original, current: input.current });
  const effect = input.persistence.attachEffect(original.held, "multimodal.notification.send", source);
  return createPostgresPublishingApprovedCall<Native>({ context: original.held.context, proposal: original.proposal, command: original.command, effect });
}
