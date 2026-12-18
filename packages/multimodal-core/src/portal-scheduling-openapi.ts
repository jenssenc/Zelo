/** 仅投影已登记定时合同的文档形状；原操作号与时间交叉校验仍由同一运行时schema执行。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import { SchedulePortalPublication, CancelPortalPublication, ScheduledPublicationConfirmation } from "./portal/scheduled-publishing/contracts";
import { PortalScheduleList, PortalScheduleStatus } from "./portal-scheduling-http";

export function portalSchedulingOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === SchedulePortalPublication) return { ...coreOpenApiSchema(SchedulePortalPublication.innerType()),
    description: "预约号与实际发布号必须不同，原服务核准确审核版本及未来整分钟时间。" };
  if (schema === CancelPortalPublication) return { ...coreOpenApiSchema(CancelPortalPublication.innerType()),
    description: "本次取消号与原预约号必须不同；取消不证明已派发结果已回滚。" };
  if (schema === ScheduledPublicationConfirmation) return { ...coreOpenApiSchema(ScheduledPublicationConfirmation.innerType()),
    description: "原确认须早于发布时间，预约号与发布号不同；历史结果不按当前内容重算。" };
  if (schema === PortalScheduleStatus) {
    const value = coreOpenApiSchema(PortalScheduleStatus.omit({ confirmation: true }));
    (value.properties as Record<string, unknown>).confirmation = portalSchedulingOpenApiSchema(ScheduledPublicationConfirmation);
    value.required = [...value.required as string[], "confirmation"];
    return value;
  }
  if (schema === PortalScheduleList) return { type: "object", additionalProperties: false, required: ["rows"],
    properties: { rows: { type: "array", maxItems: PortalScheduleList.shape.rows._def.maxLength!.value,
      items: portalSchedulingOpenApiSchema(PortalScheduleStatus) } } };
  return undefined;
}
