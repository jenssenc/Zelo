/** 地址参加原Native业务事务；原账号资料由公共身份提供同事务窄口，不保存第二份账号或验证状态。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest } from "../service";
import type { AccountChangeResult, AccountView, Address, AddressBook, AddressBookReference, AddressPolicy, AddressQuery,
  ProfilePermission, ProfileReceipt, SaveAccountProfile } from "./contracts";
export interface ProfileAccess extends EnterpriseAccess {
  profilePermissions: readonly ProfilePermission[];
  settlementPermissions?: readonly import("../settlements/contracts").SettlementPermission[];
}
export type ProfileStore = EnterpriseRepository & { customerProfile: CustomerProfileRepository };
export interface ProfileContext { principal: CorePrincipal; access: ProfileAccess; store: ProfileStore }
export interface ProfileExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: ProfilePermission }, work: (store: ProfileStore, access: ProfileAccess) => Promise<T>): Promise<T>;
}
export interface StoredProfileReceipt extends ProfileReceipt { actorId: string; fingerprint: string }
export interface ProfileOperations {
  operation(id: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredProfileReceipt }>;
  /** 中心将本结果接入唯一multimodal_operations及原审计；不得另插操作账。 */
  saveReceipt(receipt: StoredProfileReceipt): Promise<void>;
}
export interface CustomerProfileRepository extends ProfileOperations {
  bookDirectory?(access:ProfileAccess,audience:"client"|"operator",query:import("./contracts").BookDirectoryQuery):
    Promise<{total:number;rows:Array<{enterpriseId:string;customerId:string;canManage:boolean}>}>;
  /** 按本人有效岗位查 20 个组织，另取一项判断是否有后页。游标不参与授权。 */
  organizationKeys?(userId:string, purpose:"members"|"transfers"|"relationships", after?:{enterpriseId:string;partyId:string}):
    Promise<Array<{enterpriseId:string;partyId:string}>>;
  transferReference?(userId:string,target:import("./contracts").TransferTarget):Promise<import("./contracts").TransferVersion|undefined>;
  transferOperation?(userId:string,op:string):Promise<import("./contracts").TransferVersion|undefined>;
  appendTransferReference?(v:import("./contracts").TransferVersion,expectedRevision:number):Promise<void>;
  businessContact?(userId:string):Promise<import("./contracts").ContactVersion|undefined>;
  appendContact?(value:import("./contracts").ContactVersion,expectedRevision:number):Promise<void>;
  book(id: string): Promise<AddressBook | undefined>;
  saveBook(value: AddressBook, expectedRevision: number): Promise<void>;
  address(bookId: string, id: string): Promise<Address | undefined>;
  page(bookId: string, query: AddressQuery): Promise<{ rows: Address[]; total: number }>;
  saveAddress(value: Address, expectedRevision: number): Promise<void>;
  /** 只列原关系候选，服务仍逐个从MM02核当前状态/岗位/数据范围。 */
  customerBookCandidates(userId: string, audience: "client" | "operator", supervisor: boolean): Promise<Array<Extract<AddressBookReference, { kind: "customer" }>>>;
}
export interface AccountSources {
  /** 原账号最小投影，必须限定当前client本人；不返回令牌、证件原件或完整支付账户。 */
  readIn(context: ProfileContext): Promise<AccountView>;
  /** 原公共身份在caller Native执行允许字段与验证规则；不改密码、不建验证流程、不先提交另一个事务。 */
  saveIn?(context: ProfileContext, command: SaveAccountProfile): Promise<AccountChangeResult>;
}
export interface AddressRules { countries: readonly AddressPolicy[] }
export function profileAuditProjection(receipt: StoredProfileReceipt) {
  const addressRevision = receipt.profile.kind === "address" ? Number(receipt.profile.revision) : undefined;
  if (addressRevision !== undefined && (!/^[1-9][0-9]*$/u.test(receipt.profile.revision) || !Number.isSafeInteger(addressRevision)))
    throw new Error("地址原修订不可用于审计");
  // 公共身份版本可为摘要；不能伪转数字。账号审计定位这份不可变原操作，原身份版本仍在唯一收据中。
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    targetType: addressRevision === undefined ? "multimodal-account-operation" : "multimodal-address",
    targetId: addressRevision === undefined ? receipt.operationId : receipt.profile.id, revision: addressRevision ?? 1,
    state: receipt.profile.state, action: receipt.profile.action, fingerprint: receipt.fingerprint };
}
