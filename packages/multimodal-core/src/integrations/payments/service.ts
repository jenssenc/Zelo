import { rethrowMultimodalPostgresFailure } from "../../postgres-errors";
/** 普通企业商户管理参加原Core事务；核验来自原权威，保存依据字符串不能把草稿自授为真实商户。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { PaymentConfigurations } from "./configuration";
import { DecideMerchantBinding, Id, MerchantBinding, MerchantBindingDetail, MerchantVerification, OriginalPaymentSummary,
  PaymentIntegrationCatalog, PaymentIntegrationQuery, PaymentIntegrationReceipt, PaymentReadiness, RequestPaymentRecovery, SaveMerchantBinding,
  type PaymentIntegrationPermission } from "./contracts";
import type { PaymentIntegrationContext, PaymentIntegrationExecution, PaymentIntegrationSources, PaymentManagementContext, PaymentSafeDispatchFence, StoredPaymentIntegrationReceipt } from "./ports";
import { assertOriginalPayment } from "./sources";
import { fail, hash, identity, sameRevision, unavailable } from "./rules";
export class MultimodalPaymentIntegrationService<Native> {
  constructor(readonly execution: PaymentIntegrationExecution<Native>, readonly configurations: PaymentConfigurations<Native>, readonly sources: PaymentIntegrationSources<Native>, readonly clock = () => new Date(), readonly dispatchFence?: PaymentSafeDispatchFence<Native>) {}
  async enterprise(context: PaymentManagementContext<Native>, enterpriseId: string, permission: PaymentIntegrationPermission, write = false) {
    const { access, principal, store } = context;
    if (principal.audience !== "operator" || principal.tenantId !== context.tenantId || principal.subjectId !== access.userId || access.tenantId !== context.tenantId || !access.paymentIntegrationPermissions.includes(permission)) fail("denied", "当前身份不能办理企业支付集成");
    const enterprise = await store.find(Id.parse(enterpriseId)); if (!enterprise || enterprise.tenantId !== context.tenantId) return fail("not_found", "企业不存在或不可见");
    if (!write && access.supervisionRead && access.dataScope === "all") return enterprise;
    const member = (await store.members(enterpriseId)).find(item => item.userId === access.userId && item.active);
    const scope = access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId || access.dataScope === "organization" && access.organizationId !== null && access.organizationId === enterprise.organizationId;
    if (!scope || !member || write && (access.supervisionRead || access.operationsRead || !["administrator", "finance"].includes(member.role))) fail("denied", "当前企业岗位或数据范围不能办理支付集成");
    if (write && !["active", "suspended"].includes(enterprise.state)) fail("state_conflict", "企业当前不能办理支付集成"); return enterprise;
  }
  async binding(context: PaymentIntegrationContext<Native>, enterpriseId: string, id: string) {
    const value = await context.store.paymentIntegrations.binding(Id.parse(id));
    if (!value || value.tenantId !== context.tenantId || value.enterpriseId !== enterpriseId) return fail("not_found", "商户绑定不存在或不可见"); return value;
  }
  async verifiedIn(context: PaymentIntegrationContext<Native>, value: MerchantBinding) {
    const enterprise = await context.store.find(value.enterpriseId), account = await context.store.directory.account(value.enterpriseId, value.accountId);
    const fact = await this.sources.verifiedMerchantIn(context, value);
    if (!enterprise || enterprise.tenantId !== context.tenantId || !account || account.tenantId !== context.tenantId || account.enterpriseId !== value.enterpriseId
      || account.partyId !== null || account.state !== "verified" || account.currency !== "CNY" || !fact) return fail("state_conflict", "企业法律主体、已核自有账户或真实商户签约依据缺失");
    if (fact.tenantId !== context.tenantId || fact.enterpriseId !== value.enterpriseId || fact.legalName !== enterprise.legalName || fact.creditCode !== enterprise.creditCode
      || fact.accountId !== account.id || fact.accountRevision !== account.revision || fact.accountName !== account.accountName || fact.bankName !== account.bankName || fact.accountNumber !== account.accountNumber
      || fact.provider !== value.provider || fact.configurationId !== value.configurationId || fact.configurationVersion !== value.configurationVersion || fact.appId !== value.appId
      || fact.merchantId !== value.merchantId || fact.reference !== value.verificationReference || Date.parse(fact.verifiedAt) > this.clock().getTime()) fail("state_conflict", "企业、账号、商户和配置须与同一真实核验依据逐项相符");
    const verification = MerchantVerification.parse({ reference: fact.reference, sourceVersion: fact.sourceVersion, verifiedBy: fact.verifiedBy, verifiedAt: fact.verifiedAt,
      legalName: fact.legalName, creditCode: fact.creditCode, accountRevision: account.revision, accountName: account.accountName, accountNumberHash: hash(account.accountNumber), maximumAmount: fact.maximumAmount });
    return { verification, enterprise, account };
  }
  async readiness(context: PaymentIntegrationContext<Native>, value: MerchantBinding): Promise<PaymentReadiness> {
    const reasons: string[] = [];
    if (value.state !== "active") reasons.push("企业商户尚未核验启用");
    try {
      const verified = await this.verifiedIn(context, value);
      if (requestFingerprint(value.verification) !== requestFingerprint(verified.verification)) reasons.push("商户核验版本已变化");
      const settings = await this.configurations.currentIn(context, value);
      if (!this.sources.assertCallbackRouteIn) reasons.push("本Core支付回调注册尚未接入"); else await this.sources.assertCallbackRouteIn(context, value, settings);
    } catch (error) { rethrowMultimodalPostgresFailure(error); reasons.push("当前主体、账户、商户依据或底座配置未通过核验"); }
    if (!this.sources.applyObservationIn) reasons.push("原付款结果同事务参加者尚未接入");
    if (!this.dispatchFence || this.dispatchFence.contract !== "payment-configuration-dispatch-fence-v1") reasons.push("底座安全发送配置版本围栏尚未接入");
    if (!this.sources.dispatchReadinessIn) reasons.push("原作业提交接点尚未接入");
    else { const state = await this.sources.dispatchReadinessIn(context, value); if (!state.ready) reasons.push(...(state.reasons.length ? state.reasons : ["原支付派发尚未就绪"])); }
    return PaymentReadiness.parse({ state: reasons.length ? "not_connected" : "ready", reasons: reasons.slice(0, 20), combined: false, allocation: false, reversal: false });
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PaymentIntegrationQuery.parse(input); return this.execution.run({ principal, permission: "payment-integrations:read", purpose: "business" }, async context => {
      await this.enterprise(context, enterpriseId, "payment-integrations:read"); return context.store.paymentIntegrations.page(enterpriseId, query);
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.execution.run({ principal, permission: "payment-integrations:read", purpose: "business" }, async context => {
      await this.enterprise(context, enterpriseId, "payment-integrations:read"); const binding = await this.binding(context, enterpriseId, id);
      return MerchantBindingDetail.parse({ binding, readiness: await this.readiness(context, binding) });
    });
  }
  catalog(principal: CorePrincipal, enterpriseId: string) {
    return this.execution.run({ principal, permission: "payment-integrations:manage", purpose: "business" }, async context => {
      await this.enterprise(context, enterpriseId, "payment-integrations:manage", true);
      const accounts = (await context.store.directory.accounts(enterpriseId, null)).filter(item => item.tenantId === context.tenantId && item.enterpriseId === enterpriseId && item.partyId === null && item.state === "verified" && item.currency === "CNY");
      return PaymentIntegrationCatalog.parse({ configurations: await this.configurations.catalogIn(context), accounts: accounts.map(item => ({ id: item.id, revision: item.revision, accountName: item.accountName, bankName: item.bankName, lastFour: item.accountNumber.slice(-4) })) });
    });
  }
  private change(principal: CorePrincipal, enterpriseId: string, permission: PaymentIntegrationPermission, action: PaymentIntegrationReceipt["action"], id: string | null,
    input: { operationId: string }, work: (context: PaymentManagementContext<Native>) => Promise<Pick<PaymentIntegrationReceipt, "bindingId" | "revision" | "job" | "itemId">>) {
    const fingerprint = requestFingerprint({ principal, enterpriseId, action, id, input });
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: false }, async context => {
      await this.enterprise(context, enterpriseId, permission, true); const saved = await context.store.paymentIntegrations.operation(input.operationId);
      if (saved.status !== "absent") {
        if (saved.status !== "recorded" || saved.receipt.actorId !== principal.subjectId || saved.receipt.fingerprint !== fingerprint) return fail("operation_conflict", "原操作号已用于其他办理");
        return this.assertReceiptIn(context, saved.receipt);
      }
      const value = await work(context), receipt = PaymentIntegrationReceipt.parse({ ...value, operationId: input.operationId, tenantId: context.tenantId, enterpriseId, action, receivedAt: this.clock().toISOString() });
      await context.store.paymentIntegrations.saveReceipt({ ...receipt, actorId: principal.subjectId, fingerprint }); return receipt;
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveMerchantBinding.parse(input);
    return this.change(principal, enterpriseId, "payment-integrations:manage", "save", command.id ?? null, command, async context => {
      const previous = command.id ? await this.binding(context, enterpriseId, command.id) : undefined; sameRevision(previous?.revision, command.expectedRevision);
      if (previous?.state === "active") fail("state_conflict", "先停用企业绑定，再修订草稿");
      const owner = await context.store.paymentIntegrations.merchantOwner(command.provider, command.merchantId);
      if (owner && owner !== enterpriseId) fail("state_conflict", "该真实商户已归其他企业，不能共用租户商户");
      const account = await context.store.directory.account(enterpriseId, command.accountId);
      if (!account || account.tenantId !== context.tenantId || account.enterpriseId !== enterpriseId || account.partyId !== null || account.state !== "verified" || account.currency !== "CNY") fail("state_conflict", "请选择本企业已核CNY自有账户");
      const { operationId: _operation, expectedRevision: _expected, id: _id, ...fields } = command, now = this.clock().toISOString();
      const value = MerchantBinding.parse({ ...fields, id: previous?.id ?? randomUUID(), tenantId: context.tenantId, enterpriseId, revision: command.expectedRevision + 1,
        state: "draft", verification: null, createdAt: previous?.createdAt ?? now, createdBy: previous?.createdBy ?? principal.subjectId, updatedAt: now, updatedBy: principal.subjectId });
      // 即使停用也保留商户归属，历史绑定绝不换号/换配置，轮换须另建明确核验的新绑定。
      if (previous && identity(value) !== identity(previous)) fail("state_conflict", "已登记绑定身份不可覆盖；请新建绑定并保留历史原号");
      await context.store.paymentIntegrations.saveBinding(value, command.expectedRevision); return { bindingId: value.id, revision: value.revision, job: null, itemId: null };
    });
  }
  decide(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, active: boolean) {
    const command = DecideMerchantBinding.parse(input);
    return this.change(principal, enterpriseId, "payment-integrations:verify", active ? "activate" : "disable", id, command, async context => {
      const previous = await this.binding(context, enterpriseId, id); sameRevision(previous.revision, command.expectedRevision);
      if (active ? previous.state === "active" : previous.state !== "active") fail("state_conflict", "当前绑定状态不能办理此动作");
      let verification = previous.verification;
      if (active) {
        const verified = await this.verifiedIn(context, previous); if (verified.enterprise.state !== "active") fail("state_conflict", "停用企业不能启用商户");
        const settings = await this.configurations.currentIn(context, previous);
        if (!this.sources.assertCallbackRouteIn) return unavailable("本Core原支付回调注册");
        await this.sources.assertCallbackRouteIn(context, previous, settings); verification = verified.verification;
      }
      const value = MerchantBinding.parse({ ...previous, revision: previous.revision + 1, state: active ? "active" : "disabled", verification,
        updatedAt: this.clock().toISOString(), updatedBy: principal.subjectId, evidence: command.evidence });
      await context.store.paymentIntegrations.saveBinding(value, previous.revision); return { bindingId: value.id, revision: value.revision, job: null, itemId: null };
    });
  }
  originalPayment(principal: CorePrincipal, enterpriseId: string, bindingId: string, itemId: string) {
    return this.execution.run({ principal, permission: "payment-integrations:read", purpose: "original_receipt" }, async context => {
      await this.enterprise(context, enterpriseId, "payment-integrations:read"); await this.binding(context, enterpriseId, bindingId);
      const original = await this.sources.originalForOperatorIn(context, Id.parse(itemId), enterpriseId);
      if (!original || original.reference.bindingId !== bindingId || original.item.enterpriseId !== enterpriseId) return fail("not_found", "原企业子单不存在或不可见");
      assertOriginalPayment(context, original);
      return OriginalPaymentSummary.parse({ reference: original.reference, state: original.item.state, orderRevision: original.order.revision, externalReference: original.item.externalReference,
        paymentConfirmedAt: original.item.paymentConfirmedAt, settlementRecordedAt: original.item.settlementRecordedAt, evidence: await context.store.paymentIntegrations.itemEvidence(itemId) });
    });
  }
  recover(principal: CorePrincipal, enterpriseId: string, bindingId: string, input: unknown) {
    const command = RequestPaymentRecovery.parse(input);
    return this.change(principal, enterpriseId, "payment-integrations:recover", "recover", bindingId, command, async context => {
      const binding = await this.binding(context, enterpriseId, bindingId), original = await this.sources.originalForOperatorIn(context, command.itemId, enterpriseId);
      if (!original || original.reference.bindingId !== bindingId || original.item.enterpriseId !== enterpriseId) return fail("not_found", "原企业子单不存在或不可见");
      assertOriginalPayment(context, original);
      if (!this.sources.enqueueRecoveryIn) return unavailable("原AsyncJob查单接点");
      const job = await this.sources.enqueueRecoveryIn(context, original, command.operationId);
      return { bindingId, revision: binding.revision, job, itemId: command.itemId };
    });
  }
  async assertReceiptIn(context: PaymentManagementContext<Native>, receipt: StoredPaymentIntegrationReceipt) {
    await this.enterprise(context, receipt.enterpriseId, "payment-integrations:read");
    if (receipt.tenantId !== context.tenantId || receipt.actorId !== context.principal.subjectId) fail("denied", "原收据不属于当前办理人");
    await this.binding(context, receipt.enterpriseId, receipt.bindingId);
    const version = await context.store.paymentIntegrations.version(receipt.bindingId, receipt.revision);
    if (!version || version.tenantId !== context.tenantId || version.enterpriseId !== receipt.enterpriseId) fail("state_conflict", "原商户收据缺少准确历史版本");
    if (receipt.action === "recover") {
      const original = receipt.itemId ? await this.sources.originalForOperatorIn(context, receipt.itemId, receipt.enterpriseId) : undefined;
      if (!original || original.reference.bindingId !== receipt.bindingId || original.item.enterpriseId !== receipt.enterpriseId) return fail("denied", "原查单收据不在当前业务范围");
      assertOriginalPayment(context, original);
    }
    return publicPaymentIntegrationReceipt(receipt);
  }
  original(principal: CorePrincipal, operationId: string) {
    return this.execution.run({ principal, permission: "payment-integrations:read", purpose: "original_receipt" }, async context => {
      const saved = await context.store.paymentIntegrations.operation(Id.parse(operationId)); if (saved.status !== "recorded") return { status: "unavailable" as const };
      return { status: "recorded" as const, receipt: await this.assertReceiptIn(context, saved.receipt) };
    });
  }
}
export function publicPaymentIntegrationReceipt(value: StoredPaymentIntegrationReceipt) { const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = value; return PaymentIntegrationReceipt.parse(receipt); }
