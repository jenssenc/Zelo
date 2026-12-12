/** 交接预留和场站作业位置的共享合同；只定义原关系投影，不引入服务端执行或权限实现。 */
import { z } from "zod";
import { Id } from "./enterprise-contracts";
import { ProjectExecutionReference, ProjectTransferSnapshot } from "./transport-plans/project-execution-contracts";
import { TransportQuantity, TransportReference, TransportRevision } from "./transport-resources/contracts";
import { CargoQuantityUnit } from "./orders/contracts";
import { StationProcess } from "./handovers/station-contracts";
export const ProjectHandoverQuery = z.object({ offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export const ProjectHandoverParams = z.object({ enterpriseId: Id, id: Id }).strict();
export const ProjectHandoverPreparation = z.object({ waybillId: Id, waybillRevision: TransportRevision,
  positions: z.array(z.object({ id: Id, revision: TransportRevision, lineId: Id, available: TransportQuantity }).strict()),
  total: z.number().int().min(0), rows: z.array(z.object({ id: Id, revision: TransportRevision, receiverEnterpriseId: Id,
    receiverLegalName: z.string(), receiverCommissionId: Id.nullable(), receiverExecution: ProjectExecutionReference,
    locationCode: z.string(), from: z.string().datetime(), until: z.string().datetime() }).strict()) }).strict();
export const StationTaskPositionsQuery = ProjectHandoverQuery.extend({ expectedStayRevision: TransportRevision,
  process: StationProcess.exclude(["rework"]) }).strict();
/** 实存量只用于选原位置；领用、冻结和工序累计余量仍由原保存/排程服务计算。 */
export const StationTaskPositions = z.object({ stayId: Id, stayRevision: TransportRevision, node: TransportReference,
  projectTransfer: ProjectTransferSnapshot.optional(), process: StationTaskPositionsQuery.shape.process, arrived: z.boolean(),
  offset: z.number().int().min(0), limit: z.number().int().min(1).max(100), total: z.number().int().min(0),
  positions: z.array(z.object({ id: Id, revision: TransportRevision, lineId: Id, title: z.string(),
    quantity: TransportQuantity, unit: CargoQuantityUnit }).strict()).max(100) }).strict();
export const MULTIMODAL_PROJECT_HANDOVER_HTTP = {
  projectHandoverPreparation: { method: "GET", path: "enterprises/:enterpriseId/project-handover-preparation/:id", permission: "handovers:read",
    purpose: "business", startsNewBusiness: false, summary: "交出方读取本项目运单的真实接收预留和可交位置", params: ProjectHandoverParams, query: ProjectHandoverQuery, response: ProjectHandoverPreparation },
  stationTaskPositions: { method: "GET", path: "enterprises/:enterpriseId/station-task-positions/:id", permission: "handovers:read",
    purpose: "business", startsNewBusiness: false, summary: "接收企业按原存储任务读取卸货及站内工序的位置", params: ProjectHandoverParams,
    query: StationTaskPositionsQuery, response: StationTaskPositions }
} as const;
