import { crmPlatformData } from "./platform-data-port";
/** 后台导入沿原成员/角色读取与Core准入，固定委托不签发operator会话。
 * 原领域服务收到的身份只用于归属；其事务/授权参加者固定为本行已核委托，不能处理任意HTTP命令。 */
import type { CorePrincipal, CoreBinding } from "@rental-os/core-contracts";
import { isCoreVersionSupported, MemberCoreAssignmentSchema } from "@rental-os/core-contracts";
import type { PlatformCoreAccess, PlatformCoreBusinessAudit, PlatformCoreTransaction, PlatformCoreUsers } from "@rental-os/platform-core-host";
import type { AutomationIdentityReader } from "@rental-os/platform-server/automation";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import { lockCrmServiceMember } from "./collaboration-services";
import { CrmCustomerService, crmCustomerCommandFingerprint } from "./customer-service";
import { createPostgresCrmCustomerExecution, PostgresCrmCustomerRepository, type CrmCustomerPostgresAuthority } from "./customer-postgres";
import { CrmContactService, crmContactCommandFingerprint } from "./contact-service";
import { createPostgresCrmContactExecution, PostgresCrmContactRepository } from "./contact-postgres";
import { CrmLeadService } from "./lead-service";
import { createPostgresCrmLeadExecution } from "./lead-postgres";
import { CreateCrmCustomerSchema } from "./customer-contracts";
import { CreateCrmLeadSchema } from "./lead-contracts";
import { CreateCrmContactSchema } from "./contact-contracts";
import type { CrmCustomerExecutionRequest } from "./customer-ports";
import type { CrmImportStoredRow, CrmImportRowResult } from "./import-contracts";
import { CrmImportResolvedActionSchema, CrmImportStoredResultSchema, type CrmImportExecution, type CrmImportExecutionCandidate,
  type CrmImportWorkerLease, type CrmImportExecutionRow, type CrmImportResolvedAction, type CrmImportStoredResult } from "./import-execution-contracts";
import { readCrmImportSources } from "./import-preview";

export type CrmImportWorkerAuthorize<Tx> = (tx: Tx, candidate: CrmImportExecutionCandidate,
  purpose: "business" | "original_receipt") => Promise<CrmImportWorkerLease>;
export function createCrmImportWorkerAuthority<Tx extends PlatformCoreTransaction>(input: {
  users: AutomationIdentityReader<Tx>; access: PlatformCoreAccess<Tx>;
}): CrmImportWorkerAuthorize<Tx> {
  return async (tx, candidate, purpose) => {
    let signature: string | undefined, binding: CoreBinding | undefined;
    const verify = async () => {
      const user = await lockCrmServiceMember(tx, input.users, { tenantId: candidate.tenantId, userId: candidate.ownerId });
      const has = (code: string) => hasEffectivePermission(user.permissions, code);
      if (!["own", "all"].includes(user.dataScope) || !has("crm:data:import")) throw new CrmError("denied", "导入发起成员已失去执行资格");
      if (purpose === "business") { await input.access.requireMember(tx, user, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID); }
      else {
        const [row] = await crmPlatformData(tx).readCrmMemberAssignment2<Array<{ state: string; revision: number | bigint; operationId: string }>>([candidate.tenantId, CRM_CORE_ID, candidate.ownerId]);
        const assignment = row && MemberCoreAssignmentSchema.parse({ ...row, tenantId: candidate.tenantId, coreId: CRM_CORE_ID,
          userId: candidate.ownerId, revision: Number(row.revision) });
        if (!assignment || assignment.state !== "assigned") throw new CrmError("denied", "导入原操作的成员资格已撤回");
      }
      const current = await input.access.binding(tx, { tenantId: candidate.tenantId, coreId: CRM_CORE_ID });
      if (!current || current.container || !isCoreVersionSupported(current.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.29" })
        || binding && requestFingerprint(current) !== requestFingerprint(binding)) throw new CrmError("denied", "导入执行绑定或数据版本不可用");
      const canRead = { lead: has("crm:lead:read"), customer: has("crm:customer:read"), contact: has("crm:customer:read") && has("crm:contact:read") };
      const canCreate = { lead: canRead.lead && has("crm:lead:create"), customer: canRead.customer && has("crm:customer:create"),
        contact: canRead.contact && has("crm:contact:create") };
      const next = requestFingerprint([user.id, user.tenantId, user.isActive, user.mustChangePassword, user.dataScope, canRead, canCreate, current]);
      if (signature && signature !== next) throw new CrmError("denied", "导入提交前的成员资格已变化");
      signature = next; binding = current;
      return { tenantId: user.tenantId, userId: user.id, bindingId: current.bindingId, bindingRevision: current.revision, canRead, canCreate,
        revisionDataAvailable: isCoreVersionSupported(current.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.30" }) };
    };
    return { ...await verify(), revalidate: async () => { await verify(); } };
  };
}

export function createCrmImportDomainParticipant<Tx extends PlatformCoreTransaction>(tx: Tx, run: Pick<CrmImportExecution, "tenantId" | "ownerId">,
  lease: CrmImportWorkerLease, input: { users: PlatformCoreUsers<Tx> & AutomationIdentityReader<Tx>;
    access: PlatformCoreAccess<Tx>; audit: PlatformCoreBusinessAudit<Tx>; customerCreated?: CrmCustomerPostgresAuthority<Tx>["created"] }) {
  // 不调用ALS或公共会话权威；该结构只将已核成员写入原领域归属和收据。
  const principal: CorePrincipal = { tenantId: run.tenantId, subjectId: run.ownerId, audience: "operator" };
  const database = { $transaction: <T>(work: (transaction: Tx) => Promise<T>) => work(tx) };
  const assertActor = async (request: CrmCustomerExecutionRequest, domain: "customer" | "contact") => {
    if (request.principal !== principal || !["read", "create"].includes(request.action)
      || request.mutation !== (request.action === "create") || request.purpose === "original_receipt" && request.action !== "read"
      || !lease.canRead[domain] || request.action === "create" && !lease.canCreate[domain])
      throw new CrmError("denied", "导入参加者只允许原行的本人读取或创建");
    const verify = async () => { await lease.revalidate(); if (request.action === "create") await input.access.requireNewBusiness(tx, run.tenantId); };
    await verify(); return { tenantId: run.tenantId, userId: run.ownerId, scope: "own" as const, revalidate: verify };
  };
  const customerExecution = createPostgresCrmCustomerExecution(database, {
    created: input.customerCreated,
    authorize: async (_tx, request) => { if (_tx !== tx) throw new CrmError("denied", "导入不能更换领域事务"); return assertActor(request, "customer"); },
    audit: (same, receipt) => input.audit.recordCoreBusinessReceipt(same, { tenantId: run.tenantId, userId: run.ownerId,
      coreId: CRM_CORE_ID, targetType: "crm-customer", targetId: receipt.customerId, operationId: receipt.operationId,
      revision: receipt.revision, fingerprint: receipt.fingerprint, state: receipt.action })
  });
  const contactExecution = createPostgresCrmContactExecution(database, {
    authorize: async (_tx, request) => { if (_tx !== tx) throw new CrmError("denied", "导入不能更换关系事务"); return assertActor(request, "contact"); },
    audit: (same, _tenant, { result, fingerprint }) => input.audit.recordCoreBusinessReceipt(same, { tenantId: run.tenantId, userId: run.ownerId,
      coreId: CRM_CORE_ID, targetType: "crm-contact", targetId: result.contactId, operationId: result.operationId,
      revision: result.revision, fingerprint, state: result.action })
  });
  const leadExecution = createPostgresCrmLeadExecution({ database, ...input, authorize: async (same, request) => {
    if (same !== tx || request.principal !== principal || !["read", "create"].includes(request.action) || !lease.canRead.lead
      || request.action === "create" && (request.purpose !== "business" || !lease.canCreate.lead))
      throw new CrmError("denied", "导入参加者只允许本人线索的原行创建或核对");
    const verify = async () => { await lease.revalidate(); if (request.action === "create") await input.access.requireNewBusiness(tx, run.tenantId); };
    await verify(); return { tenantId: run.tenantId, userId: run.ownerId, readTenant: false, assignTenant: false,
      assign: false, readPool: false, claim: false, returnPool: false, revalidate: verify };
  } });
  const customers = new CrmCustomerService(customerExecution), contacts = new CrmContactService(contactExecution), leads = new CrmLeadService(leadExecution);
  const customerRepository = new PostgresCrmCustomerRepository(tx, run.tenantId, async () => { throw Error("Import projection cannot write customer"); });
  const contactRepository = new PostgresCrmContactRepository(tx, run.tenantId, async () => { throw Error("Import projection cannot write contact"); });
  const ownCustomer = async (id: string, revision: number, kind?: "person" | "organization") => {
    const current = await customerRepository.customer(id, run.ownerId);
    if (!current || current.id !== id || current.archived || kind && current.kind !== kind) throw new CrmError("not_found", "原行客户已不在本人有效范围");
    if (current.revision !== revision) throw new CrmError("revision_conflict", "原行引用的客户修订已变化"); return current;
  };
  const permissions = (row: CrmImportStoredRow) => {
    const kind = row.recordType;
    if (kind === "invalid" || !lease.canRead[kind] || row.intent?.kind !== "customer-reference" && !lease.canCreate[kind])
      throw new CrmError("denied", "导入行的当前领域资格已变化");
  };
  const prepare = async (row: CrmImportStoredRow, originals: CrmImportStoredRow[], facts: CrmImportExecutionRow[]): Promise<CrmImportResolvedAction> => {
    permissions(row); const intent = row.intent;
    if (!intent || row.issues.length) throw new CrmError("state_conflict", "原行没有通过校验的冻结意图");
    const originalByKey = new Map(originals.filter(value => value.rowKey).map(value => [value.rowKey!, value]));
    const result = (key: string) => { const original = originalByKey.get(key), value = original && facts.find(fact => fact.rowNumber === original.rowNumber);
      if (!value || value.state !== "committed" || !value.result) throw new CrmError("state_conflict", "原行依赖尚未确认提交"); return value.result; };
    if (intent.kind === "lead-create") {
      if (!(await readCrmImportSources(tx, run.tenantId)).some(value => value.id === intent.fields.sourceId)) throw new CrmError("state_conflict", "线索来源已停用");
      const command = CreateCrmLeadSchema.parse({ operationId: row.operationId, ...intent.fields });
      return { kind: intent.kind, command, fingerprint: requestFingerprint([run.tenantId, run.ownerId, "lead.create", command]) };
    }
    if (intent.kind === "customer-create") {
      if (!(await readCrmImportSources(tx, run.tenantId)).some(value => value.id === intent.fields.sourceId)) throw new CrmError("state_conflict", "客户来源已停用");
      const command = CreateCrmCustomerSchema.parse({ operationId: row.operationId, ...intent.fields });
      return { kind: intent.kind, command, fingerprint: crmCustomerCommandFingerprint(principal, "customer.create", command) };
    }
    if (intent.kind === "customer-reference") {
      await ownCustomer(intent.customerId, intent.revision);
      return { kind: intent.kind, target: { id: intent.customerId, revision: intent.revision }, fingerprint: requestFingerprint([row.operationId, intent]) };
    }
    let target: { id: string; revision: number };
    if (intent.target.kind === "existing") target = { id: intent.target.customerId, revision: intent.target.revision };
    else { const parent = result(intent.target.rowKey).value;
      if (parent.kind !== "customer") throw new CrmError("state_conflict", "联系人客户父行不是原客户结果"); target = { id: parent.id, revision: parent.revision }; }
    await ownCustomer(target.id, target.revision, "organization");
    let identity: (typeof CreateCrmContactSchema)["_output"]["identity"], anchor: Extract<CrmImportResolvedAction, { kind: "contact-create" }>["anchor"];
    if (intent.identity.kind === "batch" && intent.identity.declarationRowKey === row.rowKey) identity = { kind: "new" };
    else {
      if (intent.identity.kind === "existing") {
        const source = intent.identity.source;
        anchor = { customerId: source.customerId, customerRevision: intent.identity.customerRevision, personId: intent.identity.personId,
          ...(source.kind === "contact" ? { contactId: source.contactId, contactRevision: intent.identity.contactRevision } : {}) };
        identity = source;
      } else {
        const declarationRowKey = intent.identity.declarationRowKey;
        const declaration = result(declarationRowKey), value = declaration.value;
        if (value.kind !== "contact" || !declaration.personId) throw new CrmError("state_conflict", "原Person声明关系尚未确认");
        const parent = originals.find(candidate => candidate.rowKey === declarationRowKey);
        if (parent?.intent?.kind !== "contact-create") throw new CrmError("state_conflict", "原Person声明不属于联系人行");
        const company = await customerRepository.customer(value.customerId, run.ownerId);
        if (!company) throw new CrmError("not_found", "原Person声明企业已不在本人范围");
        anchor = { customerId: value.customerId, customerRevision: company.revision, personId: declaration.personId,
          contactId: value.id, contactRevision: value.revision }; identity = { kind: "contact", customerId: value.customerId, contactId: value.id };
      }
      const company = await ownCustomer(anchor.customerId, anchor.customerRevision, anchor.contactId ? "organization" : "person");
      if (anchor.contactId) {
        const relation = await contactRepository.contact(company.id, anchor.contactId);
        if (!relation || relation.relation.endedAt || relation.personId !== anchor.personId) throw new CrmError("not_found", "原Person联系关系已结束或变化");
        if (relation.relation.revision !== anchor.contactRevision) throw new CrmError("revision_conflict", "原Person声明关系的修订已变化");
      } else if (company.partyId !== anchor.personId) throw new CrmError("state_conflict", "原自然人客户身份不一致");
    }
    const command = CreateCrmContactSchema.parse({ operationId: row.operationId, identity, ...intent.fields });
    const { identity: selected, operationId: _operation, ...fields } = command;
    return CrmImportResolvedActionSchema.parse({ kind: intent.kind, target, command, anchor,
      fingerprint: crmContactCommandFingerprint({ tenantId: run.tenantId, userId: run.ownerId }, "create", [target.id, selected, fields]) });
  };
  const lookup = async (action: CrmImportResolvedAction): Promise<CrmImportStoredResult | undefined> => {
    const request = { principal, action: "read" as const, purpose: "original_receipt" as const, mutation: false };
    const checked = (actor: string, fingerprint: string) => {
      if (actor !== run.ownerId || fingerprint !== action.fingerprint) throw new CrmError("operation_conflict", "原领域操作号已用于其他请求"); };
    if (action.kind === "customer-reference") return undefined;
    if (action.kind === "lead-create") return leadExecution.run(request, async unit => {
      const original = await unit.original(action.command.operationId); if (!original) return; checked(original.actorId, original.fingerprint);
      if (original.receipt.action !== "created") throw new CrmError("state_conflict", "原线索操作不是创建");
      return { value: { kind: "lead", id: original.receipt.leadId, revision: original.receipt.revision } };
    });
    if (action.kind === "customer-create") return customerExecution.run(request, async store => {
      const original = await store.receipt(action.command.operationId); if (!original) return; checked(original.actorId, original.fingerprint);
      if (original.action !== "created") throw new CrmError("state_conflict", "原客户操作不是创建");
      return { value: { kind: "customer", id: original.customerId, revision: original.revision, referenced: false } };
    });
    return contactExecution.run(request, async store => {
      const original = await store.receipt(action.command.operationId); if (!original) return; checked(original.actorId, original.fingerprint);
      if (original.result.action !== "created" || original.result.customerId !== action.target.id) throw new CrmError("state_conflict", "原联系人创建关联不一致");
      const company = await store.customer(original.result.customerId, run.ownerId);
      const relation = company && await store.contact(company.id, original.result.contactId);
      return { value: { kind: "contact", id: original.result.contactId, customerId: original.result.customerId, revision: original.result.revision },
        ...(relation ? { personId: relation.personId } : {}) };
    });
  };
  return { prepare, lookup,
    async execute(action: CrmImportResolvedAction): Promise<CrmImportStoredResult> {
      if (action.kind === "customer-reference") { await ownCustomer(action.target.id, action.target.revision);
        return { value: { kind: "customer", id: action.target.id, revision: action.target.revision, referenced: true } }; }
      if (action.kind === "lead-create") await leads.create(principal, action.command);
      else if (action.kind === "customer-create") await customers.create(principal, action.command);
      else await contacts.create(principal, action.target.id, action.command);
      const original = await lookup(action); if (!original) throw new CrmError("state_conflict", "领域提交缺少原创建收据");
      return CrmImportStoredResultSchema.parse(original);
    },
    async visibleIntent(row: CrmImportStoredRow): Promise<boolean> {
      if (row.recordType === "invalid" || !lease.canRead[row.recordType]) return false;
      const intent = row.intent;
      if (!intent || intent.kind === "lead-create" || intent.kind === "customer-create") return true;
      const own = (id: string) => customerRepository.customer(id, run.ownerId);
      if (intent.kind === "customer-reference") return Boolean(await own(intent.customerId));
      if (intent.target.kind === "existing" && !(await own(intent.target.customerId))) return false;
      if (intent.identity.kind === "existing") {
        const source = intent.identity.source, customer = await own(source.customerId);
        if (!customer) return false;
        if (source.kind === "personalCustomer") return customer.partyId === intent.identity.personId;
        const contact = await contactRepository.contact(customer.id, source.contactId);
        return Boolean(contact && contact.personId === intent.identity.personId);
      }
      return true;
    },
    async visible(value: CrmImportRowResult): Promise<boolean> {
      if (!lease.canRead[value.kind]) return false;
      if (value.kind === "lead") return Boolean(await leadExecution.run({ principal, action: "read", purpose: "original_receipt" }, unit => unit.read(value.id)));
      const customer = await customerRepository.customer(value.kind === "contact" ? value.customerId : value.id, run.ownerId);
      return Boolean(customer && (value.kind !== "contact" || await contactRepository.contact(value.customerId, value.id)));
    }
  };
}
