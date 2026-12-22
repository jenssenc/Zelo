/** 只对获权管理员开放，工单责任与接手确认均沿原客服域。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { CommunicationReceipt, CommunicationReceiptLookup } from "../communications/contracts";
import type { SubdomainHttpRoute } from "../subdomains/contracts";
import { HandoffCommand, HandoffPage, HandoffQuery } from "./contracts";
import { StaffStationQuery, StaffStationPage } from "./station-contracts";
const params=z.object({enterpriseId:Id}).strict(),path="enterprises/:enterpriseId/employee-handoffs";
const base={audience:"operator",purpose:"business",permission:"members:manage",startsNewBusiness:false} as const;
export const EMPLOYEE_HANDOFF_HTTP={
  employeeStationTasks:{...base,method:"GET",params,path:path+"/station-tasks",query:StaffStationQuery,
    response:StaffStationPage,summary:"读取本企业成员尚未结束的原场站指派"},
  employeeHandoffList:{...base,method:"GET",params,path,query:HandoffQuery,response:HandoffPage,summary:"查看本企业在岗或离岗人员待移交的客服工单"},
  employeeHandoff:{...base,method:"POST",params,path,body:HandoffCommand,response:CommunicationReceipt,summary:"转交离岗人员的客服工单并等待确认"},
  employeeHandoffReceipt:{...base,method:"GET",params:params.extend({operationId:Id}),path:path+"/operations/:operationId",
    response:CommunicationReceiptLookup,summary:"核对本企业原移交收据"}
} as const satisfies Record<string,SubdomainHttpRoute>;
