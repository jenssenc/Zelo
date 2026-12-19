/** 所有参加者使用宿主原Native；无根事务、服务身份转人工身份、独立任务账或外部HTTP。 */
import type { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreServiceOperationScope, CoreServiceOperationTarget, ServiceIdentityLease, ServicePrincipal } from "@rental-os/core-contracts/service-identities";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest } from "../../service";
import type { Enterprise } from "../../enterprise-contracts";
import type { CarrierActionResponsibility, CarrierBusinessOutcome, CarrierCapability, CarrierCatalog, CarrierCommand, CarrierConnection, CarrierDefinition, CarrierDomainScope, CarrierInbox,
  CarrierMapping, CarrierOutbox, CarrierPageQuery, CarrierPermission, CarrierQuery, CarrierQueryResult, CarrierReceipt, CarrierSwitchReadiness } from "./contracts";
export type CarrierActor = { kind: "operator"; id: string } | { kind: "service"; id: string; credentialId: string | null };
export interface StoredCarrierReceipt extends CarrierReceipt { actor: CarrierActor; fingerprint: string }
export interface CarrierRepository {
  connection(id: string): Promise<CarrierConnection | undefined>;
  version(id: string, revision: number): Promise<CarrierConnection | undefined>;
  page(enterpriseId: string, query: CarrierPageQuery): Promise<{ rows: CarrierConnection[]; total: number }>;
  active(): Promise<CarrierConnection[]>;
  /** 最后一次启用的责任版本；停用/修订草稿不能解除已生效主办限制。 */
  governed(enterpriseId: string): Promise<CarrierConnection[]>;
  saveConnection(value: CarrierConnection, expectedRevision: number): Promise<void>;
  mapping(connectionId: string, id: string): Promise<CarrierMapping | undefined>;
  external(connectionId: string, mappingVersion: number, objectType: string, externalId: string): Promise<CarrierMapping | undefined>;
  local(connectionId: string, mappingVersion: number, objectType: string, localId: string): Promise<CarrierMapping | undefined>;
  mappings(connectionId: string, limit: number): Promise<CarrierMapping[]>;
  saveMapping(value: CarrierMapping, expectedRevision: number): Promise<void>;
  inboxKey(connectionId: string, operationId: string, externalRequestId: string, eventId?: string | null): Promise<CarrierInbox[]>;
  hasActivity(connectionId: string): Promise<boolean>;
  inbox(connectionId: string, limit: number): Promise<CarrierInbox[]>;
  creation(connectionId: string, mappingVersion: number, objectType: string, externalId: string): Promise<CarrierInbox | undefined>;
  appendInbox(value: CarrierInbox): Promise<void>;
  sequence(connectionId: string, objectType: string, externalId: string): Promise<number | null>;
  outbox(connectionId: string, limit: number): Promise<CarrierOutbox[]>;
  outboxEvent(connectionId: string, eventId: string): Promise<CarrierOutbox | undefined>;
  appendOutbox(value: CarrierOutbox): Promise<void>;
  retainEvent(eventId: string): Promise<boolean>;
  retainExecution(executionId: string): Promise<boolean>;
  operation(id: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredCarrierReceipt }>;
  /** joinOriginal仅扩已存在原领域收据同一行；领域写失败须整事务回滚，不能插第二个操作。 */
  saveReceipt(value: StoredCarrierReceipt, joinOriginal?: boolean): Promise<void>;
}
export interface CarrierStore extends Pick<EnterpriseRepository, "find" | "members"> { carriers: CarrierRepository }
export interface CarrierAccess extends EnterpriseAccess { carrierPermissions: readonly CarrierPermission[] }
export interface CarrierContext<Native> { native: Native; tenantId: string; store: CarrierStore }
export interface CarrierManagementContext<Native> extends CarrierContext<Native> { principal: CorePrincipal; access: CarrierAccess }
export interface CarrierExecution<Native> {
  /** 由原createPostgresMultimodalExecution传出同一Native及原授权，不在本模块实现第二run。 */
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: CarrierPermission }, work: (context: CarrierManagementContext<Native>) => Promise<T>): Promise<T>;
}
export interface CarrierServiceContext<Native> extends CarrierContext<Native> {
  lease: ServiceIdentityLease; connection: CarrierConnection;
  /** 历史恢复保留原connection，但当前范围收窄仍生效。 */
  currentConnection: CarrierConnection;
}
export interface CarrierDomainOperation<Native> {
  capability: CarrierCapability; title: string; input: z.ZodTypeAny;
  /** 平台主办命令或承运商主办事实导入，逐字段必须与连接登记一致。 */
  authority: "platform" | "carrier";
  /** 命令必需的静态责任；缺失不启用，协同模式逐creates/approves/confirms/corrects检查。 */
  responsibility?: CarrierActionResponsibility;
  /** 从原对象/原操作读取项目、模式、合同及服务范围；创建须读取已授权前置对象，不采用请求自报关系。
   * original_receipt传持久原命令头和payload=null，按operationId回读原账，不能重新解析/执行新命令。
   * 仅证明范围，不授经营权；原assertCurrentIn仍须核双方角色、原批准及协调授权的具体边界。 */
  scopeIn?(context: CarrierServiceContext<Native>, input: CarrierCommand | CarrierQuery, purpose: "business" | "original_receipt"): Promise<CarrierDomainScope>;
  /** 逐原领域对象/字段/批准复权，服务主体不能传成owner的CorePrincipal。 */
  assertCurrentIn(context: CarrierServiceContext<Native>, input: CarrierCommand | CarrierQuery, purpose: "business" | "original_receipt"): Promise<void>;
  invokeIn?(context: CarrierServiceContext<Native>, command: CarrierCommand, parsed: unknown): Promise<CarrierBusinessOutcome>;
  queryIn?(context: CarrierServiceContext<Native>, query: CarrierQuery, parsed: unknown): Promise<CarrierQueryResult>;
  /** 原领域输出schema保留金额/数量字符串、单位与空值；不由交换层猜测数值类型。 */
  queryResult?: z.ZodType<CarrierQueryResult>;
  assertQueryResultIn?(context: CarrierServiceContext<Native>, query: CarrierQuery, result: CarrierQueryResult): Promise<void>;
  /** 原领域确认创建对象；不能按结果数组顺序或名称猜测外部绑定。 */
  createdObjectIn?(context: CarrierServiceContext<Native>, command: CarrierCommand, outcome: CarrierBusinessOutcome): Promise<{ type: string; id: string; revision: number }>;
  readOriginalIn?(context: CarrierServiceContext<Native>, operationId: string): Promise<CarrierBusinessOutcome>;
  /** 同一Native验证原业务账已经保存operationId对应结果，防止回调返回空成功。 */
  assertRecordedIn?(context: CarrierServiceContext<Native>, outcome: CarrierBusinessOutcome): Promise<void>;
}
export interface CarrierSources<Native> {
  /** 保存草稿时核已填写的身份及原业务引用；空配置不因此取得启用权。 */
  assertDraftIn?(context: CarrierManagementContext<Native>, connection: CarrierConnection): Promise<void>;
  /** 原平台身份、账号与企业成员权威；不把存在的成员行当作有效账号。 */
  assertOwnerIn(context: CarrierContext<Native>, enterpriseId: string, ownerUserId: string): Promise<void>;
  /** 切回原人工主办只核企业与领域管理权，不要求故障厂商在线或新的外部凭据。 */
  assertManualAuthorityIn?(context: CarrierManagementContext<Native>, connection: CarrierConnection): Promise<void>;
  /** 普通后台读取服务身份原结果仍核原领域对象/字段；不借原service的写授权。 */
  readBusinessResultIn?(context: CarrierManagementContext<Native>, receipt: StoredCarrierReceipt): Promise<CarrierBusinessOutcome>;
  catalogIn?(context: CarrierManagementContext<Native>, enterpriseId: string): Promise<CarrierCatalog>;
  /** 出站能力须由静态厂商适配及原AsyncJob共同声明真实就绪。 */
  outboundReadinessIn?(context: CarrierContext<Native>, connection: CarrierConnection, capability: CarrierCapability): Promise<{ available: boolean; reason: string | null }>;
  /** 核静态target/credential/callback、原service identity范围、当前企业授权及映射协议；无网络。 */
  assertConnectionIn?(context: CarrierContext<Native>, connection: CarrierConnection, purpose: "enable" | "business" | "original_receipt"): Promise<void>;
  /** 必须包含原公共AsyncJob在途/unknown和领域未决；列表不完整时complete=false。 */
  switchingIn?(context: CarrierContext<Native>, connection: CarrierConnection): Promise<CarrierSwitchReadiness>;
  assertMappingIn?(context: CarrierManagementContext<Native>, connection: CarrierConnection, mapping: Pick<CarrierMapping, "objectType" | "localId" | "localRevision" | "externalId">): Promise<void>;
  assertGrantIn(context: CarrierContext<Native>, input: { managerUserId: string; ownerUserId: string; scope: Readonly<CoreServiceOperationScope> }): Promise<void>;
  assertServiceIn(context: CarrierContext<Native>, principal: ServicePrincipal, connection: CarrierConnection,
    scope: Readonly<CoreServiceOperationScope>, target: CoreServiceOperationTarget): Promise<void>;
  /** 原身份/回调策略核签名时间窗、已授权历史起点及限流；来源时间不是认证依据。 */
  assertEnvelopeIn(context: CarrierServiceContext<Native>, input: CarrierCommand | CarrierQuery): Promise<void>;
  /** 差异只沿原MM20待办参加者；缺接点时拒绝登记，不能假称已通知。 */
  discrepancyIn?(context: CarrierServiceContext<Native>, input: { inbox: CarrierInbox; code: string }): Promise<void>;
  /** 原MM20按连接+外部键+冲突摘要幂等登记；返回意味着原待办已在同事务持久化。 */
  conflictIn?(context: CarrierServiceContext<Native>, input: { command: CarrierCommand; original: readonly CarrierInbox[]; code: "external-key-conflict" }): Promise<void>;
}
export interface CarrierOutboundSources<Native> {
  /** 在原automation append锁内复核当前订阅与字段；不返回任意HTTP地址。 */
  authorizeIn(context: CarrierContext<Native>, connection: CarrierConnection, event: import("@rental-os/core-contracts/events").CoreEventEnvelope): Promise<{ allowed: boolean; sourceSystems: readonly string[]; fields: readonly string[] }>;
  /** 只绑定同事务原AutomationExecution/AsyncJob，不自造状态或attempt。缺接点保持held。 */
  enqueueIn?(context: CarrierContext<Native>, outbox: CarrierOutbox): Promise<{ executionId: string; jobId: string; actionKey: string }>;
}
export interface CarrierOriginalStorage {
  enterprise(id: string): Promise<Enterprise | undefined>;
  audit(value: StoredCarrierReceipt): Promise<void>;
  /** join前从原领域收据核同operation、tenant、enterprise和真实service主体。 */
  assertDomainReceipt(operationId: string, enterpriseId: string, actor: CarrierActor): Promise<void>;
}
export type CarrierDefinitionInput = CarrierDefinition;
