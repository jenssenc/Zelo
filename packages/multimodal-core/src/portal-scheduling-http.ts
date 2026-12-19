/** 原后台定时发布HTTP合同；只依赖纯schema，浏览器不加载自动化或数据库运行时。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "./enterprise-contracts";
import { PortalContent, PortalReceipt } from "./portal/contracts";
import { SchedulePortalPublication, CancelPortalPublication, ScheduledPublicationConfirmation, ScheduledPublicationBinding } from "./portal/scheduled-publishing/contracts";
import type { SubdomainHttpRoute } from "./subdomains/contracts";
import type { MultimodalService } from "./service";

export const PortalScheduleStatus = z.object({ confirmation: ScheduledPublicationConfirmation, binding: ScheduledPublicationBinding,
  receipt: PortalReceipt, publication: PortalReceipt.nullable(),
  current: PortalContent.pick({ id: true, revision: true, state: true, availability: true }),
  state: z.enum(["scheduled", "published", "unknown", "cancelled", "changed"]), due: z.boolean() }).strict();
export const PortalScheduleList = z.object({ rows: z.array(PortalScheduleStatus).max(100) }).strict();
const id = z.object({ id: Id }).strict(), operation = z.object({ scheduleOperationId: Id }).strict();
const read = { method: "GET", permission: "portal:read", purpose: "original_receipt", startsNewBusiness: false, audience: "operator" } as const;
export const PORTAL_SCHEDULING_HTTP = {
  portalScheduleConfirm: { method: "POST", path: "portal/content/:id/schedules", permission: "portal:publish", purpose: "business",
    startsNewBusiness: false, audience: "operator", params: id, body: SchedulePortalPublication, response: PortalReceipt, summary: "预约原已审核内容版本" },
  portalScheduleCancel: { method: "POST", path: "portal/schedules/cancel", permission: "portal:read", purpose: "business",
    startsNewBusiness: false, audience: "operator", body: CancelPortalPublication, response: PortalReceipt, summary: "停用本人原预约，保留已派发结果" },
  portalScheduleRead: { ...read, path: "portal/schedules/:scheduleOperationId", params: operation, response: PortalScheduleStatus, summary: "核对本人原内容预约和发布结果" },
  portalContentSchedules: { ...read, path: "portal/content/:id/schedules", params: id, response: PortalScheduleList, summary: "读取当前获权内容的本人预约" }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createPortalSchedulingHttpHandlers(service: Pick<MultimodalService, "scheduledPublishing">) {
  return {
    portalScheduleConfirm: (principal: CorePrincipal, params: unknown, body: unknown) => service.scheduledPublishing.confirm(principal, id.parse(params).id, SchedulePortalPublication.parse(body)),
    portalScheduleCancel: (principal: CorePrincipal, body: unknown) => service.scheduledPublishing.cancel(principal, CancelPortalPublication.parse(body)),
    portalScheduleRead: (principal: CorePrincipal, params: unknown) => service.scheduledPublishing.read(principal, operation.parse(params).scheduleOperationId),
    portalContentSchedules: (principal: CorePrincipal, params: unknown) => service.scheduledPublishing.forContent(principal, id.parse(params).id)
  };
}
