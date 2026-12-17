/** 主体目录领域服务；所有动作经同一原身份事务、企业关系和原操作账，政府读权不授经营写权。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError, type Enterprise, type Permission, type Receipt } from "./contracts";
import { SaveParty, PartyDecision, LinkCarrier, LinkCustomer, PartyQuery, SaveQualification, VerifyQualification, SaveAccount, VerifyAccount,
  SetCustomerMember, type Party, type Qualification, type SettlementAccount, type CustomerMember } from "./directory-contracts";
import type { EnterpriseAccess, EnterpriseExecution, EnterpriseRepository } from "./service";
import { hasCustomerAccess, linkPredecessor, pendingLink } from "./portal/account-applications/member-links";
import type { LinkStore } from "./portal/account-applications/link-store";
import type { CustomerRegistration } from "./portal/account-applications/contracts";
import { PartyEnterpriseMatch } from "./portal/account-applications/contracts";
import type { LinkRecord } from "./portal/account-applications/link-contracts";

export interface DirectoryRepository {
  page(enterpriseId: string, query: PartyQuery): Promise<{ rows: Party[]; total: number }>;
  party(enterpriseId: string, id: string): Promise<Party | undefined>;
  partiesByCode(enterpriseId: string, kind: Party["kind"], code: string): Promise<Party[]>;
  saveParty(value: Party, expectedRevision: number): Promise<void>;
  hasReferences(enterpriseId: string, partyId: string): Promise<boolean>;
  qualifications(enterpriseId: string, partyId: string | null): Promise<Qualification[]>;
  qualification(enterpriseId: string, id: string): Promise<Qualification | undefined>;
  saveQualification(value: Qualification, expectedRevision: number): Promise<void>;
  accounts(enterpriseId: string, partyId: string | null): Promise<SettlementAccount[]>;
  account(enterpriseId: string, id: string): Promise<SettlementAccount | undefined>;
  saveAccount(value: SettlementAccount, expectedRevision: number): Promise<void>;
  customerMembers(enterpriseId: string, partyId: string): Promise<CustomerMember[]>;
  saveCustomerMember(value: CustomerMember, expectedRevision: number): Promise<void>;
}
type Details = Pick<Receipt, "party" | "qualification" | "account" | "customerMember">;
type Context = { store: EnterpriseRepository; access: EnterpriseAccess; enterprise: Enterprise };
const roles = (permission: Permission) => permission.startsWith("accounts:") ? ["administrator", "finance"] : ["administrator", "business"];
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export function qualificationValidity(value: Qualification, now: Date) {
  if (value.state === "revoked") return "revoked" as const;
  if (value.state !== "verified") return "unverified" as const;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return today < value.validFrom ? "not-yet-valid" as const : value.validUntil && today > value.validUntil ? "expired" as const : "valid" as const;
}
export class MultimodalDirectoryService {
  constructor(private readonly execution: EnterpriseExecution,
    private readonly visible: (store: EnterpriseRepository, id: string, access: EnterpriseAccess) => Promise<Enterprise>,
    private readonly clock: () => Date = () => new Date(),
    private readonly links?: (store: EnterpriseRepository, tenant: string) => LinkStore) {}
  /** 同Native材料读取复用本域当前企业与字段权限，不能把目录关系当作业务写权。 */
  async assertReadIn(store: EnterpriseRepository, access: EnterpriseAccess, enterpriseId: string, permission: "parties:read") {
    const context = { store, access, enterprise: await this.visible(store, enterpriseId, access) };
    await this.authorize(context, permission);
  }
  private async authorize(context: Context, permission: Permission, write = false) {
    const { store, access, enterprise } = context;
    if (!access.directoryPermissions?.includes(permission)) throw new MultimodalError("denied", "缺少当前主体资料权限");
    if (write && access.supervisionRead) throw new MultimodalError("denied", "政府监管身份不能代企业修改客户、承运商或账户资料");
    if (!write && access.supervisionRead && access.dataScope === "all") {
      // 原成员记录含授权依据，跨企业运营查询另用受控账号投影。
      if(permission==="customer-members:read")
        throw new MultimodalError("denied","统计监察不能读取客户成员授权原件");
      return;
    }
    const member = (await store.members(enterprise.id)).find(value => value.userId === access.userId && value.active);
    if (!member || (write || permission.startsWith("accounts:") || permission.startsWith("customer-members:")) && !roles(permission).includes(member.role))
      throw new MultimodalError("denied", "当前企业关系及岗位不能办理该主体资料");
  }
  private read<T>(principal: CorePrincipal, enterpriseId: string, permission: Permission, work: (context: Context) => Promise<T>) {
    Id.parse(enterpriseId);
    return this.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = { store, access, enterprise: await this.visible(store, enterpriseId, access) };
      await this.authorize(context, permission); return work(context);
    });
  }
  private async party(context: Context, id: string) {
    Id.parse(id); const party = await context.store.directory.party(context.enterprise.id, id);
    if (!party || party.state === "deleted") throw new MultimodalError("not_found", "客户或承运商不存在或不可见");
    return party;
  }
  private expected(value: { revision: number } | undefined, revision: number) {
    if ((value?.revision ?? 0) !== revision) throw new MultimodalError("revision_conflict", "资料已变化，请重新读取后办理");
    if (revision >= Number.MAX_SAFE_INTEGER) conflict("资料修订已达上限");
  }
  private stamp(context: Context, previous?: { id: string; revision: number; createdBy: string; createdAt: string }) {
    const now = this.clock().toISOString();
    return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId: context.enterprise.id,
      revision: (previous?.revision ?? 0) + 1, createdBy: previous?.createdBy ?? context.access.userId,
      createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now };
  }
  private change<T extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: Permission,
    action: string, input: T, startsNewBusiness: boolean, work: (context: Context) => Promise<Details>, target?: { userId: string; active: boolean },
    afterSave?: (receipt: Receipt, fingerprint: string) => Promise<void>) {
    Id.parse(enterpriseId);
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, enterpriseId, permission, action, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness,
      ...(target ? { administratorId: target.userId, enablingMember: target.active, targetAudience: "client" as const } : {}) }, async (store, access) => {
      const context = { store, access, enterprise: await this.visible(store, enterpriseId, access) };
      await this.authorize(context, permission, true);
      const prior = await store.receipt(input.operationId);
      if (prior) {
        if (prior.actorId !== access.userId || prior.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "操作号已用于其他请求，请核对原结果");
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = prior; return receipt;
      }
      if (!['active', 'suspended'].includes(context.enterprise.state)) conflict("企业尚未开通");
      if (startsNewBusiness && context.enterprise.state !== "active") conflict("企业已停用新增业务");
      const result: Receipt = { operationId: input.operationId, enterprise: context.enterprise, ...await work(context) };
      await store.saveReceipt({ ...result, actorId: access.userId, fingerprint });
      await afterSave?.(result, fingerprint);
      return result;
    });
  }
  async assertReceipt(store: EnterpriseRepository, access: EnterpriseAccess, receipt: Receipt) {
    const permission: Permission | undefined = receipt.account ? "accounts:read" : receipt.qualification ? "qualifications:read"
      : receipt.customerMember ? "customer-members:read" : receipt.party ? "parties:read" : undefined;
    if (permission) await this.authorize({ store, access, enterprise: receipt.enterprise }, permission);
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PartyQuery.parse(input); return this.read(principal, enterpriseId, "parties:read", ({ store }) => store.directory.page(enterpriseId, query));
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, "parties:read", context => this.party(context, id)); }
  saveParty(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveParty.parse(input);
    let approved:CustomerRegistration|undefined;
    let registrations:LinkStore["registrations"]|undefined;
    return this.change(principal, enterpriseId, "parties:manage", "save-party", parsed, !parsed.id, async context => {
      if(parsed.application) {
        if(parsed.id || parsed.expectedRevision!==0 || parsed.kind!=="customer" || principal.audience!=="operator"
          || !this.links || !context.access.enterpriseRead || context.access.userId!==principal.subjectId
          || context.access.tenantId!==principal.tenantId) throw new MultimodalError("denied","只能从本企业获权的货主原件新增客户");
        await this.authorize(context,"parties:read",true);
        registrations=this.links(context.store,context.access.tenantId).registrations;
        approved=await registrations.read(context.enterprise,parsed.application.applicationNo);
        if(approved.existingPartyId || approved.revision!==parsed.application.revision
          || approved.applicationNo!==parsed.application.applicationNo || approved.enterpriseId!==enterpriseId
          || approved.entityKind!==parsed.entityKind || approved.legalName!==parsed.legalName
          || approved.registrationCode!==parsed.registrationCode || approved.contactName!==parsed.contactName
          || approved.contactPhone!==parsed.contactPhone) conflict("请核实原申请版本及已有客户，不能覆盖核准原件");
      }
      const previous = parsed.id ? await this.party(context, parsed.id) : undefined; this.expected(previous, parsed.expectedRevision);
      if (parsed.entityKind === "organization" && !parsed.registrationCode || parsed.entityKind === "individual" && parsed.registrationCode)
        conflict("组织须填写信用代码，自然人客户不填写组织信用代码");
      if (parsed.kind === "carrier" && (parsed.entityKind !== "organization" || !parsed.serviceScopes.length)) conflict("承运商须为有明确服务范围的法律主体");
      if (parsed.kind === "customer" && parsed.serviceScopes.length) conflict("客户档案不声明承运经营范围");
      if (previous && (previous.kind !== parsed.kind || previous.entityKind !== parsed.entityKind
        || (previous.activatedAt || previous.linkedEnterpriseId)
          && (previous.legalName !== parsed.legalName || previous.registrationCode !== parsed.registrationCode)))
        conflict(previous.linkedEnterpriseId
          ? "已核验关联的法律身份不能覆盖修改，请保留原主体并核实新档案"
          : "已启用主体的法律身份不能覆盖修改，请保留原主体并核实新档案");
      if (parsed.registrationCode && (await context.store.directory.partiesByCode(enterpriseId, parsed.kind, parsed.registrationCode)).some(value => value.id !== previous?.id))
        conflict("当前企业已有同信用代码档案，请核对原主体；不会按名称合并");
      if (previous?.state === "active" && previous.kind === "carrier" && JSON.stringify(previous.serviceScopes) !== JSON.stringify(parsed.serviceScopes))
        conflict("请先停用新增合作，再变更服务范围并核验资格");
      const { operationId: _op, expectedRevision: _rev, id: _id, application: _application, ...fields } = parsed;
      const party: Party = { ...fields, ...this.stamp(context, previous), source: "manual", state: previous?.state ?? "draft",
        linkedEnterpriseId: previous?.linkedEnterpriseId ?? null, linkageEvidence: previous?.linkageEvidence ?? null, activatedAt: previous?.activatedAt ?? null };
      await context.store.directory.saveParty(party, parsed.expectedRevision); return { party };
    },undefined,async receipt=>{
      if(!parsed.application)return;
      if(!registrations || !approved || !receipt.party)throw new MultimodalError("state_conflict","未能核实原申请与本次建档结果");
      await registrations.record(approved,receipt.party,receipt.operationId);
    });
  }
  decideParty(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = PartyDecision.parse(input);
    return this.change(principal, enterpriseId, "parties:manage", `party-state:${id}`, parsed, parsed.state === "active", async context => {
      const previous = await this.party(context, id); this.expected(previous, parsed.expectedRevision);
      if (parsed.state === previous.state) conflict("主体已处于该状态");
      if (parsed.state === "deleted" && (previous.state !== "draft" || previous.activatedAt || await context.store.directory.hasReferences(enterpriseId, id)))
        conflict("仅可删除未启用且无引用的草稿；历史主体应停用并保留");
      if (parsed.state === "active" && previous.kind === "carrier") {
        const valid = (await context.store.directory.qualifications(enterpriseId, id)).filter(value => qualificationValidity(value, this.clock()) === "valid");
        if (!valid.some(value => value.category === "business-license") || previous.serviceScopes.some(scope => !valid.some(value => value.scopes.includes(scope))))
          conflict("承运商缺少当前已核验的主体证明或服务范围资格");
      }
      const party: Party = { ...previous, ...this.stamp(context, previous), state: parsed.state, evidence: parsed.evidence,
        activatedAt: previous.activatedAt ?? (parsed.state === "active" ? this.clock().toISOString() : null) };
      await context.store.directory.saveParty(party, parsed.expectedRevision); return { party };
    });
  }
  /** 不接受搜索条件。只用本企业现有档案核对，匹配本身不产生往来关系。 */
  matchEnterprise(principal:CorePrincipal,enterpriseId:string,id:string) {
    Id.parse(enterpriseId); Id.parse(id);
    return this.execution.run({principal,permission:"parties:manage",purpose:"business"},async(store,access)=>{
      if(principal.audience!=="operator" || principal.tenantId!==access.tenantId || principal.subjectId!==access.userId
        || !access.enterpriseRead || !access.directoryPermissions?.includes("parties:read"))
        throw new MultimodalError("denied","请核对当前企业及主体档案权限");
      const enterprise=await this.visible(store,enterpriseId,access);
      const context={enterprise,store,access};
      await this.authorize(context,"parties:manage",true);
      const party=await this.party(context,id);
      if(enterprise.tenantId!==access.tenantId || enterprise.id!==enterpriseId || enterprise.state!=="active"
        || party.tenantId!==access.tenantId || party.enterpriseId!==enterpriseId || party.id!==id
        || party.entityKind!=="organization" || !party.registrationCode || party.linkedEnterpriseId)
        throw new MultimodalError("state_conflict","请核对未关联的单位档案、企业状态和统一社会信用代码");
      const target=await store.findByCreditCode(party.registrationCode);
      const targetId=target && target.id!==enterpriseId && target.tenantId===access.tenantId && target.state==="active"
        && target.creditCode===party.registrationCode && target.legalName===party.legalName ? target.id : null;
      return PartyEnterpriseMatch.parse({enterpriseId,partyId:id,partyRevision:party.revision,kind:party.kind,
        legalName:party.legalName,creditCode:party.registrationCode,targetId});
    });
  }
  linkCarrier(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = LinkCarrier.parse(input);
    return this.change(principal, enterpriseId, "parties:manage", `link-carrier:${id}`, parsed, true, async context => {
      const previous = await this.party(context, id); this.expected(previous, parsed.expectedRevision);
      const target = await context.store.find(parsed.linkedEnterpriseId);
      if (!target) throw new MultimodalError("not_found", "待关联企业不存在或未开通");
      if (previous.id!==id || previous.enterpriseId!==enterpriseId || previous.tenantId!==context.access.tenantId
        || previous.kind !== "carrier" || previous.linkedEnterpriseId || previous.entityKind!=="organization" || !previous.registrationCode
        || target.id!==parsed.linkedEnterpriseId || target.tenantId!==context.access.tenantId || target.state !== "active" || target.id === enterpriseId
        || target.creditCode !== previous.registrationCode || target.legalName !== previous.legalName)
        conflict("须核对已开通企业的同一法律主体，不能按同名关联或覆盖既有关系");
      const party: Party = { ...previous, ...this.stamp(context, previous), linkedEnterpriseId: target.id, linkageEvidence: parsed.evidence };
      await context.store.directory.saveParty(party, parsed.expectedRevision); return { party };
    });
  }
  linkCustomer(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = LinkCustomer.parse(input);
    return this.change(principal, enterpriseId, "parties:manage", `link-customer:${id}`, parsed, true, async context => {
      const previous = await this.party(context, id); this.expected(previous, parsed.expectedRevision);
      if (previous.id !== id || previous.enterpriseId !== enterpriseId || previous.tenantId !== context.access.tenantId)
        throw new MultimodalError("denied", "客户档案不属于当前企业或租户");
      if (previous.kind !== "customer" || previous.entityKind !== "organization" || !previous.registrationCode || previous.linkedEnterpriseId)
        conflict("仅可核验关联未有关联且具备信用代码的组织客户");
      if (parsed.linkedEnterpriseId === enterpriseId) conflict("客户档案不能关联本企业");
      const target = await context.store.find(parsed.linkedEnterpriseId);
      if (!target || target.id !== parsed.linkedEnterpriseId || target.tenantId !== context.access.tenantId || target.state !== "active")
        throw new MultimodalError("not_found", "待关联企业不存在或未开通");
      if (target.creditCode !== previous.registrationCode || target.legalName !== previous.legalName)
        conflict("组织客户与待关联企业的信用代码及法定名称须一致");
      const party: Party = { ...previous, ...this.stamp(context, previous), linkedEnterpriseId: target.id, linkageEvidence: parsed.evidence };
      await context.store.directory.saveParty(party, parsed.expectedRevision); return { party };
    });
  }
  private async subject(context: Context, partyId: string | null) { return partyId ? this.party(context, partyId) : context.enterprise; }
  qualifications(principal: CorePrincipal, enterpriseId: string, partyId: string | null) {
    return this.read(principal, enterpriseId, "qualifications:read", async context => {
      await this.subject(context, partyId); return (await context.store.directory.qualifications(enterpriseId, partyId)).map(value => ({ ...value, validity: qualificationValidity(value, this.clock()) }));
    });
  }
  saveQualification(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveQualification.parse(input);
    return this.change(principal, enterpriseId, "qualifications:manage", "save-qualification", parsed, !parsed.id, async context => {
      await this.subject(context, parsed.partyId);
      if (parsed.validUntil && parsed.validUntil < parsed.validFrom || !parsed.validUntil && !parsed.validityNote.trim()) conflict("有效期须完整；无固定到期日须记录依据");
      const previous = parsed.id ? await context.store.directory.qualification(enterpriseId, parsed.id) : undefined;
      if (parsed.id && !previous) throw new MultimodalError("not_found", "资格记录不存在"); this.expected(previous, parsed.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.partyId !== parsed.partyId)) conflict("已核验资格不可覆盖，请新增后继凭证并保留历史");
      const { operationId: _op, expectedRevision: _rev, id: _id, ...fields } = parsed;
      const qualification: Qualification = { ...fields, ...this.stamp(context, previous), state: "draft", verifiedBy: null, verifiedAt: null, verificationEvidence: null };
      await context.store.directory.saveQualification(qualification, parsed.expectedRevision); return { qualification };
    });
  }
  verifyQualification(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = VerifyQualification.parse(input);
    return this.change(principal, enterpriseId, "qualifications:manage", `verify-qualification:${id}`, parsed, parsed.decision === "verify", async context => {
      const previous = await context.store.directory.qualification(enterpriseId, id);
      if (!previous) throw new MultimodalError("not_found", "资格记录不存在"); this.expected(previous, parsed.expectedRevision); await this.subject(context, previous.partyId);
      if (parsed.decision === "verify" && previous.state !== "draft" || parsed.decision === "revoke" && previous.state !== "verified") conflict("资格状态已变化");
      const qualification: Qualification = { ...previous, ...this.stamp(context, previous), state: parsed.decision === "verify" ? "verified" : "revoked",
        verifiedBy: context.access.userId, verifiedAt: this.clock().toISOString(), verificationEvidence: parsed.evidence };
      await context.store.directory.saveQualification(qualification, parsed.expectedRevision); return { qualification };
    });
  }
  accounts(principal: CorePrincipal, enterpriseId: string, partyId: string | null) {
    return this.read(principal, enterpriseId, "accounts:read", async context => { await this.subject(context, partyId); return context.store.directory.accounts(enterpriseId, partyId); });
  }
  saveAccount(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveAccount.parse(input);
    return this.change(principal, enterpriseId, "accounts:manage", "save-account", parsed, !parsed.id, async context => {
      const subject = await this.subject(context, parsed.partyId);
      if (parsed.accountName !== subject.legalName) conflict("收付款账户户名须与当前法律主体一致");
      const previous = parsed.id ? await context.store.directory.account(enterpriseId, parsed.id) : undefined;
      if (parsed.id && !previous) throw new MultimodalError("not_found", "账户记录不存在"); this.expected(previous, parsed.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.partyId !== parsed.partyId)) conflict("已核验账户不能覆盖改号或换主体，请新增并保留原记录");
      const { operationId: _op, expectedRevision: _rev, id: _id, ...fields } = parsed;
      const account: SettlementAccount = { ...fields, ...this.stamp(context, previous), state: "draft", verifiedBy: null, verifiedAt: null,
        verificationEvidence: null, channelStatus: "not_connected" };
      await context.store.directory.saveAccount(account, parsed.expectedRevision); return { account };
    });
  }
  verifyAccount(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = VerifyAccount.parse(input);
    return this.change(principal, enterpriseId, "accounts:manage", `verify-account:${id}`, parsed, parsed.decision === "verify", async context => {
      const previous = await context.store.directory.account(enterpriseId, id);
      if (!previous) throw new MultimodalError("not_found", "账户记录不存在"); this.expected(previous, parsed.expectedRevision);
      const subject = await this.subject(context, previous.partyId);
      if (parsed.decision === "verify" && (previous.state !== "draft" || previous.accountName !== subject.legalName)
        || parsed.decision === "disable" && previous.state !== "verified") conflict("账户状态或法律主体不符");
      const account: SettlementAccount = { ...previous, ...this.stamp(context, previous), state: parsed.decision === "verify" ? "verified" : "disabled",
        verifiedBy: context.access.userId, verifiedAt: this.clock().toISOString(), verificationEvidence: parsed.evidence };
      await context.store.directory.saveAccount(account, parsed.expectedRevision); return { account };
    });
  }
  customerMembers(principal: CorePrincipal, enterpriseId: string, partyId: string) {
    return this.read(principal, enterpriseId, "customer-members:read", async context => {
      if ((await this.party(context, partyId)).kind !== "customer") conflict("仅客户档案可以关联货主成员");
      return context.store.directory.customerMembers(enterpriseId, partyId);
    });
  }
  setCustomerMember(principal: CorePrincipal, enterpriseId: string, partyId: string, input: unknown) {
    Id.parse(partyId); const parsed = SetCustomerMember.parse(input);
    let pending: { repo: LinkStore; value: LinkRecord } | undefined;
    return this.change(principal, enterpriseId, "customer-members:manage", `customer-member:${partyId}`, parsed, parsed.active, async context => {
      const party = await this.party(context, partyId);
      if (party.kind !== "customer" || parsed.active && party.state !== "active") conflict("启用成员须先启用客户档案");
      if (parsed.active && context.access.authorizedAdministratorId !== parsed.userId) throw new MultimodalError("denied", "尚未核定原客户账号");
      const members = await context.store.directory.customerMembers(enterpriseId, partyId), previous = members.find(value => value.userId === parsed.userId);
      this.expected(previous, parsed.expectedRevision);
      if (parsed.active && previous && !previous.active && !parsed.link) conflict("请从新增成员入口核对撤销后的本人新申请");
      if (parsed.link) {
        if (!this.links || !parsed.active || principal.audience !== "operator" || party.id !== partyId
          || !context.access.directoryPermissions?.includes("parties:read") || !context.access.directoryPermissions.includes("customer-members:read")
          || party.revision !== parsed.link.partyRevision) throw new MultimodalError("state_conflict", "请重新读取本客户的关联申请");
        const repo = this.links(context.store, context.access.tenantId);
        const value = await pendingLink(repo, context.enterprise, party, parsed.link.number);
        if (value.userId !== parsed.userId || value.role !== parsed.role) conflict("账号和岗位必须与客户本人申请一致");
        linkPredecessor(members, partyId, value);
        pending = { repo, value };
      }
      if (!parsed.active && !previous) throw new MultimodalError("not_found", "客户成员关系不存在");
      if (!parsed.active && (!previous?.active || previous.role !== parsed.role || previous.evidence.trim() === parsed.evidence))
        conflict("只可撤销原客户的在岗关系，请保留原岗位并填写本次撤销原因");
      if (previous?.active && previous.role === "administrator" && (!parsed.active || parsed.role !== "administrator")) {
        // 不能以已停用、尚未完成账号开通或已取消 Core 分配的管理员承担原客户责任。
        let available = false;
        for (const candidate of members) {
          if (candidate.enterpriseId !== enterpriseId || candidate.partyId !== partyId || candidate.userId === parsed.userId
            || !candidate.active || candidate.role !== "administrator") continue;
          if (await hasCustomerAccess(context.access, candidate.userId)) { available = true; break; }
        }
        if (!available) conflict("须保留本客户可登录且有当前客户业务权限的管理员，请先核实接任账号");
      }
      const customerMember: CustomerMember = { enterpriseId, partyId, userId: parsed.userId, role: parsed.role, active: parsed.active,
        evidence: parsed.evidence, revision: parsed.expectedRevision + 1, updatedBy: context.access.userId, updatedAt: this.clock().toISOString(),
        ...(parsed.link ? { link: parsed.link } : {}) };
      await context.store.directory.saveCustomerMember(customerMember, parsed.expectedRevision); return { customerMember };
    }, { userId: parsed.userId, active: parsed.active }, async (result, fingerprint) => {
      if (!pending) return;
      const member = result.customerMember;
      if (!member || member.link?.number !== pending.value.number) throw new MultimodalError("state_conflict", "成员结果与原申请不一致");
      await pending.repo.append({ ...pending.value, state: "bound", partyId, actorId: member.updatedBy, updatedAt: member.updatedAt,
        operationId: result.operationId, fingerprint });
    });
  }
}
