/** 项目目录只投影当前协调或本方真实合同关系，不开放其他企业报价、客户联系方式及财务。 */
import { z } from "zod";
import { ProjectCoordinationStatus, ProjectMode, TransportProjectSchema } from "./project-contracts";

export const ProjectDirectoryQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(), mode: ProjectMode.optional(), relation: z.enum(["all", "coordinated", "coordination_requests", "contract"]).default("all") }).strict();
export type ProjectDirectoryQuery = z.infer<typeof ProjectDirectoryQuery>;
export const EnterpriseProjectSummary = TransportProjectSchema.pick({ id: true, number: true, mode: true, state: true, revision: true, updatedAt: true }).extend({
  relations: z.array(z.enum(["lead", "coordinator", "coordination_recipient", "seller"])).min(1), ownContractCount: z.number().int().min(0),
  coordinationUntil: z.string().datetime().nullable(), coordinationStatus: ProjectCoordinationStatus.nullable().optional() }).strict();
export type EnterpriseProjectSummary = z.infer<typeof EnterpriseProjectSummary>;
export const EnterpriseProjectPage = z.object({ rows: z.array(EnterpriseProjectSummary), total: z.number().int().min(0) }).strict();
