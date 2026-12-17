/** HTTP 仅定位原企业和办理渠道，核准身份和目标账号均由服务端核实。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../enterprise-contracts";
import type { SubdomainHttpRoute } from "../subdomains/contracts";
import { ApplyStaff, StaffDecision, StaffLookup, StaffPage, StaffQuery, StaffReceipt, StaffView } from "./contracts";
import type { StaffApplicationService } from "./service";
import { OperationsRoster, OperationsRosterQuery, StaffHistory,StaffHistoryQuery } from "./contracts";
import { CheckStaffAccess, StaffAccess, PrepareAdministrator, StaffInvitationProgress, StaffNames, StaffMatch, StaffMatchResult } from "./contracts";

const scope = z.object({enterpriseId: Id}).strict();
const item = scope.extend({requestId: Id}), operation = scope.extend({operationId: Id});
const enterpriseDecision = StaffDecision.extend({action:z.enum(["withdraw","take_over"])});
const review = StaffDecision.extend({action:z.enum(["approve","bind_existing","assign_existing","return","sync"])});
const numeric = (v:unknown) => typeof v === "string" && /^(0|[1-9][0-9]*)$/.test(v) ? Number(v) : v;
const query = (input: unknown) => {
  const raw = z.object({ offset:z.unknown(),limit:z.unknown(),state:z.unknown().optional() }).strict().parse(input);
  return StaffQuery.parse({...raw,offset:numeric(raw.offset),limit:numeric(raw.limit)});
};
const base = {audience:"operator",purpose:"business",startsNewBusiness:false} as const;
export const STAFF_HTTP = {
  operationsStaffRoster:{...base,method:"GET",path:"enterprise-workspaces/profiles/:enterpriseId/members",
    permission:"platform-operations:read",summary:"按运营授权核对企业在岗与离岗关系",params:scope,
    query:OperationsRosterQuery,response:OperationsRoster},
  staffHistory:{...base,method:"GET",path:"enterprises/:enterpriseId/staff-requests/:requestId/history",
    permission:"members:manage",params:item,query:StaffHistoryQuery,response:StaffHistory,summary:"查看本企业员工开户办理历史"},
  staffReviewHistory:{...base,method:"GET",path:"staff-review/:enterpriseId/staff-requests/:requestId/history",
    permission:"onboarding:activate",params:item,query:StaffHistoryQuery,response:StaffHistory,summary:"核对原员工开通办理历史"},
  staffAccess:{...base,method:"POST",path:"enterprises/:enterpriseId/staff-access",permission:"members:manage",
    summary:"核对本企业在岗员工当前业务准入",params:scope,body:CheckStaffAccess,response:StaffAccess},
  staffMatch:{...base,method:"POST",path:"enterprises/:enterpriseId/staff-match",permission:"members:manage",
    summary:"核对本企业组织内已有业务分配的员工账号",params:scope,body:StaffMatch,response:StaffMatchResult},
  firstAdministratorPrepare:{...base,method:"POST",path:"staff-review/:enterpriseId/first-administrator",permission:"onboarding:activate",
    summary:"为已审核企业准备首位管理员账号，企业开通另行核实",params:scope,body:PrepareAdministrator,startsNewBusiness:true,response:StaffReceipt},
  staffNames: { ...base, method:"GET", path:"enterprises/:enterpriseId/staff-names", permission:"members:manage",
    summary:"核对本企业在岗成员姓名及公共账号状态", params:scope, query:z.object({}).strict(), response:StaffNames },
  staffList: { ...base, method:"GET", path:"enterprises/:enterpriseId/staff-requests", permission:"members:manage",
    summary:"企业员工开户申请列表", params:scope, query:StaffQuery, response:StaffPage },
  staffApply: { ...base, method:"POST", path:"enterprises/:enterpriseId/staff-requests", permission:"members:manage",
    summary:"提交员工开户申请", params:scope, body:ApplyStaff, startsNewBusiness:true, response:StaffReceipt },
  staffReviewList: { ...base, method:"GET", path:"staff-review", permission:"onboarding:activate",
    summary:"读取待核准和已办理的开户申请", query:StaffQuery, response:StaffPage },
  staffDetail: { ...base, method:"GET", path:"enterprises/:enterpriseId/staff-requests/:requestId", permission:"members:manage",
    summary:"查看本企业申请", params:item, response:StaffView },
  staffDecision: { ...base, method:"POST", path:"enterprises/:enterpriseId/staff-requests/:requestId/decision", permission:"members:manage",
    summary:"撤回本企业申请或接任离岗管理员的在办申请", params:item, body:enterpriseDecision, response:StaffReceipt },
  staffReceipt: { ...base, method:"GET", path:"enterprises/:enterpriseId/staff-requests/operations/:operationId", permission:"members:manage",
    summary:"核对企业原收据", params:operation, response:StaffLookup },
  staffReviewDetail: { ...base, method:"GET", path:"staff-review/:enterpriseId/staff-requests/:requestId", permission:"onboarding:activate",
    summary:"核对申请原件", params:item, response:StaffView },
  staffInvitationProgress: { ...base, method:"GET", path:"staff-review/:enterpriseId/staff-requests/:requestId/invitations/:approvalId",
    permission:"onboarding:activate", summary:"核对本次核准的原邀请进度", params:item.extend({approvalId:Id}),
    query:z.object({}).strict(), response:StaffInvitationProgress },
  staffReviewDecision: { ...base, method:"POST", path:"staff-review/:enterpriseId/staff-requests/:requestId/decision", permission:"onboarding:activate",
    summary:"核准邀请、核实已有账号、退回或同步原邀请", params:item, body:review, response:StaffReceipt },
  staffReviewReceipt: { ...base, method:"GET", path:"staff-review/:enterpriseId/staff-requests/operations/:operationId", permission:"onboarding:activate",
    summary:"核对开通原收据", params:operation, response:StaffLookup },
} as const satisfies Readonly<Record<string,SubdomainHttpRoute>>;

export function staffHandlers(service: StaffApplicationService) {
  const history=(reviewer:boolean)=>(p:CorePrincipal,params:unknown,input:unknown)=>{
    const {enterpriseId,requestId}=item.parse(params),q=z.record(z.unknown()).parse(input);
    return service.history(p,enterpriseId,requestId,reviewer,{...q,revision:numeric(q.revision),offset:numeric(q.offset)});
  };
  return {
    staffHistory:history(false),staffReviewHistory:history(true),
    operationsStaffRoster(p:CorePrincipal,params:unknown,input:unknown) {
      const q=z.record(z.unknown()).parse(input);
      return service.operationsRoster(p,scope.parse(params).enterpriseId,
        {...q,enterpriseRevision:numeric(q.enterpriseRevision),offset:numeric(q.offset),limit:numeric(q.limit)});
    },
    staffAccess(p:CorePrincipal,params:unknown,input:unknown) {
      return service.checkAccess(p,scope.parse(params).enterpriseId,input);
    },
    staffMatch(p:CorePrincipal,params:unknown,input:unknown) {
      return service.match(p,scope.parse(params).enterpriseId,input);
    },
    firstAdministratorPrepare(p:CorePrincipal,params:unknown,body:unknown) {
      return service.prepareAdministrator(p,scope.parse(params).enterpriseId,body);
    },
    staffNames(p:CorePrincipal,params:unknown,input:unknown) {
      STAFF_HTTP.staffNames.query.parse(input);
      return service.names(p,scope.parse(params).enterpriseId);
    },
    staffList(p: CorePrincipal, params: unknown, input: unknown) {
      const {enterpriseId:ent} = scope.parse(params);
      return service.page(p, ent, query(input));
    },
    staffApply(p: CorePrincipal, params: unknown, input: unknown) {
      const {enterpriseId:ent} = scope.parse(params);
      return service.apply(p, ent, input);
    },
    staffReviewList(p: CorePrincipal, input: unknown) {
      return service.page(p, null, query(input));
    },
    staffDetail(p: CorePrincipal, params: unknown) {
      const {enterpriseId:ent, requestId} = item.parse(params);
      return service.detail(p, ent, requestId, false);
    },
    staffDecision(p: CorePrincipal, params: unknown, input: unknown) {
      const {enterpriseId:ent, requestId} = item.parse(params);
      return service.decide(p, ent, requestId, enterpriseDecision.parse(input), false);
    },
    staffReceipt(p: CorePrincipal, params: unknown) {
      const {enterpriseId:ent, operationId} = operation.parse(params);
      return service.lookup(p, ent, operationId, false);
    },
    staffReviewDetail(p: CorePrincipal, params: unknown) {
      const {enterpriseId:ent, requestId} = item.parse(params);
      return service.detail(p, ent, requestId, true);
    },
    staffReviewDecision(p: CorePrincipal, params: unknown, input: unknown) {
      const {enterpriseId:ent, requestId} = item.parse(params);
      return service.decide(p, ent, requestId, review.parse(input), true);
    },
    staffInvitationProgress(p:CorePrincipal, params:unknown, query:unknown) {
      const route=STAFF_HTTP.staffInvitationProgress;
      const {enterpriseId,requestId,approvalId}=route.params.parse(params);
      route.query.parse(query);
      return service.invitationProgress(p,enterpriseId,requestId,approvalId);
    },
    staffReviewReceipt(p: CorePrincipal, params: unknown) {
      const {enterpriseId:ent, operationId} = operation.parse(params);
      return service.lookup(p, ent, operationId, true);
    },
  };
}
