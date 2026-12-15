/** 项目交出准备的共享合同；只定义原预留和位置投影，不引入服务端执行或权限实现。 */
import { z } from "zod";
import { Id } from "./enterprise-contracts";
import { ProjectExecutionReference } from "./transport-plans/project-execution-contracts";
import { TransportQuantity, TransportRevision } from "./transport-resources/contracts";
export const ProjectHandoverQuery = z.object({ offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export const ProjectHandoverParams = z.object({ enterpriseId: Id, id: Id }).strict();
export const ProjectHandoverPreparation = z.object({ waybillId: Id, waybillRevision: TransportRevision,
  positions: z.array(z.object({ id: Id, revision: TransportRevision, lineId: Id, available: TransportQuantity }).strict()),
  total: z.number().int().min(0), rows: z.array(z.object({ id: Id, revision: TransportRevision, receiverEnterpriseId: Id,
    receiverLegalName: z.string(), receiverCommissionId: Id.nullable(), receiverExecution: ProjectExecutionReference,
    locationCode: z.string(), from: z.string().datetime(), until: z.string().datetime() }).strict()) }).strict();
export const MULTIMODAL_PROJECT_HANDOVER_HTTP = {
  projectHandoverPreparation: { method: "GET", path: "enterprises/:enterpriseId/project-handover-preparation/:id", permission: "handovers:read",
    purpose: "business", startsNewBusiness: false, summary: "交出方读取本项目运单的真实接收预留和可交位置", params: ProjectHandoverParams, query: ProjectHandoverQuery, response: ProjectHandoverPreparation }
} as const;
