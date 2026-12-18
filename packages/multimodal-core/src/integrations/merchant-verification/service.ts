/** 草稿、人工确认和停用各自是原同 Native 操作；证据换版另建记录，原核验和支付引用永久保留。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { FileStorageApplication, FileStorageApplicationTransaction, FileStorageOwner } from "@rental-os/platform-server/files";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { PaymentIntegrationPermission } from "../payments/contracts";
import { DisableMerchantVerification, Id, MerchantEvidenceDownload, MerchantEvidencePurpose, MerchantEvidenceReference, MerchantVerificationCatalog, MerchantVerificationDetail, MerchantVerificationPage,
  MerchantVerificationPreview, MerchantVerificationQuery, MerchantVerificationReceipt, MerchantVerificationRecord, PrepareMerchantVerification, SaveMerchantVerification,
  VerifyMerchantIdentity, type MerchantManualDecision } from "./contracts";
import type { MerchantVerificationExecution, MerchantVerificationFileSource, MerchantVerificationManagementContext, StoredMerchantVerificationReceipt } from "./ports";
import { MerchantVerificationConfigurations } from "./configuration";
import { currentMerchantIdentityIn } from "./identity";
import { assertInteractiveMerchantReviewer, assertMerchantEnterprise, assertMerchantRecord, merchantDecisionHash, merchantFail, merchantVerificationReference } from "./rules";
import { MERCHANT_VERIFICATION_FILE_BINDING } from "./files";
export class MerchantVerificationService<Native> {
  constructor(readonly execution: MerchantVerificationExecution<Native>, readonly configurations: MerchantVerificationConfigurations<Native>,
    readonly files?: MerchantVerificationFileSource<Native>, readonly clock = () => new Date(),
    readonly downloads?: Pick<FileStorageApplication<FileStorageOwner & { merchantRecordId?: string }, FileStorageApplicationTransaction>, "downloadUrl">) {}
  private async record(context: MerchantVerificationManagementContext<Native>, enterpriseId: string, id: string) {
    const value = await context.store.merchantVerifications.get(Id.parse(id));
    if (!value || value.tenantId !== context.tenantId || value.enterpriseId !== enterpriseId) return merchantFail("not_found", "商户核验资料不存在或不可见");
    return assertMerchantRecord(value);
  }
  private expected(value: MerchantVerificationRecord | undefined, revision: number) {
    if ((value?.revision ?? 0) !== revision) merchantFail("revision_conflict", "商户核验资料已变化，请读取当前版本");
  }
  async assertReceiptIn(context: MerchantVerificationManagementContext<Native>, value: StoredMerchantVerificationReceipt) {
    await assertMerchantEnterprise(context, value.enterpriseId, "payment-integrations:read");
    if (value.tenantId !== context.tenantId || value.actorId !== context.access.userId) return merchantFail("denied", "原办理收据不属于当前身份");
    const original = await context.store.merchantVerifications.version(value.recordId, value.revision);
    if (!original || original.tenantId !== context.tenantId || original.enterpriseId !== value.enterpriseId || original.state !== value.state
      || (original.verification?.reference ?? null) !== value.verificationReference) return merchantFail("state_conflict", "原核验收据缺少匹配版本");
    assertMerchantRecord(original); await this.record(context, value.enterpriseId, value.recordId);
    const { actorId: _actor, fingerprint: _fingerprint, ...body } = value; return MerchantVerificationReceipt.parse(body);
  }
  private change(principal: CorePrincipal, enterpriseId: string, permission: PaymentIntegrationPermission, action: MerchantVerificationReceipt["action"], id: string | null,
    command: { operationId: string }, work: (context: MerchantVerificationManagementContext<Native>) => Promise<MerchantVerificationRecord>) {
    const fingerprint = requestFingerprint({ principal, enterpriseId, action: `merchant-verification-${action}`, id, command });
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: action === "verify" }, async context => {
      await assertMerchantEnterprise(context, enterpriseId, permission, true); const original = await context.store.merchantVerifications.operation(command.operationId);
      if (original.status !== "absent") {
        if (original.status !== "recorded" || original.receipt.actorId !== context.access.userId || original.receipt.fingerprint !== fingerprint
          || original.receipt.enterpriseId !== enterpriseId) return merchantFail("operation_conflict", "原操作号已经用于其他办理，请核对原结果");
        return this.assertReceiptIn(context, original.receipt);
      }
      const value = assertMerchantRecord(await work(context));
      const receipt = MerchantVerificationReceipt.parse({ operationId: command.operationId, tenantId: context.tenantId, enterpriseId, recordId: value.id,
        revision: value.revision, action, state: value.state, verificationReference: value.verification?.reference ?? null, receivedAt: this.clock().toISOString() });
      await context.store.merchantVerifications.saveReceipt({ ...receipt, actorId: context.access.userId, fingerprint }); return receipt;
    });
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = MerchantVerificationQuery.parse(input);
    return this.execution.run({ principal, permission: "payment-integrations:read", purpose: "business" }, async context => {
      await assertMerchantEnterprise(context, enterpriseId, "payment-integrations:read"); const result = await context.store.merchantVerifications.page(enterpriseId, query);
      for (const row of result.rows) { if (row.tenantId !== context.tenantId || row.enterpriseId !== enterpriseId) merchantFail("denied", "核验资料越出企业范围"); assertMerchantRecord(row); }
      return MerchantVerificationPage.parse(result);
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.execution.run({ principal, permission: "payment-integrations:read", purpose: "business" }, async context => {
      await assertMerchantEnterprise(context, enterpriseId, "payment-integrations:read"); const value = await this.record(context, enterpriseId, id);
      const can = async (permission: PaymentIntegrationPermission) => {
        try { await assertMerchantEnterprise(context, enterpriseId, permission, true); return true; }
        catch (error) { if (error instanceof MultimodalError && ["denied", "state_conflict"].includes(error.code)) return false; throw error; }
      };
      const manage = await can("payment-integrations:manage"), verify = await can("payment-integrations:verify");
      return MerchantVerificationDetail.parse({ value, canEdit: manage && value.state === "draft", canVerify: verify && value.state === "draft" && Boolean(this.files),
        canDisable: verify && value.state === "verified", filesStatus: this.files ? "available" : "not_connected", downloadsStatus: this.downloads && this.files ? "available" : "not_connected" });
    });
  }
  catalog(principal: CorePrincipal, enterpriseId: string) {
    return this.execution.run({ principal, permission: "payment-integrations:manage", purpose: "business" }, async context => {
      await assertMerchantEnterprise(context, enterpriseId, "payment-integrations:manage", true);
      const accounts = (await context.store.directory.accounts(enterpriseId, null)).filter(value => value.tenantId === context.tenantId
        && value.enterpriseId === enterpriseId && value.partyId === null && value.state === "verified" && value.currency === "CNY");
      return MerchantVerificationCatalog.parse({ accounts: accounts.map(value => ({ id: value.id, revision: value.revision, accountName: value.accountName, bankName: value.bankName, lastFour: value.accountNumber.slice(-4) })),
        configurations: await this.configurations.catalogIn(context), filesStatus: this.files ? "available" : "not_connected" });
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveMerchantVerification.parse(input);
    return this.change(principal, enterpriseId, "payment-integrations:manage", "save", command.id ?? null, command, async context => {
      const previous = command.id ? await this.record(context, enterpriseId, command.id) : undefined; this.expected(previous, command.expectedRevision);
      if (previous && previous.state !== "draft") return merchantFail("state_conflict", "原人工核验不可覆盖，请停用后登记换版资料");
      if (command.supersedes) {
        if (command.supersedes.id === command.id) return merchantFail("state_conflict", "换版不能引用自身");
        const prior = await this.record(context, enterpriseId, command.supersedes.id); this.expected(prior, command.supersedes.revision);
        if (prior.state !== "disabled") return merchantFail("state_conflict", "须先停用旧核验，历史证据和支付引用继续保留");
      }
      await currentMerchantIdentityIn(context, enterpriseId, command);
      const choices = await this.configurations.catalogIn(context);
      if (!choices.some(value => value.id === command.configurationId && value.provider === command.provider && value.version === command.configurationVersion))
        return merchantFail("revision_conflict", "草稿须引用当前底座公开配置版本");
      const { id: _id, expectedRevision: _revision, operationId: _operation, ...fields } = command, now = this.clock().toISOString();
      const value = MerchantVerificationRecord.parse({ ...fields, id: previous?.id ?? randomUUID(), tenantId: context.tenantId, enterpriseId,
        revision: command.expectedRevision + 1, state: "draft", verification: null, disabledReason: null,
        createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now });
      await context.store.merchantVerifications.save(value, command.expectedRevision); return value;
    });
  }
  async prepareIn(context: MerchantVerificationManagementContext<Native>, enterpriseId: string, id: string, input: unknown): Promise<MerchantVerificationPreview> {
    const command = PrepareMerchantVerification.parse(input), enterprise = await assertMerchantEnterprise(context, enterpriseId, "payment-integrations:verify", true);
    assertInteractiveMerchantReviewer(context, this.clock());
    const value = await this.record(context, enterpriseId, id); this.expected(value, command.expectedRevision);
    if (value.state !== "draft" || enterprise.state !== "active") return merchantFail("state_conflict", "仅已开通企业的未核草稿可以人工核验");
    if (!this.files) return merchantFail("state_conflict", "公共文件商户证据 ACL 尚未接入，不能认定核验通过");
    if (MerchantEvidencePurpose.options.some(purpose => !value.files.some(file => file.purposes.includes(purpose))))
      return merchantFail("state_conflict", "证据须覆盖法律主体、商户签约、收款账户及收款限额");
    const identity = await currentMerchantIdentityIn(context, enterpriseId, value);
    await this.configurations.assertCurrentIn(context, value);
    const files = await this.files.inspectIn(context, enterpriseId, value.files, value.id);
    if (requestFingerprint(files.map(({ fileId, purposes }) => ({ fileId, purposes }))) !== requestFingerprint(value.files)) return merchantFail("state_conflict", "原文件证据集合不完整");
    if (Date.parse(identity.accountVerifiedAt) > this.clock().getTime() || files.some(file => Date.parse(file.version) > this.clock().getTime()))
      return merchantFail("state_conflict", "原账户或文件证据时间在未来，须先核清原来源");
    return MerchantVerificationPreview.parse({ id, enterpriseId, revision: value.revision, identity, files,
      materialHash: requestFingerprint({ value, identity, files }) });
  }
  prepare(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    return this.execution.run({ principal, permission: "payment-integrations:verify", purpose: "business" }, context => this.prepareIn(context, enterpriseId, id, input));
  }
  verify(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = VerifyMerchantIdentity.parse(input);
    return this.change(principal, enterpriseId, "payment-integrations:verify", "verify", id, command, async context => {
      const human = assertInteractiveMerchantReviewer(context, this.clock()), preview = await this.prepareIn(context, enterpriseId, id, { expectedRevision: command.expectedRevision });
      if (preview.materialHash !== command.materialHash) return merchantFail("revision_conflict", "核验资料、原账号、文件或配置已变化，请重新读取");
      const previous = await this.record(context, enterpriseId, id); this.expected(previous, command.expectedRevision);
      const now = this.clock().toISOString(), revision = previous.revision + 1;
      const decision: Omit<MerchantManualDecision, "sourceVersion"> = { reference: merchantVerificationReference(id, revision), verifiedRevision: revision,
        verifiedBy: context.access.userId, verifiedAt: now, reviewEvidence: command.evidence, identity: preview.identity, files: preview.files };
      const value = MerchantVerificationRecord.parse({ ...previous, revision, state: "verified", updatedBy: context.access.userId, updatedAt: now,
        verification: { ...decision, sourceVersion: merchantDecisionHash(previous, decision) } });
      await assertMerchantEnterprise(context, enterpriseId, "payment-integrations:verify", true);
      if (human !== assertInteractiveMerchantReviewer(context, this.clock())) return merchantFail("denied", "核验期间原会话或范围已变化");
      await context.store.merchantVerifications.save(value, previous.revision); return value;
    });
  }
  disable(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = DisableMerchantVerification.parse(input);
    return this.change(principal, enterpriseId, "payment-integrations:verify", "disable", id, command, async context => {
      assertInteractiveMerchantReviewer(context, this.clock()); const previous = await this.record(context, enterpriseId, id); this.expected(previous, command.expectedRevision);
      if (previous.state !== "verified") return merchantFail("state_conflict", "仅有效人工核验可以停用");
      const value = MerchantVerificationRecord.parse({ ...previous, revision: previous.revision + 1, state: "disabled", disabledReason: command.evidence,
        updatedBy: context.access.userId, updatedAt: this.clock().toISOString() });
      await context.store.merchantVerifications.save(value, previous.revision); return value;
    });
  }
  original(principal: CorePrincipal, operationId: string) {
    return this.execution.run({ principal, permission: "payment-integrations:read", purpose: "original_receipt" }, async context => {
      const saved = await context.store.merchantVerifications.operation(Id.parse(operationId));
      if (saved.status === "absent") return { status: "unavailable" as const };
      if (saved.status !== "recorded") return merchantFail("operation_conflict", "原操作号属于其他办理，不能据此重做");
      await assertMerchantEnterprise(context, saved.receipt.enterpriseId, "payment-integrations:read");
      return { status: "recorded" as const, receipt: await this.assertReceiptIn(context, saved.receipt) };
    });
  }
  history(principal: CorePrincipal, enterpriseId: string, id: string, revision: number) {
    return this.execution.run({ principal, permission: "payment-integrations:read", purpose: "original_receipt" }, async context => {
      await assertMerchantEnterprise(context, enterpriseId, "payment-integrations:read"); await this.record(context, enterpriseId, id);
      const value = await context.store.merchantVerifications.version(id, MerchantVerificationRecord.shape.revision.parse(revision));
      if (!value || value.tenantId !== context.tenantId || value.enterpriseId !== enterpriseId) return merchantFail("not_found", "原核验历史版本不存在");
      return assertMerchantRecord(value);
    });
  }
  async downloadEvidence(principal: CorePrincipal, enterpriseId: string, id: string, fileId: string) {
    fileId = MerchantEvidenceReference.shape.fileId.parse(fileId);
    if (!this.files || !this.downloads) return merchantFail("state_conflict", "公共文件受保护下载尚未接入");
    const inspect = () => this.execution.run({ principal, permission: "payment-integrations:read", purpose: "original_receipt" }, async context => {
      await assertMerchantEnterprise(context, enterpriseId, "payment-integrations:read"); const value = await this.record(context, enterpriseId, id);
      const selected = value.files.find(file => file.fileId === fileId); if (!selected) return merchantFail("denied", "该文件不属于原核验资料");
      const proofs = await this.files!.inspectIn(context, enterpriseId, [selected], value.id);
      const frozen = value.verification?.files.find(file => file.fileId === fileId);
      if (proofs.length !== 1 || frozen && requestFingerprint(frozen) !== requestFingerprint(proofs[0])) return merchantFail("revision_conflict", "原核验文件版本已经变化");
      return requestFingerprint({ value, proof: proofs[0] });
    });
    const original = await inspect();
    const reference = MerchantEvidenceDownload.parse(await this.downloads.downloadUrl(principal.tenantId, fileId, {
      businessType: MERCHANT_VERIFICATION_FILE_BINDING.businessType, businessId: enterpriseId,
      uploadScene: MERCHANT_VERIFICATION_FILE_BINDING.uploadScene, actorUserId: principal.subjectId, merchantRecordId: id }));
    if (reference.fileAssetId !== fileId || Date.parse(reference.expiresAt) <= this.clock().getTime() || await inspect() !== original)
      return merchantFail("revision_conflict", "文件读取期间原核验资料或下载引用已变化");
    return reference;
  }
}
