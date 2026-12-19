/** 计费设置和发布沿原企业事务；同号恢复核当前读取权，新动作另核写入岗位。主体、资格只读MM-02，政府监管不授企业写权。
 * 发布快照与试算时点见[模块说明](README.md)。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError, type Enterprise } from "../contracts";
import { qualificationValidity } from "../directory";
import { BillingCalculationSchema, BillingQuery, BillingResultSchema, BillingSellerSnapshot, CalculateBilling,
  ChangeBillingVersionState, ChangePricingRuleVersionState, ChangeChargeState, ChargeDefinitionFields, PricingRuleFields, SaveChargeDefinition, SavePricingRule,
  SaveTaxProfile, TaxProfileFields, type BillingCalculatedLine, type BillingCalculation, type BillingPermission, type BillingResult,
  type ChargeDefinition, type PricingRule, type PricingSnapshot, type TaxProfile } from "./contracts";
import { calculateBillingLine, validatePricingRule, validateTaxProfile } from "./calculation";
import { totalAmounts } from "./decimal";
import { assertScheduledRuleRetirement, pricingEffectiveUntil } from "./retirement";
import type { BillingAccess, BillingEnterpriseReader, BillingExecution, BillingStore, BillingStoredReceipt } from "./ports";
import { assertBillingSnapshotScope, BillingReceiptSchema, decodeBillingResult, type BillingReceipt } from "./receipts";

type Context = { store: BillingStore; access: BillingAccess; enterprise: Enterprise };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const requireValid = (errors: string[]) => { if (errors.length) conflict(errors.join("；")); };
const activeAt = (value: { validFrom: string; validUntil: string | null; retireAt?: string | null }, now: Date) => Date.parse(value.validFrom) <= now.getTime()
  && now.getTime() < pricingEffectiveUntil(value);

export class MultimodalBillingService {
  constructor(private readonly execution: BillingExecution, private readonly visible: BillingEnterpriseReader,
    private readonly clock: () => Date = () => new Date()) {}

  private async context(store: BillingStore, access: BillingAccess, enterpriseId: string): Promise<Context> {
    const enterprise = await this.visible(store, enterpriseId, access);
    if (enterprise.id !== enterpriseId) throw new MultimodalError("not_found", "企业不存在或不可见");
    return { store, access, enterprise };
  }
  private async authorize(context: Context, permission: BillingPermission, write = false) {
    const { store, access, enterprise } = context;
    if (!access.billingPermissions?.includes(permission) || !access.billingPermissions.includes("billing:read"))
      throw new MultimodalError("denied", "缺少当前计费业务权限");
    if (enterprise.tenantId !== access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见");
    if (write && (access.supervisionRead || access.globalRead || access.operationsRead)) throw new MultimodalError("denied", "平台及监管账号不能代物流企业修改或发布计费规则");
    if (!write && access.supervisionRead) return;
    const member = (await store.members(enterprise.id)).find(value => value.userId === access.userId && value.active);
    if (!member || !(write ? ["administrator", "finance"] : ["administrator", "finance", "business"]).includes(member.role))
      throw new MultimodalError("denied", "当前企业成员岗位不能办理计费资料");
  }
  private read<T>(principal: CorePrincipal, enterpriseId: string, permission: BillingPermission, work: (context: Context) => Promise<T>) {
    Id.parse(enterpriseId);
    return this.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId); await this.authorize(context, permission);
      const result = await work(context);
      await this.authorize(await this.context(store, access, enterpriseId), permission); return result;
    });
  }
  private expected(previous: { revision: number } | undefined, expected: number) {
    if ((previous?.revision ?? 0) !== expected) throw new MultimodalError("revision_conflict", "计费资料已变化，请重新读取");
    if (expected >= Number.MAX_SAFE_INTEGER) conflict("计费资料修订已达上限");
  }
  private stamp(context: Context, previous?: { id: string; revision: number; createdBy: string; createdAt: string }) {
    return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId: context.enterprise.id,
      revision: (previous?.revision ?? 0) + 1, createdBy: previous?.createdBy ?? context.access.userId,
      createdAt: previous?.createdAt ?? this.clock().toISOString(), updatedBy: context.access.userId, updatedAt: this.clock().toISOString() };
  }
  private async change<T extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: BillingPermission,
    action: string, input: T, startsNewBusiness: boolean, work: (context: Context) => Promise<BillingResult>): Promise<BillingReceipt> {
    Id.parse(enterpriseId);
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, enterpriseId, permission, action, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId); await this.authorize(context, permission);
      const previous = await store.receipt(input.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint || !previous.billing)
          throw new MultimodalError("operation_conflict", "操作号已用于其他请求，请核对原结果");
        await this.assertReceipt(store, access, previous);
        return BillingReceiptSchema.parse({ operationId: previous.operationId, enterprise: previous.enterprise,
          billing: decodeBillingResult(previous.billing, access.tenantId, enterpriseId) });
      }
      // 岗位变化不改写获权历史；只有首次办理才进入当前写入资格和业务校验。
      await this.authorize(context, permission, true);
      if (startsNewBusiness && context.enterprise.state !== "active") conflict("企业已暂停新增业务，不能新增或发布计费资料");
      const result = BillingReceiptSchema.parse({ operationId: input.operationId, enterprise: context.enterprise, billing: BillingResultSchema.parse(await work(context)) });
      await store.saveReceipt({ ...result, actorId: access.userId, fingerprint });
      // 业务与收据仍在原写Native内，结束复权失败回滚本次新办理；历史重放不进入写资格。
      const current = await this.context(store, access, enterpriseId); await this.authorize(current, permission, true);
      if (startsNewBusiness && current.enterprise.state !== "active") conflict("企业已暂停新增业务，不能新增或发布计费资料");
      return result;
    });
  }
  async assertReceipt(store: BillingStore, access: BillingAccess, receipt: BillingStoredReceipt) {
    if (!receipt.billing) return;
    decodeBillingResult(receipt.billing, access.tenantId, receipt.enterprise.id);
    await this.authorize(await this.context(store, access, receipt.enterprise.id), "billing:read");
  }
  private assertRecord(context: Context, value: ChargeDefinition | TaxProfile | PricingRule, id?: string) {
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id || id !== undefined && value.id !== id)
      throw new MultimodalError("denied", "计费资料与原企业或请求记录不一致");
    if ("snapshot" in value && value.snapshot) {
      const snapshot = value.snapshot;
      assertBillingSnapshotScope(snapshot, context.access.tenantId, context.enterprise.id);
      if (snapshot.ruleId !== value.id || snapshot.ruleVersion !== value.version
        || snapshot.rule.chargeDefinitionId !== value.chargeDefinitionId || snapshot.rule.taxProfileId !== value.taxProfileId)
        throw new MultimodalError("denied", "计费发布快照与原规则版本或费用依据不一致");
    }
  }
  private codeSource<T extends ChargeDefinition | TaxProfile | PricingRule>(context: Context, value: T | undefined, code: string) {
    if (!value) return;
    this.assertRecord(context, value);
    if (value.code !== code) conflict("计费编码查询与原资料不一致");
    return value;
  }
  private page<T extends ChargeDefinition | TaxProfile | PricingRule>(context: Context, query: BillingQuery, page: { rows: T[]; total: number }) {
    if (!Number.isSafeInteger(page.total) || page.total < 0 || !Array.isArray(page.rows)
      || page.rows.length !== Math.max(0, Math.min(query.limit, page.total - query.offset))) conflict("计费列表窗口与原总数不一致");
    const seen = new Set<string>();
    for (const value of page.rows) {
      this.assertRecord(context, value);
      if (value.state === "deleted" || seen.has(value.id)) conflict("计费列表包含已删除或重复的原资料");
      seen.add(value.id);
    }
    return page;
  }
  private async charge(context: Context, id: string) {
    Id.parse(id); const value = await context.store.billing.charge(context.enterprise.id, id);
    if (!value || value.state === "deleted") throw new MultimodalError("not_found", "收费项不存在或不可见");
    this.assertRecord(context, value, id); return value;
  }
  private async tax(context: Context, id: string) {
    Id.parse(id); const value = await context.store.billing.tax(context.enterprise.id, id);
    if (!value || value.state === "deleted") throw new MultimodalError("not_found", "税务版本不存在或不可见");
    this.assertRecord(context, value, id); return value;
  }
  private async rule(context: Context, id: string) {
    Id.parse(id); const value = await context.store.billing.rule(context.enterprise.id, id);
    if (!value || value.state === "deleted") throw new MultimodalError("not_found", "计费版本不存在或不可见");
    this.assertRecord(context, value, id); return value;
  }
  charges(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = BillingQuery.parse(input);
    if (query.direction || query.sort === "version_desc" || query.state && !["draft", "active", "inactive"].includes(query.state)) conflict("收费项筛选条件不适用");
    return this.read(principal, enterpriseId, "billing:read", async context => this.page(context, query, await context.store.billing.charges(enterpriseId, query)));
  }
  getCharge(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, "billing:read", context => this.charge(context, id)); }
  saveCharge(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveChargeDefinition.parse(input);
    return this.change(principal, enterpriseId, "billing:manage", "charge-save", parsed, true, async context => {
      const previous = parsed.id ? await this.charge(context, parsed.id) : undefined; this.expected(previous, parsed.expectedRevision);
      const duplicate = this.codeSource(context, await context.store.billing.chargeByCode(enterpriseId, parsed.code), parsed.code);
      if (duplicate && duplicate.id !== previous?.id) conflict("收费项编码已使用，请读取原收费项");
      if (previous && previous.code !== parsed.code) conflict("收费项编码不能修改，请停用原项并新增");
      const value: ChargeDefinition = { ...ChargeDefinitionFields.strip().parse(parsed), ...this.stamp(context, previous), state: previous?.state ?? "draft" };
      await context.store.billing.saveCharge(value, parsed.expectedRevision); return { kind: "charge", action: "save", value, evidence: parsed.evidence };
    });
  }
  changeChargeState(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ChangeChargeState.parse(input);
    return this.change(principal, enterpriseId, "billing:manage", `charge-state:${id}`, parsed, parsed.state === "active", async context => {
      const previous = await this.charge(context, id); this.expected(previous, parsed.expectedRevision);
      if (previous.state === parsed.state) conflict("收费项已处于该状态");
      if (parsed.state === "deleted" && (previous.state !== "draft" || await context.store.billing.chargeReferenced(enterpriseId, id))) conflict("只可删除无引用草稿，已使用收费项须停用保留");
      const value: ChargeDefinition = { ...previous, ...this.stamp(context, previous), state: parsed.state, evidence: parsed.evidence };
      await context.store.billing.saveCharge(value, parsed.expectedRevision); return { kind: "charge", action: "state", value, evidence: parsed.evidence };
    });
  }
  taxes(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = BillingQuery.parse(input); this.versionQuery(query, false);
    return this.read(principal, enterpriseId, "billing:read", async context => this.page(context, query, await context.store.billing.taxes(enterpriseId, query)));
  }
  getTax(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, "billing:read", context => this.tax(context, id)); }
  private versionQuery(query: BillingQuery, rule: boolean) {
    if (query.category || !rule && query.direction || query.state && !["draft", "published", "retired"].includes(query.state)) conflict("版本筛选条件不适用");
  }
  private nextVersion(previous: { id: string; version: number; state: string } | undefined, baseVersionId: string | null) {
    if (!previous && baseVersionId !== null || previous && (previous.id !== baseVersionId || previous.state === "draft"))
      conflict("请读取最新版本后创建后继；已有草稿须继续编辑");
    if ((previous?.version ?? 0) >= Number.MAX_SAFE_INTEGER) conflict("计费版本序号已达上限");
    return (previous?.version ?? 0) + 1;
  }
  saveTax(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveTaxProfile.parse(input);
    return this.change(principal, enterpriseId, "billing:manage", "tax-save", parsed, true, async context => {
      const previous = parsed.id ? await this.tax(context, parsed.id) : undefined; this.expected(previous, parsed.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.code !== parsed.code || parsed.baseVersionId !== null)) conflict("已发布税务版本不能覆盖，请新建后继版本");
      requireValid(validateTaxProfile(parsed)); await this.seller(context, parsed.sellerPartyId, null, false);
      const value: TaxProfile = { ...TaxProfileFields.strip().parse(parsed), ...this.stamp(context, previous),
        version: previous?.version ?? this.nextVersion(this.codeSource(context, await context.store.billing.latestTax(enterpriseId, parsed.code), parsed.code), parsed.baseVersionId),
        state: "draft", seller: null, publishedAt: null, publishedBy: null };
      await context.store.billing.saveTax(value, parsed.expectedRevision, previous?.state); return { kind: "tax", action: "save", value, evidence: parsed.evidence };
    });
  }
  private async seller(context: Context, partyId: string | null, scope: ChargeDefinition["serviceScope"], verify: boolean, evaluatedAt?: Date) {
    const party = partyId === null ? undefined : await context.store.directory.party(context.enterprise.id, partyId);
    if (partyId !== null && (!party || party.kind !== "carrier" || party.state === "deleted")) conflict("采购销售方须为本企业目录中的合作承运商或服务供应商");
    if (party && !party.registrationCode) conflict("合作方法律主体代码尚未核实");
    if (verify && (party ? party.state !== "active" : context.enterprise.state !== "active")) conflict("销售方尚未启用新增业务");
    const qualifications = await context.store.directory.qualifications(context.enterprise.id, partyId);
    // 试算资格与规则、税务共用结果记录时点，跨上海日期也不混用另一日的资格结论。
    const now = evaluatedAt ?? this.clock();
    const valid = qualifications.filter(value => qualificationValidity(value, now) === "valid");
    if (verify && (!valid.some(value => value.category === "business-license") || scope && !valid.some(value => value.scopes.includes(scope))))
      conflict("销售方主体证明或对应服务资格尚未核验有效");
    if (verify && party && scope && !party.serviceScopes.includes(scope)) conflict("合作方未登记对应服务经营范围");
    return BillingSellerSnapshot.parse({ kind: party ? "carrier" : "enterprise", id: party?.id ?? context.enterprise.id,
      revision: party?.revision ?? context.enterprise.revision, legalName: party?.legalName ?? context.enterprise.legalName,
      registrationCode: party?.registrationCode ?? context.enterprise.creditCode,
      qualifications: valid.map(value => ({ id: value.id, revision: value.revision, validFrom: value.validFrom, validUntil: value.validUntil })) });
  }
  changeTaxState(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ChangeBillingVersionState.parse(input);
    return this.change(principal, enterpriseId, "billing:publish", `tax-${parsed.decision}:${id}`, parsed, parsed.decision === "publish", async context => {
      const previous = await this.tax(context, id); this.expected(previous, parsed.expectedRevision);
      this.transition(previous.state, parsed.decision);
      if (parsed.decision === "delete" && await context.store.billing.taxReferenced(enterpriseId, id)) conflict("有计费规则引用的税务草稿不能删除");
      const publishing = parsed.decision === "publish";
      if (publishing) { requireValid(validateTaxProfile(previous)); if (previous.validUntil && Date.parse(previous.validUntil) <= this.clock().getTime()) conflict("税务有效期已经结束"); }
      const value: TaxProfile = { ...previous, ...this.stamp(context, previous), state: publishing ? "published" : parsed.decision === "retire" ? "retired" : "deleted",
        seller: publishing ? await this.seller(context, previous.sellerPartyId, null, true) : previous.seller,
        publishedAt: publishing ? this.clock().toISOString() : previous.publishedAt, publishedBy: publishing ? context.access.userId : previous.publishedBy };
      await context.store.billing.saveTax(value, parsed.expectedRevision, previous.state); return { kind: "tax", action: parsed.decision, value, evidence: parsed.evidence };
    });
  }
  private transition(state: string, decision: string) {
    if (decision === "retire" ? state !== "published" : state !== "draft") conflict("当前版本不能执行此操作；已发布内容须追加后继版本");
  }
  rules(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = BillingQuery.parse(input); this.versionQuery(query, true);
    return this.read(principal, enterpriseId, "billing:read", async context => this.page(context, query, await context.store.billing.rules(enterpriseId, query)));
  }
  getRule(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, "billing:read", context => this.rule(context, id)); }
  saveRule(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SavePricingRule.parse(input);
    return this.change(principal, enterpriseId, "billing:manage", "rule-save", parsed, true, async context => {
      const previous = parsed.id ? await this.rule(context, parsed.id) : undefined; this.expected(previous, parsed.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.code !== parsed.code || parsed.baseVersionId !== null)) conflict("已发布规则不能覆盖，请新建后继版本");
      requireValid(validatePricingRule(parsed)); await this.charge(context, parsed.chargeDefinitionId); const tax = await this.tax(context, parsed.taxProfileId);
      if ((parsed.direction === "sales") !== (tax.sellerPartyId === null)) conflict("对客规则须使用本企业税务配置，采购规则须使用真实供应商税务配置");
      const value: PricingRule = { ...PricingRuleFields.strip().parse(parsed), ...this.stamp(context, previous),
        version: previous?.version ?? this.nextVersion(this.codeSource(context, await context.store.billing.latestRule(enterpriseId, parsed.code), parsed.code), parsed.baseVersionId),
        state: "draft", snapshot: null, publishedAt: null, publishedBy: null };
      await context.store.billing.saveRule(value, parsed.expectedRevision, previous?.state); return { kind: "rule", action: "save", value, evidence: parsed.evidence };
    });
  }
  changeRuleState(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ChangePricingRuleVersionState.parse(input);
    if (parsed.decision !== "retire" && parsed.retireAt !== undefined) conflict("只有计费版本停止新使用可以排定或撤销时间");
    return this.change(principal, enterpriseId, "billing:publish", `rule-${parsed.decision}:${id}`, parsed, parsed.decision === "publish", async context => {
      const previous = await this.rule(context, id); this.expected(previous, parsed.expectedRevision); this.transition(previous.state, parsed.decision);
      let snapshot = previous.snapshot;
      if (parsed.decision === "publish") {
        requireValid(validatePricingRule(previous));
        const charge = await this.charge(context, previous.chargeDefinitionId), tax = await this.tax(context, previous.taxProfileId);
        if (charge.state !== "active" || tax.state !== "published" || !tax.seller) conflict("发布前须启用收费项并发布已核实税务配置");
        if ((previous.direction === "sales") !== (tax.sellerPartyId === null)) conflict("税务销售方与销售或采购方向不符");
        if (Date.parse(previous.validFrom) < Date.parse(tax.validFrom) || tax.validUntil && (!previous.validUntil || Date.parse(previous.validUntil) > Date.parse(tax.validUntil))) conflict("计费规则有效期须在所选税务版本有效期内");
        if (previous.validUntil && Date.parse(previous.validUntil) <= this.clock().getTime()) conflict("计费规则有效期已经结束");
        const seller = await this.seller(context, tax.sellerPartyId, charge.serviceScope, true);
        if (seller.id !== tax.seller!.id || seller.legalName !== tax.seller!.legalName || seller.registrationCode !== tax.seller!.registrationCode) conflict("销售方法律身份已变化，请重新核实税务配置");
        snapshot = { format: "multimodal-billing-v1", ruleId: previous.id, ruleVersion: previous.version, publishedRevision: previous.revision + 1,
          publishedAt: this.clock().toISOString(), publishedBy: context.access.userId, tenantId: context.access.tenantId,
          enterpriseId, rule: PricingRuleFields.strip().parse(previous), charge, tax, seller };
      }
      const planned = parsed.decision === "retire" && parsed.retireAt !== undefined;
      const value: PricingRule = { ...previous, ...this.stamp(context, previous), state: parsed.decision === "publish" || planned ? "published" : parsed.decision === "retire" ? "retired" : "deleted",
        ...(planned ? { retireAt: parsed.retireAt } : {}),
        snapshot, publishedAt: snapshot?.publishedAt ?? null, publishedBy: snapshot?.publishedBy ?? null };
      if (parsed.decision === "retire" && parsed.retireAt !== undefined) assertScheduledRuleRetirement(previous, parsed.retireAt, value.updatedAt);
      await context.store.billing.saveRule(value, parsed.expectedRevision, previous.state); return { kind: "rule", action: parsed.decision, value, evidence: parsed.evidence };
    });
  }
  /** 外部约定金额只借本企业发布快照核收费项与税务；不执行定价，也不产生sales试算。 */
  async publishedSalesMappingIn(store: BillingStore, access: BillingAccess, enterpriseId: string, ruleId: string): Promise<PricingSnapshot> {
    return this.publishedMappingIn(store, access, enterpriseId, ruleId, "sales");
  }
  /** 原采购外部价税使用本企业purchase映射及真实供应商税务；不代供应商发布销售规则。 */
  async publishedPurchaseMappingIn(store: BillingStore, access: BillingAccess, enterpriseId: string, ruleId: string): Promise<PricingSnapshot> {
    return this.publishedMappingIn(store, access, enterpriseId, ruleId, "purchase");
  }
  private async publishedMappingIn(store: BillingStore, access: BillingAccess, enterpriseId: string, ruleId: string,
    direction: "sales" | "purchase"): Promise<PricingSnapshot> {
    Id.parse(enterpriseId); Id.parse(ruleId);
    const context = await this.context(store, access, enterpriseId);
    await this.authorize(context, "billing:read");
    const rule = await this.rule(context, ruleId), now = this.clock();
    if (context.enterprise.state !== "active" || rule.state !== "published" || !rule.snapshot
      || rule.direction !== direction || !activeAt(rule, now)
      || rule.tenantId !== access.tenantId || rule.enterpriseId !== enterpriseId || rule.id !== ruleId) return conflict("本企业收费映射尚未配置为当前可用的原方向发布版本");
    const charge = await this.charge(context, rule.chargeDefinitionId), tax = await this.tax(context, rule.taxProfileId);
    if (charge.state !== "active" || tax.state !== "published" || !activeAt(tax, now) || (direction === "sales") !== (tax.sellerPartyId === null)
      || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterpriseId || charge.id !== rule.chargeDefinitionId
      || tax.tenantId !== access.tenantId || tax.enterpriseId !== enterpriseId || tax.id !== rule.taxProfileId)
      return conflict("本企业收费项或原销售方税务配置尚未可用");
    const snapshot = rule.snapshot;
    assertBillingSnapshotScope(snapshot, access.tenantId, enterpriseId);
    const seller = await this.seller(context, tax.sellerPartyId, snapshot.charge.serviceScope, true, now);
    if (snapshot.ruleId !== ruleId || snapshot.ruleVersion !== rule.version
      || snapshot.rule.chargeDefinitionId !== charge.id || snapshot.rule.taxProfileId !== tax.id
      || seller.kind !== (direction === "sales" ? "enterprise" : "carrier") || seller.id !== (tax.sellerPartyId ?? enterpriseId) || seller.legalName !== snapshot.seller.legalName
      || seller.registrationCode !== snapshot.seller.registrationCode || snapshot.rule.direction !== direction
      || snapshot.tax.version !== tax.version || snapshot.tax.taxCategory !== tax.taxCategory
      || snapshot.tax.treatment !== tax.treatment || snapshot.tax.rate !== tax.rate || snapshot.tax.rounding !== tax.rounding)
      return conflict("原销售主体或税务版本与本企业原发布映射不一致");
    await this.authorize(await this.context(store, access, enterpriseId), "billing:read");
    return snapshot;
  }
  calculate(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    return this.execution.run({ principal, permission: "billing:calculate", purpose: "business" },
      (store, access) => this.calculateIn(store, access, enterpriseId, input));
  }
  async calculateIn(store: BillingStore, access: BillingAccess, enterpriseId: string, input: unknown): Promise<BillingCalculation> {
    Id.parse(enterpriseId);
    const parsed = CalculateBilling.parse(input);
    if (new Set(parsed.lines.map(value => value.lineId)).size !== parsed.lines.length) conflict("费用行编号不能重复");
    const context = await this.context(store, access, enterpriseId); await this.authorize(context, "billing:calculate");
      const lines: BillingCalculatedLine[] = [], now = this.clock();
      for (const line of parsed.lines) {
        const rule = await this.rule(context, line.ruleId), reasons: string[] = [];
        if (rule.direction !== parsed.direction) conflict("销售与采购必须分别试算，不可混合金额");
        if (context.enterprise.state !== "active") reasons.push("企业已停用新增业务");
        if (rule.state !== "published" || !rule.snapshot) reasons.push("规则尚未发布或已停止新使用");
        if (!activeAt(rule, now)) reasons.push("规则不在当前有效期");
        if (rule.snapshot) {
          const charge = await this.charge(context, rule.chargeDefinitionId), tax = await this.tax(context, rule.taxProfileId);
          if (charge.state !== "active" || tax.state !== "published" || !activeAt(tax, now)) reasons.push("收费项或税务版本已停止新使用");
          try {
            const seller = await this.seller(context, tax.sellerPartyId, rule.snapshot.charge.serviceScope, true, now);
            if (seller.id !== rule.snapshot.seller.id || seller.legalName !== rule.snapshot.seller.legalName || seller.registrationCode !== rule.snapshot.seller.registrationCode) reasons.push("销售方身份与发布版本不符");
          } catch (error) { if (error instanceof MultimodalError && error.code === "state_conflict") reasons.push(error.message); else throw error; }
        }
        lines.push(reasons.length ? { ...line, snapshot: rule.snapshot, status: "unavailable", reasons, amounts: null }
          : calculateBillingLine(rule.snapshot!, line));
      }
      const knownTotals = totalAmounts(lines.flatMap(line => line.status === "ready" ? [line.amounts] : []));
      const complete = lines.every(line => line.status === "ready");
      const result = BillingCalculationSchema.parse({ format: "multimodal-billing-v1", tenantId: context.access.tenantId, enterpriseId,
        direction: parsed.direction, currency: "CNY", calculatedAt: now.toISOString(), status: complete ? "ready" : "incomplete", lines,
        totals: complete ? knownTotals : null, knownTotals });
      await this.authorize(await this.context(store, access, enterpriseId), "billing:calculate"); return result;
  }
}
