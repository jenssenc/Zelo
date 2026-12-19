/** 主体目录的显式HTTP合同；后台与后续客户/Agent消费者沿同一服务，不自动发布工具。 */
import { z } from "zod";
import { Id, ReceiptSchema, PartyPage, PartyQuery, PartySchema, SaveParty, PartyDecision, LinkCarrier, LinkCustomer, QualificationView,
  SaveQualification, VerifyQualification, AccountSchema, SaveAccount, VerifyAccount, CustomerMemberSchema, SetCustomerMember, SubjectQuery, type Permission } from "./contracts";
const scope = z.object({ enterpriseId: Id }).strict(), party = scope.extend({ partyId: Id }), object = scope.extend({ recordId: Id });
const business = { purpose: "business", startsNewBusiness: false } as const;
type Endpoint<Response extends z.ZodTypeAny, Params extends z.AnyZodObject> = typeof business & {
  method: "GET" | "POST"; path: string; permission: Permission; summary: string; params: Params; response: Response;
};
type Write<Body extends z.ZodTypeAny, Params extends z.AnyZodObject = typeof scope> = Endpoint<typeof ReceiptSchema, Params> & { body: Body };
type DirectoryHttp = {
  partyPage: Endpoint<typeof PartyPage, typeof scope> & { query: typeof PartyQuery };
  party: Endpoint<typeof PartySchema, typeof party>;
  saveParty: Write<typeof SaveParty>; decideParty: Write<typeof PartyDecision, typeof party>; linkCarrier: Write<typeof LinkCarrier, typeof party>;
  linkCustomer: Write<typeof LinkCustomer, typeof party>;
  qualifications: Endpoint<z.ZodArray<typeof QualificationView>, typeof scope> & { query: typeof SubjectQuery };
  saveQualification: Write<typeof SaveQualification>; verifyQualification: Write<typeof VerifyQualification, typeof object>;
  accounts: Endpoint<z.ZodArray<typeof AccountSchema>, typeof scope> & { query: typeof SubjectQuery };
  saveAccount: Write<typeof SaveAccount>; verifyAccount: Write<typeof VerifyAccount, typeof object>;
  customerMembers: Endpoint<z.ZodArray<typeof CustomerMemberSchema>, typeof party>; setCustomerMember: Write<typeof SetCustomerMember, typeof party>;
};
export const MULTIMODAL_DIRECTORY_HTTP: DirectoryHttp = {
  partyPage: { ...business, method: "GET", path: "enterprises/:enterpriseId/party-pages", permission: "parties:read", summary: "查询本企业客户或承运商", params: scope, query: PartyQuery, response: PartyPage },
  party: { ...business, method: "GET", path: "enterprises/:enterpriseId/parties/:partyId", permission: "parties:read", summary: "读取主体档案", params: party, response: PartySchema },
  saveParty: { ...business, method: "POST", path: "enterprises/:enterpriseId/parties", permission: "parties:manage", summary: "保存客户或承运商档案", params: scope, body: SaveParty, response: ReceiptSchema },
  decideParty: { ...business, method: "POST", path: "enterprises/:enterpriseId/parties/:partyId/state", permission: "parties:manage", summary: "启用停用主体或删除无引用草稿", params: party, body: PartyDecision, response: ReceiptSchema },
  linkCarrier: { ...business, method: "POST", path: "enterprises/:enterpriseId/parties/:partyId/link", permission: "parties:manage", summary: "据实核验外部承运商与入驻企业关联", params: party, body: LinkCarrier, response: ReceiptSchema },
  linkCustomer: { ...business, method: "POST", path: "enterprises/:enterpriseId/parties/:partyId/link-customer", permission: "parties:manage", summary: "人工核验本企业组织客户与已开通企业的关联", params: party, body: LinkCustomer, response: ReceiptSchema },
  qualifications: { ...business, method: "GET", path: "enterprises/:enterpriseId/qualifications", permission: "qualifications:read", summary: "读取主体资格与服务端有效期判断", params: scope, query: SubjectQuery, response: z.array(QualificationView) },
  saveQualification: { ...business, method: "POST", path: "enterprises/:enterpriseId/qualifications", permission: "qualifications:manage", summary: "保存资格凭证草稿", params: scope, body: SaveQualification, response: ReceiptSchema },
  verifyQualification: { ...business, method: "POST", path: "enterprises/:enterpriseId/qualifications/:recordId/review", permission: "qualifications:manage", summary: "记录人工资格核验或撤销依据", params: object, body: VerifyQualification, response: ReceiptSchema },
  accounts: { ...business, method: "GET", path: "enterprises/:enterpriseId/accounts", permission: "accounts:read", summary: "读取受权主体人工收付款账户", params: scope, query: SubjectQuery, response: z.array(AccountSchema) },
  saveAccount: { ...business, method: "POST", path: "enterprises/:enterpriseId/accounts", permission: "accounts:manage", summary: "保存主体账户草稿，不绑定支付通道", params: scope, body: SaveAccount, response: ReceiptSchema },
  verifyAccount: { ...business, method: "POST", path: "enterprises/:enterpriseId/accounts/:recordId/review", permission: "accounts:manage", summary: "记录人工账户核验或停用", params: object, body: VerifyAccount, response: ReceiptSchema },
  customerMembers: { ...business, method: "GET", path: "enterprises/:enterpriseId/parties/:partyId/members", permission: "customer-members:read", summary: "读取客户组织成员", params: party, response: z.array(CustomerMemberSchema) },
  setCustomerMember: { ...business, method: "POST", path: "enterprises/:enterpriseId/parties/:partyId/members", permission: "customer-members:manage", summary: "核对原账号后关联或撤销客户成员", params: party, body: SetCustomerMember, response: ReceiptSchema }
} as const;
