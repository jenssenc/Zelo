/** 核定的是企业数据所属组织。岗位、公共角色和 Core 分配仍由各自原入口办理。 */
import { z } from "zod";
import { EnterpriseSchema, Id, PlatformId, Revision } from "../enterprise-contracts";

export const OrganizationOption = z.object({id:PlatformId, code:z.string().min(1), name:z.string().min(1)}).strict();
export const OrganizationOptions = z.object({
  enterprise:EnterpriseSchema.pick({id:true,tenantId:true,legalName:true,creditCode:true,state:true,revision:true,organizationId:true}),
  options:OrganizationOption.array()
}).strict();
export const ConfirmOrganization = z.object({
  operationId:Id, expectedRevision:Revision, creditCode:EnterpriseSchema.shape.creditCode,
  organization:OrganizationOption, evidence:z.string().trim().min(1).max(1000)
}).strict();
export const OrganizationReceipt = z.object({
  tenantId:PlatformId, enterpriseId:Id, operationId:Id, previousOrganizationId:PlatformId.nullable(),
  revision:Revision, organization:OrganizationOption, confirmedAt:z.string().datetime()
}).strict();
export type OrganizationReceipt = z.infer<typeof OrganizationReceipt>;
export const OrganizationRecord = OrganizationReceipt.extend({ actorId:PlatformId, evidence:ConfirmOrganization.shape.evidence });
export type OrganizationRecord = z.infer<typeof OrganizationRecord>;
export const OrganizationLookup = z.discriminatedUnion("status",[
  z.object({status:z.literal("unavailable")}).strict(),
  z.object({status:z.literal("recorded"),receipt:OrganizationReceipt}).strict()
]);
export const AdministratorSearch = z.object({account:z.string().trim().min(1).max(191),expectedRevision:Revision}).strict();
export const AdministratorCandidate = z.object({
  enterpriseId:Id, revision:Revision, userId:PlatformId, name:z.string().min(1), organization:OrganizationOption
}).strict();
