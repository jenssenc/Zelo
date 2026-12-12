/** 项目HTTP定义由中心注册，处理器只调用原服务；完整计划及卖方视图分开，不给协调方财务权限。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ConfirmProjectPlan, ProjectCargoView, ProjectPlanPreparation, ProjectPlanSchema, ProjectPlansOverview, ProjectPlansReceiptSchema, ReceiveProjectCargo, ReserveProjectCargo, SaveProjectPlan, type ProjectPlansReceipt } from "./project-contracts";
import type { MultimodalProjectPlansService } from "./project-service";
import { EndCargoReservation } from "./contracts";
import { EnterpriseProjectPage, ProjectDirectoryQuery } from "../orders/project-directory-contracts";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), owned = enterprise.extend({ id: z.string().uuid() });
type Endpoint<Result extends z.ZodTypeAny> = { method: "GET" | "POST"; path: string; purpose: "business"; startsNewBusiness: boolean; permission: "plans:read" | "plans:manage" | "plans:confirm"; summary: string; response: Result };
type Write<Body extends z.ZodTypeAny> = Endpoint<typeof ProjectPlansReceiptSchema> & { body: Body; params: typeof enterprise | typeof owned };
export type ProjectPlansHttp = {
  projectPlansPage: Endpoint<typeof EnterpriseProjectPage> & { params: typeof enterprise; query: typeof ProjectDirectoryQuery };
  projectPlansOverview: Endpoint<typeof ProjectPlansOverview> & { params: typeof owned };
  projectPlansGet: Endpoint<typeof ProjectPlanSchema> & { params: typeof owned };
  projectPlansLedger: Endpoint<typeof ProjectCargoView> & { params: typeof owned };
  projectPlansPrepare: Endpoint<typeof ProjectPlanPreparation> & { params: typeof owned };
  projectPlansSave: Write<typeof SaveProjectPlan>; projectPlansConfirm: Write<typeof ConfirmProjectPlan>;
  projectPlansReceive: Write<typeof ReceiveProjectCargo>; projectPlansReserve: Write<typeof ReserveProjectCargo>;
  projectPlansRelease: Write<typeof EndCargoReservation>;
};
const read = { method: "GET", permission: "plans:read", purpose: "business", startsNewBusiness: false } as const;
const write = { method: "POST", purpose: "business", startsNewBusiness: true, response: ProjectPlansReceiptSchema } as const;
export const MULTIMODAL_PROJECT_PLANS_HTTP: ProjectPlansHttp = {
  projectPlansPage: { ...read, path: "enterprises/:enterpriseId/transport-projects", params: enterprise, query: ProjectDirectoryQuery, response: EnterpriseProjectPage, summary: "读取本企业当前获权协调或真实销售合同项目" },
  projectPlansOverview: { ...read, path: "enterprises/:enterpriseId/transport-projects/:id/plans", params: owned, response: ProjectPlansOverview, summary: "读取本企业项目计划及合同范围" },
  projectPlansGet: { ...read, path: "enterprises/:enterpriseId/project-plans/:id", params: owned, response: ProjectPlanSchema, summary: "获权协调方读取完整共同计划" },
  projectPlansLedger: { ...read, path: "enterprises/:enterpriseId/transport-projects/:id/cargo", params: owned, response: ProjectCargoView, summary: "读取项目唯一数量账或本方保管范围" },
  projectPlansPrepare: { ...read, path: "enterprises/:enterpriseId/transport-projects/:id/plan-preparation", params: owned, response: ProjectPlanPreparation, summary: "按真实合同范围准备共同计划首稿" },
  projectPlansSave: { ...write, permission: "plans:manage", path: "enterprises/:enterpriseId/project-plans", params: enterprise, body: SaveProjectPlan, summary: "获授权协调方保存共同计划草稿" },
  projectPlansConfirm: { ...write, permission: "plans:confirm", path: "enterprises/:enterpriseId/project-plans/:id/confirm", params: owned, body: ConfirmProjectPlan, summary: "逐真实合同卖方确认本方计划范围" },
  projectPlansReceive: { ...write, startsNewBusiness: false, permission: "plans:manage", path: "enterprises/:enterpriseId/project-cargo/receive", params: enterprise, body: ReceiveProjectCargo, summary: "按项目唯一来源登记真实首接" },
  projectPlansReserve: { ...write, permission: "plans:manage", path: "enterprises/:enterpriseId/project-cargo/reserve", params: enterprise, body: ReserveProjectCargo, summary: "按本合同和本段预留已实收项目货物" },
  projectPlansRelease: { ...write, startsNewBusiness: false, permission: "plans:manage", path: "enterprises/:enterpriseId/project-cargo/reservations/:id/release", params: owned, body: EndCargoReservation, summary: "释放本合同未交运单的原预留" }
};
type Read<Result> = (principal: CorePrincipal, params: unknown) => Promise<Result>;
type WriteHandler = (principal: CorePrincipal, params: unknown, body: unknown) => Promise<ProjectPlansReceipt>;
export interface ProjectPlansHttpHandlers {
  projectPlansPage: (principal: CorePrincipal, params: unknown, query: unknown) => Promise<Awaited<ReturnType<MultimodalProjectPlansService["page"]>>>;
  projectPlansOverview: Read<Awaited<ReturnType<MultimodalProjectPlansService["overview"]>>>;
  projectPlansGet: Read<Awaited<ReturnType<MultimodalProjectPlansService["plan"]>>>;
  projectPlansLedger: Read<Awaited<ReturnType<MultimodalProjectPlansService["ledger"]>>>;
  projectPlansPrepare: Read<Awaited<ReturnType<MultimodalProjectPlansService["prepare"]>>>;
  projectPlansSave: WriteHandler; projectPlansConfirm: WriteHandler; projectPlansReceive: WriteHandler; projectPlansReserve: WriteHandler; projectPlansRelease: WriteHandler;
}
export function createProjectPlansHttpHandlers(service: MultimodalProjectPlansService): ProjectPlansHttpHandlers {
  return {
    projectPlansPage: (principal, params, query) => {
      const value = z.record(z.unknown()).parse(query ?? {});
      for (const key of ["offset", "limit"]) if (typeof value[key] === "string" && /^\d+$/.test(value[key] as string)) value[key] = Number(value[key]);
      return service.page(principal, enterprise.parse(params).enterpriseId, ProjectDirectoryQuery.parse(value));
    },
    projectPlansOverview: (principal, params) => { const scope = owned.parse(params); return service.overview(principal, scope.enterpriseId, scope.id); },
    projectPlansGet: (principal, params) => { const scope = owned.parse(params); return service.plan(principal, scope.enterpriseId, scope.id); },
    projectPlansLedger: (principal, params) => { const scope = owned.parse(params); return service.ledger(principal, scope.enterpriseId, scope.id); },
    projectPlansPrepare: (principal, params) => { const scope = owned.parse(params); return service.prepare(principal, scope.enterpriseId, scope.id); },
    projectPlansSave: (principal, params, body) => service.plans.save(principal, enterprise.parse(params).enterpriseId, SaveProjectPlan.parse(body)),
    projectPlansConfirm: (principal, params, body) => { const scope = owned.parse(params); return service.plans.confirm(principal, scope.enterpriseId, scope.id, ConfirmProjectPlan.parse(body)); },
    projectPlansReceive: (principal, params, body) => service.cargo.receive(principal, enterprise.parse(params).enterpriseId, ReceiveProjectCargo.parse(body)),
    projectPlansReserve: (principal, params, body) => service.cargo.reserve(principal, enterprise.parse(params).enterpriseId, ReserveProjectCargo.parse(body)),
    projectPlansRelease: (principal, params, body) => { const scope = owned.parse(params); return service.cargo.release(principal, scope.enterpriseId, scope.id, EndCargoReservation.parse(body)); }
  };
}
