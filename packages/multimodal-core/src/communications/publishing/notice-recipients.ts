/** 人工公告候选消费中心原接收人身份解析；不建立身份、订阅或授权账，不代替通知逐人字段预览。 */
import { MultimodalError } from "../../contracts";
import type { PublishingRecipientAuthority } from "../../publishing-sources";
import { NotificationRecipient } from "./contracts";
import type { PublishingSources } from "./ports";

export function createNoticeRecipientAuthority(resolveCurrent: PublishingRecipientAuthority): NonNullable<PublishingSources["noticeRecipient"]> {
  const denied = (): never => { throw new MultimodalError("denied", "当前接收人无权进入该公告范围"); };
  return async (context, input, enterpriseId) => {
    if (typeof resolveCurrent !== "function") throw new MultimodalError("state_conflict", "原接收人当前身份权威未接入");
    const recipient = NotificationRecipient.parse(input), current = await resolveCurrent(context, recipient);
    if (!current || current.principal.tenantId !== context.access.tenantId || current.access.tenantId !== context.access.tenantId
      || current.principal.subjectId !== recipient.userId || current.access.userId !== recipient.userId || current.principal.audience !== recipient.audience
      || !current.access.communicationPermissions.includes("messages:read")) return denied();
    if (enterpriseId === null) return;
    const { store, access, principal } = current, enterprise = await store.find(enterpriseId);
    if (!enterprise || enterprise.tenantId !== access.tenantId || principal.audience !== "operator") return denied();
    const scoped = access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId
      || access.dataScope === "organization" && access.organizationId !== null && enterprise.organizationId === access.organizationId;
    if (!scoped || !access.supervisionRead && !(await store.members(enterpriseId)).some(member => member.active && member.userId === access.userId)) return denied();
  };
}
