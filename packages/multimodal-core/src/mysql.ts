/** MySQL私有仓储只访问multimodal表；原宿主先锁主体与授权，再锁本Core租户，提交前复权。 */
import { empty, sqltag as sql, type Sql } from "@prisma/client/runtime/library";
import { EnterpriseSchema, EnterpriseMemberSchema, MultimodalError, type Enterprise, type EnterpriseMember, type EnterpriseQuery } from "./contracts";
import { MysqlDirectoryRepository } from "./directory-mysql";
import { createPublishingRepository } from "./publishing-storage";
import { createSupportDraftRepository } from "./support-draft-storage";
import { decodeSupportReplyDraftReceipt } from "./communications/support-drafts/mysql";
import { decodePublishingReceipt } from "./communications/publishing/mysql";
import type { PublishingEvent } from "./communications/publishing/contracts";
import { decodePortalReceipt, MysqlPortalRepository } from "./portal/mysql";
import { decodeProfileReceipt, MysqlCustomerProfileRepository } from "./customer-profile/mysql";
import { PartySchema, QualificationSchema, AccountSchema, CustomerMemberSchema } from "./directory-contracts";
import type { EnterpriseAccess, MultimodalAccess, MultimodalExecution, MultimodalRepository, ExecutionRequest, StoredReceipt, StoredOperationReceipt } from "./service";
import { MysqlBillingRepository } from "./billing/mysql";
import { decodeBillingResult } from "./billing/receipts";
import { decodeTransportReceipt, MysqlTransportResourcesRepository } from "./transport-resources/mysql";
import { decodeSafetyReceipt, MysqlResourceSafetyRepository } from "./resource-safety/mysql";
import { decodeCommunicationReceipt, MysqlCommunicationRepository } from "./communications/mysql";
import type { CommunicationEvent } from "./communications/contracts";
import { MysqlBenefitsRepository } from "./benefits/mysql";
import { decodeBenefitsResult } from "./benefits/receipts";
import { decodeOrdersReceipt, MysqlOrdersRepository } from "./orders/mysql";
import { decodePlansReceipt, MysqlTransportPlansRepository } from "./transport-plans/mysql";
import { decodeWaybillReceipt, MysqlWaybillsRepository } from "./waybills/mysql";
import { decodeHandoversReceipt, MysqlHandoversRepository } from "./handovers/mysql";
import { decodeContainerReceipt, MysqlContainersRepository } from "./handovers/containers/mysql";
import { createWaybillSafetyImpacts } from "./waybills/facts";

import { MysqlSettlementRepository } from "./settlements/mysql";
import { decodeSettlementResult } from "./settlements/receipts";
import { MysqlInvoiceRepository } from "./invoices/mysql";
import { decodeInvoiceResult } from "./invoices/receipts";
import { MysqlReportingRepository } from "./reporting/mysql";
import { decodeReportingResult } from "./reporting/receipts";
import { createOperationsCaseRepository, decodeOperationsCaseReceipt } from "./operations-storage";
import { platformOperationsAuthority } from "./operations-sources";
import { isOperationsCaseReceipt } from "./service";
import { decodeProjectPlansReceipt } from "./transport-plans/project-mysql";

export interface MultimodalSqlTransaction {
  $queryRaw<T>(query: TemplateStringsArray | Sql, ...values: unknown[]): Promise<T>;
  $executeRaw(query: TemplateStringsArray | Sql, ...values: unknown[]): Promise<number>;
}
export interface MultimodalSqlClient<Tx extends MultimodalSqlTransaction> {
  $transaction<T>(work: (tx: Tx) => Promise<T>, options: { isolationLevel: "ReadCommitted" }): Promise<T>;
}
type EnterpriseRow = Omit<Enterprise, "revision" | "createdAt" | "updatedAt" | "reviewedAt"> & {
  revision: number | bigint; createdAt: Date; updatedAt: Date; reviewedAt: Date | null };
const columns = sql`e.id,e.tenant_id AS tenantId,e.legal_name AS legalName,e.credit_code AS creditCode,
  e.contact_name AS contactName,e.contact_phone AS contactPhone,e.evidence,e.created_by AS createdBy,
  e.organization_id AS organizationId,e.state,e.revision,e.review_note AS reviewNote,e.reviewed_by AS reviewedBy,
  e.reviewed_at AS reviewedAt,e.administrator_id AS administratorId,e.created_at AS createdAt,e.updated_at AS updatedAt`;
const decode = (row: EnterpriseRow): Enterprise => EnterpriseSchema.parse({ ...row, revision: Number(row.revision),
  createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), reviewedAt: row.reviewedAt?.toISOString() ?? null });

const repositoryNatives = new WeakMap<MultimodalRepository, MultimodalSqlTransaction>();
/** 仅接受原执行器构建的仓储，供宿主同Native当前身份参加者使用。 */
export function withMultimodalNative<T>(store: MultimodalRepository, work: (tx: MultimodalSqlTransaction) => Promise<T>): Promise<T> {
  const native = repositoryNatives.get(store); if (!native) throw new MultimodalError("denied", "仓储不属于当前原事务"); return work(native);
}
class MysqlEnterpriseRepository implements MultimodalRepository {
  readonly operationsCases: ReturnType<typeof createOperationsCaseRepository>;
  readonly supportReplyDrafts: ReturnType<typeof createSupportDraftRepository>;
  readonly publishing: ReturnType<typeof createPublishingRepository>;
  readonly portal: MysqlPortalRepository;
  readonly customerProfile: MysqlCustomerProfileRepository;
  readonly settlements: MysqlSettlementRepository;
  readonly invoices: MysqlInvoiceRepository;
  readonly reporting: MysqlReportingRepository;
  readonly directory: MysqlDirectoryRepository;
  readonly billing: MysqlBillingRepository;
  readonly transportResources: MysqlTransportResourcesRepository;
  readonly resourceSafety: MysqlResourceSafetyRepository;
  readonly communications: MysqlCommunicationRepository;
  readonly benefits: MysqlBenefitsRepository;
  readonly orders: MysqlOrdersRepository;
  readonly transportPlans: MysqlTransportPlansRepository;
  readonly waybills: MysqlWaybillsRepository;
  readonly handovers: MysqlHandoversRepository;
  readonly containers: MysqlContainersRepository;
  readonly transportImpacts: ReturnType<typeof createWaybillSafetyImpacts>;
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string,
    private readonly audit: (receipt: StoredOperationReceipt) => Promise<void>, private readonly writable: boolean, append?: (event: CommunicationEvent) => Promise<void>, appendPublishing?: (event: PublishingEvent) => Promise<void>) {
    repositoryNatives.set(this, tx);
    this.operationsCases = createOperationsCaseRepository(tx, tenantId, writable, audit);
    this.supportReplyDrafts = createSupportDraftRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.publishing = createPublishingRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit, append: appendPublishing });
    this.portal = new MysqlPortalRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.customerProfile = new MysqlCustomerProfileRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.settlements = new MysqlSettlementRepository(tx, tenantId, writable);
    this.invoices = new MysqlInvoiceRepository(tx, tenantId, writable);
    this.reporting = new MysqlReportingRepository(tx, tenantId, writable);
    this.directory = new MysqlDirectoryRepository(tx, tenantId, writable);
    this.billing = new MysqlBillingRepository(tx, tenantId, writable);
    this.transportResources = new MysqlTransportResourcesRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.resourceSafety = new MysqlResourceSafetyRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.communications = new MysqlCommunicationRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit, append });
    this.benefits = new MysqlBenefitsRepository(tx, tenantId, writable);
    this.orders = new MysqlOrdersRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.transportPlans = new MysqlTransportPlansRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit, projectAudit: audit });
    this.waybills = new MysqlWaybillsRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.handovers = new MysqlHandoversRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.containers = new MysqlContainersRepository(tx, tenantId, writable, { enterprise: id => this.find(id), audit });
    this.transportImpacts = createWaybillSafetyImpacts(this);
  }
  async flushCommunications() { await this.communications.flushEvents(); }
  private write() { if (!this.writable) throw new MultimodalError("denied", "只读事务不能办理业务"); }
  private own(value: Enterprise) { if (value.tenantId !== this.tenantId) throw new MultimodalError("denied", "对象不属于当前租户"); }
  async page(query: EnterpriseQuery, access: EnterpriseAccess) {
    const member = sql`(e.created_by=${access.userId} OR EXISTS (SELECT 1 FROM multimodal_enterprise_members m
      WHERE m.tenant_id=e.tenant_id AND m.enterprise_id=e.id AND m.user_id=${access.userId} AND m.active=TRUE))`;
    const scope = access.dataScope === "own" ? sql`AND e.created_by=${access.userId}`
      : access.dataScope === "organization" ? sql`AND e.organization_id=${access.organizationId}` : empty;
    // ACL先于筛选与分页；正文和总数来自同一语句，空末页仍返回正确total。
    const rows = await this.tx.$queryRaw<Array<EnterpriseRow & { total: number | bigint }>>(sql`
      WITH visible AS (SELECT ${columns} FROM multimodal_enterprises e WHERE e.tenant_id=${this.tenantId}
        ${access.globalRead ? empty : sql`AND ${member} ${scope}`}
        ${query.state ? sql`AND e.state=${query.state}` : empty}
        ${query.search ? sql`AND (LOCATE(${query.search},e.legal_name)>0 OR LOCATE(${query.search},e.credit_code)>0)` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY createdAt DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE
      ORDER BY page.createdAt DESC,page.id DESC`);
    if (!rows.length) throw new Error("企业分页缺少总数观察");
    return { total: Number(rows[0].total), rows: rows.flatMap(({ total: _total, ...row }) => row.id ? [decode(row)] : []) };
  }
  async find(id: string) {
    const rows = await this.tx.$queryRaw<EnterpriseRow[]>(sql`SELECT ${columns} FROM multimodal_enterprises e
      WHERE e.tenant_id=${this.tenantId} AND e.id=${id}`);
    return rows[0] && decode(rows[0]);
  }
  async findByCreditCode(code: string) {
    const rows = await this.tx.$queryRaw<EnterpriseRow[]>(sql`SELECT ${columns} FROM multimodal_enterprises e
      WHERE e.tenant_id=${this.tenantId} AND e.credit_code=${code}`);
    return rows[0] && decode(rows[0]);
  }
  async hasMembership(enterpriseId: string, userId: string) {
    const rows = await this.tx.$queryRaw<Array<{ user_id: string }>>`SELECT user_id FROM multimodal_enterprise_members
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND user_id=${userId} AND active=TRUE`;
    return rows.length === 1;
  }
  async members(enterpriseId: string) {
    const rows = await this.tx.$queryRaw<Array<Omit<EnterpriseMember, "active" | "revision" | "updatedAt"> & {
      active: boolean | number; revision: number | bigint; updatedAt: Date | null }>>`
      SELECT enterprise_id AS enterpriseId,user_id AS userId,role,active,evidence,revision,updated_at AS updatedAt
      FROM multimodal_enterprise_members WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} ORDER BY user_id`;
    return rows.map(row => EnterpriseMemberSchema.parse({ ...row, active: row.active === true || row.active === 1,
      revision: Number(row.revision), updatedAt: row.updatedAt?.toISOString() ?? null }));
  }
  async setMember(value: EnterpriseMember, expectedRevision: number) {
    this.write();
    if (!expectedRevision) {
      await this.tx.$executeRaw`INSERT INTO multimodal_enterprise_members (tenant_id,enterprise_id,user_id,role,active,evidence,revision,updated_at)
        VALUES (${this.tenantId},${value.enterpriseId},${value.userId},${value.role},${value.active},${value.evidence},${value.revision},${new Date(value.updatedAt!)})`;
    } else {
      const changed = await this.tx.$executeRaw`UPDATE multimodal_enterprise_members SET role=${value.role},active=${value.active},evidence=${value.evidence},
        revision=${value.revision},updated_at=${new Date(value.updatedAt!)} WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId}
        AND user_id=${value.userId} AND revision=${expectedRevision}`;
      if (changed !== 1) throw new MultimodalError("revision_conflict", "成员关系已变化");
    }
  }
  async insert(value: Enterprise) {
    this.write(); this.own(value);
    await this.tx.$executeRaw`INSERT INTO multimodal_enterprises
      (tenant_id,id,legal_name,credit_code,contact_name,contact_phone,evidence,created_by,organization_id,state,revision,
       review_note,reviewed_by,reviewed_at,administrator_id,created_at,updated_at)
      VALUES (${this.tenantId},${value.id},${value.legalName},${value.creditCode},${value.contactName},${value.contactPhone},
        ${value.evidence},${value.createdBy},${value.organizationId},${value.state},${value.revision},NULL,NULL,NULL,NULL,
        ${new Date(value.createdAt)},${new Date(value.updatedAt)})`;
  }
  async update(value: Enterprise, expectedRevision: number) {
    this.write(); this.own(value);
    const changed = await this.tx.$executeRaw`UPDATE multimodal_enterprises SET state=${value.state},revision=${value.revision},
      legal_name=${value.legalName},credit_code=${value.creditCode},contact_name=${value.contactName},contact_phone=${value.contactPhone},evidence=${value.evidence},
      review_note=${value.reviewNote},reviewed_by=${value.reviewedBy},reviewed_at=${value.reviewedAt ? new Date(value.reviewedAt) : null},
      administrator_id=${value.administratorId},updated_at=${new Date(value.updatedAt)}
      WHERE tenant_id=${this.tenantId} AND id=${value.id} AND revision=${expectedRevision}`;
    if (changed !== 1) throw new MultimodalError("revision_conflict", "企业资料已变化");
  }
  async activateAdministrator(enterpriseId: string, userId: string, evidence: string) {
    this.write();
    await this.tx.$executeRaw`INSERT INTO multimodal_enterprise_members (tenant_id,enterprise_id,user_id,role,active,evidence)
      VALUES (${this.tenantId},${enterpriseId},${userId},'administrator',TRUE,${evidence})`;
  }
  async receipt(operationId: string) {
    const receipt = await this.operationReceipt(operationId);
    if (receipt && (isOperationsCaseReceipt(receipt) || "profile" in receipt || "record" in receipt || "safety" in receipt || "communications" in receipt || "records" in receipt)) throw new MultimodalError("operation_conflict", "操作号已用于其他业务，请核对原结果");
    return receipt;
  }
  async operationReceipt(operationId: string): Promise<StoredOperationReceipt | undefined> {
    const rows = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; memberResult: unknown; partyResult: unknown; qualificationResult: unknown; accountResult: unknown; customerMemberResult: unknown; transportResult: unknown; billingResult: unknown; resourceSafetyResult: unknown; communicationResult: unknown; benefitsResult: unknown; ordersResult: unknown; plansResult: unknown; waybillResult: unknown; settlementResult: unknown; invoiceResult: unknown; reportingResult: unknown; handoverResult: unknown; containerResult: unknown; profileResult: unknown; portalResult: unknown }>>`
      SELECT actor_id AS actorId,fingerprint,enterprise_id AS enterpriseId,result,member_result AS memberResult,party_result AS partyResult,qualification_result AS qualificationResult,
      account_result AS accountResult,customer_member_result AS customerMemberResult,transport_result AS transportResult,billing_result AS billingResult,resource_safety_result AS resourceSafetyResult,
      communications_result AS communicationResult,benefits_result AS benefitsResult,orders_result AS ordersResult,plans_result AS plansResult,waybill_result AS waybillResult,settlement_result AS settlementResult,invoice_result AS invoiceResult,reporting_result AS reportingResult,handover_result AS handoverResult,container_result AS containerResult,customer_profile_result AS profileResult,portal_result AS portalResult FROM multimodal_operations
      WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`;
    if (!rows[0]) return;
    const domainResults = [rows[0].portalResult, rows[0].profileResult, rows[0].containerResult, rows[0].handoverResult, rows[0].settlementResult, rows[0].invoiceResult, rows[0].reportingResult, rows[0].transportResult, rows[0].billingResult, rows[0].resourceSafetyResult, rows[0].communicationResult, rows[0].benefitsResult, rows[0].ordersResult, rows[0].plansResult, rows[0].waybillResult,
      rows[0].memberResult, rows[0].partyResult, rows[0].qualificationResult, rows[0].accountResult, rows[0].customerMemberResult];
    if (domainResults.filter(value => value !== null).length > 1) throw new Error("原操作包含冲突的业务结果类型");
    const operationsCase = decodeOperationsCaseReceipt(this.tenantId, operationId, rows[0]);
    if (operationsCase) return operationsCase;
    if (rows[0].portalResult !== null) return decodePortalReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].profileResult !== null) return decodeProfileReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].containerResult !== null) return decodeContainerReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].handoverResult !== null) return decodeHandoversReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].waybillResult !== null) return decodeWaybillReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].plansResult !== null) return decodeProjectPlansReceipt(this.tenantId, operationId, rows[0]) ?? decodePlansReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].ordersResult !== null) return decodeOrdersReceipt(this.tenantId, operationId, rows[0]);
    if (rows[0].communicationResult !== null) {
      if ([rows[0].transportResult, rows[0].billingResult, rows[0].resourceSafetyResult, rows[0].memberResult, rows[0].partyResult, rows[0].qualificationResult, rows[0].accountResult, rows[0].customerMemberResult].some(value => value !== null))
        throw new Error("原操作包含冲突的业务结果类型");
      return decodeSupportReplyDraftReceipt(this.tenantId, operationId, rows[0]) ?? decodePublishingReceipt(this.tenantId, operationId, rows[0]) ?? decodeCommunicationReceipt(this.tenantId, operationId, rows[0]);
    }
    if (rows[0].resourceSafetyResult !== null) {
      if ([rows[0].transportResult, rows[0].billingResult, rows[0].memberResult, rows[0].partyResult, rows[0].qualificationResult, rows[0].accountResult, rows[0].customerMemberResult].some(value => value !== null))
        throw new Error("原操作包含冲突的业务结果类型");
      return decodeSafetyReceipt(this.tenantId, operationId, rows[0]);
    }
    if (rows[0].transportResult !== null) {
      if ([rows[0].billingResult, rows[0].memberResult, rows[0].partyResult, rows[0].qualificationResult, rows[0].accountResult, rows[0].customerMemberResult].some(value => value !== null))
        throw new Error("原操作包含冲突的业务结果类型");
      return decodeTransportReceipt(this.tenantId, operationId, rows[0]);
    }
    const enterprise = EnterpriseSchema.parse(rows[0].result); this.own(enterprise);
    if (enterprise.id !== rows[0].enterpriseId) throw new Error("原收据的企业索引不一致");
    const billing = decodeBillingResult(rows[0].billingResult, this.tenantId, enterprise.id);
    const benefits = decodeBenefitsResult(rows[0].benefitsResult, this.tenantId, enterprise.id);
    if (billing && [rows[0].memberResult, rows[0].partyResult, rows[0].qualificationResult, rows[0].accountResult, rows[0].customerMemberResult].some(value => value !== null))
      throw new Error("计费原操作包含冲突的目录结果");
    const settlement = decodeSettlementResult(rows[0].settlementResult, this.tenantId, enterprise.id);
    const invoice = decodeInvoiceResult(rows[0].invoiceResult, this.tenantId, enterprise.id);
    const reporting = decodeReportingResult(rows[0].reportingResult, this.tenantId, enterprise.id);
    const receipt = { operationId, actorId: rows[0].actorId, fingerprint: rows[0].fingerprint, enterprise,
      ...(settlement ? { settlement } : {}),
      ...(invoice ? { invoice } : {}),
      ...(reporting ? { reporting } : {}),
      ...(billing ? { billing } : {}),
      ...(benefits ? { benefits } : {}),
      ...(rows[0].memberResult !== null ? { member: EnterpriseMemberSchema.parse(rows[0].memberResult) } : {}),
      ...(rows[0].partyResult !== null ? { party: PartySchema.parse(rows[0].partyResult) } : {}),
      ...(rows[0].qualificationResult !== null ? { qualification: QualificationSchema.parse(rows[0].qualificationResult) } : {}),
      ...(rows[0].accountResult !== null ? { account: AccountSchema.parse(rows[0].accountResult) } : {}),
      ...(rows[0].customerMemberResult !== null ? { customerMember: CustomerMemberSchema.parse(rows[0].customerMemberResult) } : {}) };
    if (!receipt.actorId || !/^[a-f0-9]{64}$/.test(receipt.fingerprint)
      || [receipt.party, receipt.qualification, receipt.account].some(value => value && (value.tenantId !== this.tenantId || value.enterpriseId !== enterprise.id))
      || [receipt.member, receipt.customerMember].some(value => value && value.enterpriseId !== enterprise.id))
      throw new Error("原企业收据的主体资料或操作身份与索引不符");
    return receipt;
  }
  async saveReceipt(receipt: StoredReceipt) {
    this.write(); this.own(receipt.enterprise);
    await this.tx.$executeRaw`INSERT INTO multimodal_operations (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,member_result,party_result,qualification_result,account_result,customer_member_result,billing_result,benefits_result,settlement_result,invoice_result,reporting_result)
      VALUES (${this.tenantId},${receipt.operationId},${receipt.actorId},${receipt.fingerprint},${receipt.enterprise.id},${JSON.stringify(receipt.enterprise)},
        ${receipt.member ? JSON.stringify(receipt.member) : null},${receipt.party ? JSON.stringify(receipt.party) : null},
        ${receipt.qualification ? JSON.stringify(receipt.qualification) : null},${receipt.account ? JSON.stringify(receipt.account) : null},
        ${receipt.customerMember ? JSON.stringify(receipt.customerMember) : null},${receipt.billing ? JSON.stringify(decodeBillingResult(receipt.billing, this.tenantId, receipt.enterprise.id)) : null},
        ${receipt.benefits ? JSON.stringify(decodeBenefitsResult(receipt.benefits, this.tenantId, receipt.enterprise.id)) : null},
        ${receipt.settlement ? JSON.stringify(decodeSettlementResult(receipt.settlement, this.tenantId, receipt.enterprise.id)) : null},
        ${receipt.invoice ? JSON.stringify(decodeInvoiceResult(receipt.invoice, this.tenantId, receipt.enterprise.id)) : null},
        ${receipt.reporting ? JSON.stringify(decodeReportingResult(receipt.reporting, this.tenantId, receipt.enterprise.id)) : null})`;
    await this.audit(receipt);
  }
}
/** 原宿主同事务读取器及事件下游使用同一仓储；未给审计的只读仓储不能保存原收据。 */
export function createMysqlMultimodalRepository(tx: MultimodalSqlTransaction, tenantId: string, writable = false,
  original: { audit?(receipt: StoredOperationReceipt): Promise<void>; append?(event: CommunicationEvent): Promise<void>; appendPublishing?(event: PublishingEvent): Promise<void> } = {}) {
  return new MysqlEnterpriseRepository(tx, tenantId, original.audit ?? (async () => { throw new Error("原审计参加者未装配"); }), writable, original.append, original.appendPublishing);
}
export function createMysqlMultimodalExecution<Tx extends MultimodalSqlTransaction>(database: MultimodalSqlClient<Tx>, authority: {
  authorize(tx: Tx, request: ExecutionRequest): Promise<MultimodalAccess & { revalidate(): Promise<void> }>;
  audit(tx: Tx, receipt: StoredOperationReceipt): Promise<void>;
  event?(tx: Tx, event: CommunicationEvent): Promise<void>;
  publishingEvent?(tx: Tx, event: PublishingEvent): Promise<void>;
}): MultimodalExecution {
  return { run: (request, work) => database.$transaction(async tx => {
    const access = await authority.authorize(tx, request);
    if (access.tenantId !== request.principal.tenantId || access.userId !== request.principal.subjectId)
      throw new MultimodalError("denied", "原认证主体与同事务业务范围不一致");
    if (request.write) {
      await tx.$executeRaw`INSERT INTO multimodal_tenant_locks (tenant_id) VALUES (${access.tenantId}) ON DUPLICATE KEY UPDATE tenant_id=VALUES(tenant_id)`;
      await tx.$queryRaw`SELECT tenant_id FROM multimodal_tenant_locks WHERE tenant_id=${access.tenantId} FOR UPDATE`;
    } else {
      // 已有企业必有锁行。无数据时读取空集合；读取不制造初始化数据。
      await tx.$queryRaw`SELECT tenant_id FROM multimodal_tenant_locks WHERE tenant_id=${access.tenantId} FOR SHARE`;
    }
    const repository = createMysqlMultimodalRepository(tx, access.tenantId, Boolean(request.write), { audit: receipt => authority.audit(tx, receipt),
      ...(authority.event ? { append: event => authority.event!(tx, event) } : {}),
      ...(authority.publishingEvent ? { appendPublishing: event => authority.publishingEvent!(tx, event) } : {}) });
    const current = { ...access, principal: request.principal };
    // 原Auth只给角色；当前企业集合须在同一租户锁/事务内从正式登记读取，不能从请求或缓存带入。
    const operationsEnterpriseIds = current.operationsRead ? (await platformOperationsAuthority(repository, current)).enterpriseIds : undefined;
    const result = await work(repository, { ...current, operationsEnterpriseIds });
    await repository.flushCommunications();
    await access.revalidate(); return result;
  }, { isolationLevel: "ReadCommitted" }) };
}
