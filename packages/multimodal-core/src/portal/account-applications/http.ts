/** 前后台及 OpenAPI 共享已认证审核入口的领域合同，不引入数据库或 Nest。 */
import { z } from "zod";
import { BookDirectoryPage, BookDirectoryQuery } from "../../customer-profile/contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { Id, Revision } from "../../enterprise-contracts";
import { CarrierRegistration, PartyEnterpriseMatch, RegistrationQueue, ReviewVersion } from "./contracts";
import { ApplicantAccess, ApplicantProgress, ApplicantSubmission, ApplicantVersion, MyApplications, SubmitAccountApplication } from "./contracts";
import { CustomerAccountQuery, CustomerAccountPage } from "./customer-contracts";
import { RelationshipRecords, RelationshipRecordsQuery, MyOrganizations, MyRelationships, MyTransferOptions, OrganizationPageQuery, OrganizationKey, OrganizationRoster, OrganizationDecision, MemberTarget,
  OrganizationPreview, OrganizationLookup, OrganizationResult } from "./organization-contracts";
import { LinkLookup, LinkNumber, LinkPreview, LinkReceipt, MyLinks, SubmitLink, WithdrawLink } from "./link-contracts";
import { AccountBinding, AccountDetail, AccountLookup, AccountQuery, AccountQueue, AccountReceipt, AccountReview, BindingChoices } from "./contracts";

export const base="portal/account-applications", item=z.object({applicationNo:Id}).strict();
const common={purpose:"business",audience:"operator",permission:"onboarding:review",startsNewBusiness:false} as const;
const links="my/profile/customer-links";
const organizations=links+"/organizations";
const intake="my/profile/account-applications", operation=intake+"/operations/:operationId";
const self={purpose:"business",audience:"client",permission:"profile:read",startsNewBusiness:false} as const;
export const APPLICATION_HTTP = {
  addressBookDirectory:{...common,method:"GET",path:"profile/address-directory",permission:"addresses:read",
    query:BookDirectoryQuery,response:BookDirectoryPage,summary:"按企业任职与数据范围分页查看客户组织地址簿"},
  myAddressBookDirectory:{...self,method:"GET",path:"my/profile/address-directory",permission:"addresses:read",
    query:BookDirectoryQuery,response:BookDirectoryPage,summary:"按本人有效成员关系分页查看客户组织地址簿"},
  myRelationships:{...self,method:"GET",path:"my/profile/customer-relationships",query:OrganizationPageQuery,
    response:MyRelationships,summary:"本人当前货主身份及分项业务范围"},
  myRelationshipRecords:{...self,method:"GET",path:"my/profile/customer-relationships/records",query:RelationshipRecordsQuery,
    response:RelationshipRecords,summary:"按当前货主身份读取本人的合同或已发布报价"},
  myManagedOrganizations:{...self,method:"GET",path:organizations,query:OrganizationPageQuery,response:MyOrganizations,summary:"本人可管理的货主组织"},
  myTransferOptions:{...self,method:"GET",path:"my/profile/transfer-references",query:OrganizationPageQuery,
    response:MyTransferOptions,summary:"按本人财务授权分批读取对公账户引用"},
  myOrganizationRoster:{...self,method:"GET",path:organizations+"/members",query:OrganizationKey,response:OrganizationRoster,summary:"核对本组织在岗成员"},
  myOrganizationPreview:{...self,method:"POST",path:organizations+"/preview",body:MemberTarget,response:OrganizationPreview,summary:"核对本组织的本人申请或在岗关系"},
  myOrganizationDecision:{...self,method:"POST",path:organizations+"/decisions",permission:"profile:manage",body:OrganizationDecision,
    response:OrganizationResult,summary:"货主管理员核实加入或移除本组织成员"},
  myOrganizationReceipt:{...self,method:"GET",path:organizations+"/operations/:operationId",purpose:"original_receipt",
    params:z.object({operationId:Id}).strict(),response:OrganizationLookup,summary:"回查本人办理的组织成员授权结果"},
  partyEnterpriseMatch:{...common,method:"GET",permission:"parties:manage",
    path:"enterprises/:enterpriseId/parties/:partyId/enterprise-match",params:z.object({enterpriseId:Id,partyId:Id}).strict(),
    query:z.object({}).strict(),response:PartyEnterpriseMatch,summary:"按本企业客户或合作承运商档案核验同一入驻主体"},
  myApplicationAccess:{...self,method:"GET",path:intake+"/access",query:z.object({}).strict(),response:ApplicantAccess,summary:"核对本人递件及回查权限"},
  myApplications:{...self,method:"GET",path:intake,query:z.object({after:Id.optional()}).strict(),response:MyApplications,summary:"列出本人提交的主体申请"},
  myApplicationSubmit:{...self,method:"POST",path:intake,permission:"profile:manage",startsNewBusiness:true,
    body:SubmitAccountApplication,response:ApplicantSubmission,summary:"提交或补正本人申请"},
  myApplicationProgress:{...self,method:"GET",path:operation,params:z.object({operationId:Id}).strict(),
    response:ApplicantProgress,summary:"按本人原提交编号查询最新进度"},
  myApplicationVersion:{...self,method:"GET",path:operation+"/versions/:revision",params:z.object({operationId:Id,revision:Revision}).strict(),
    response:ApplicantVersion,summary:"查阅本人指定版本申请资料"},
  customerRegistrations:{...common,method:"GET",permission:"parties:manage",path:"enterprises/:enterpriseId/customer-registrations",
    params:z.object({enterpriseId:Id}).strict(),query:z.object({after:Id.optional()}).strict(),
    response:RegistrationQueue,summary:"核对货主指定本企业建档的已核准资料"},
  myCustomerLinks:{...self,method:"GET",path:links,query:z.object({after:LinkNumber.optional()}).strict(),response:MyLinks,summary:"查询本人客户关联申请"},
  submitCustomerLink:{...self,method:"POST",path:links,body:SubmitLink,response:LinkReceipt,
    permission:"profile:manage",startsNewBusiness:true,summary:"本人申请关联指定客户"},
  withdrawCustomerLink:{...self,method:"POST",path:links+"/withdraw",body:WithdrawLink,response:LinkReceipt,
    permission:"profile:manage",summary:"撤回本人待核关联申请"},
  customerLinkReceipt:{...self,method:"GET",path:links+"/operations/:operationId",purpose:"original_receipt",
    params:z.object({operationId:Id}).strict(),response:LinkLookup,summary:"读取本人关联申请原结果"},
  customerLinkPreview:{...common,method:"POST",permission:"customer-members:manage",
    path:"enterprises/:enterpriseId/parties/:partyId/member-link-preview",params:z.object({enterpriseId:Id,partyId:Id}).strict(),
    body:z.object({number:LinkNumber}).strict(),response:LinkPreview,summary:"核对本客户的本人关联申请"},
  customerAccountSearch:{...common,permission:"customer-members:read",method:"POST",
    path:"enterprises/:enterpriseId/customer-accounts/search",params:z.object({enterpriseId:Id}).strict(),
    body:CustomerAccountQuery,response:CustomerAccountPage,summary:"按获权客户关系查询货主账号"},
  operationsCustomerAccounts:{...common,permission:"platform-operations:read",method:"POST",
    path:"operations/customer-accounts/search",body:CustomerAccountQuery,response:CustomerAccountPage,
    summary:"运营按全部获权服务企业查询客户关系与账号"},
  accountCarrierRegistration:{...common,method:"GET",path:base+"/:applicationNo/registration",params:item,
    query:z.object({}).strict(),response:CarrierRegistration,summary:"核对已核准的入驻原件与现有企业登记"},
  accountApplicationSources:{...common,permission:"onboarding:activate",method:"GET",path:base+"/:applicationNo/binding-sources",
    params:item,query:z.object({revision:Revision,after:Id.optional()}).strict(),response:BindingChoices,summary:"查找已生效的原开通记录"},
  accountApplicationPage:{...common,method:"GET",path:base,query:AccountQuery,response:AccountQueue,summary:"读取官网主体申请"},
  accountApplicationDetail:{...common,method:"GET",path:base+"/:applicationNo",params:item,response:AccountDetail,summary:"核对官网申请原件"},
  accountReviewVersion:{...common,method:"GET",path:base+"/:applicationNo/versions/:revision",
    params:item.extend({revision:Revision}),query:z.object({currentRevision:Revision}).strict(),
    response:ReviewVersion,summary:"核对历史申请材料和本版差异"},
  accountApplicationReview:{...common,method:"POST",path:base+"/:applicationNo/review",params:item,body:AccountReview,response:AccountReceipt,summary:"核准、退补或驳回官网申请"},
  accountApplicationBind:{...common,permission:"onboarding:activate",method:"POST",path:base+"/:applicationNo/binding",params:item,
    body:AccountBinding,response:AccountReceipt,summary:"核实已完成的原企业开通或客户绑定"},
  accountApplicationReceipt:{...common,method:"GET",path:base+"/:applicationNo/operations/:operationId",params:item.extend({operationId:Id}),
    response:AccountLookup,summary:"核对原申请审核收据"}
} as const satisfies Record<string,SubdomainHttpRoute>;
