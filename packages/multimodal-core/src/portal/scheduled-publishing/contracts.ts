/** 定时发布纯Zod合同；复用原内容字段，不加载自动化运行时、知识/文件服务、Node或宿主。 */
import { z } from "zod";
import { Id, PlatformId } from "../../enterprise-contracts";
import { ContentDecision, PortalContent, PortalNote } from "../contracts";

export const SchedulePortalPublication = ContentDecision.pick({ operationId: true, expectedRevision: true, note: true })
  .extend({ publishOperationId: Id }).strict().refine(value => value.operationId !== value.publishOperationId, "预约与发布须使用不同的原操作号");
export type SchedulePortalPublication = z.infer<typeof SchedulePortalPublication>;
export const CancelPortalPublication = z.object({ operationId: Id, scheduleOperationId: Id, note: PortalNote }).strict()
  .refine(value => value.operationId !== value.scheduleOperationId, "取消须保留原预约号并使用本次原操作号");

export const ScheduledPublicationConfirmation = PortalContent.pick({ id: true, revision: true, tenantId: true, enterpriseId: true })
  .extend({ scheduleOperationId: Id, publishOperationId: Id, publisherId: PlatformId,
    approvedHash: z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/), publishAt: z.string().datetime({ precision: 3 }),
    confirmedAt: z.string().datetime({ precision: 3 }), note: PortalNote }).strict()
  .refine(value => value.scheduleOperationId !== value.publishOperationId && Date.parse(value.confirmedAt) < Date.parse(value.publishAt),
    "预约须在原发布时间前确认，且发布号不能替换预约号");
export type ScheduledPublicationConfirmation = z.infer<typeof ScheduledPublicationConfirmation>;
export const ScheduledPublicationBinding = z.object({ kind: z.literal("automation"), ruleId: z.string().regex(/^rule_[a-f0-9-]{36}$(?![\s\S])/),
  version: z.literal(1), definitionHash: z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/) }).strict();
export type ScheduledPublicationBinding = z.infer<typeof ScheduledPublicationBinding>;
