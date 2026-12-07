/** 外部客户生命周期与原会话的同库提交。Core拥有业务资格、责任检查及自己的原动作。 */
import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { randomBytes, randomUUID } from "node:crypto";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { ExternalClientApplication, ExternalClientPolicy, ExternalClientPolicySummary, ClientOperationReceipt, ClientRegistrationProgress, ClientClosureProgress,
  ClientProofSubmission, ClientRegistrationRequest, ExternalClientSummary, ClientAccountOriginalResult, ClientVerificationPurpose,
  ClientManagementOriginal, ClientManagementResult } from "@rental-os/platform-contracts/external-client";
import { PLATFORM_CLIENT_MANAGE_PERMISSION } from "@rental-os/platform-contracts/external-client";
import type { PlatformClientLoginResponse } from "@rental-os/platform-contracts/client-session";
import type { NewPlatformAuthenticationSession } from "../auth/auth-session.service";
import { hashPassword, verifyPassword } from "../../common/password";
import { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import { clientPolicy, managementAccountQuery, managementApplicationQuery } from "./contracts";
import { activeAccount, externalAccountSummary, lockClientTenant, normalizeClientPhone, readClientOperation,
  readClientPolicy, readExternalAccount, saveClientOperation, equalClientHash, maskClientPhone,
  type ExternalAccountRow, type ExternalClientDatabase, type ExternalClientTransaction } from "./store";
import { ClientVerificationService, lockExternalActor, type VerifiedExternalActor } from "./verification";
import type { TrustedPublicRequest } from "./public-portal";

export interface CustomerLifecycleParticipant<Tx extends ExternalClientTransaction> {
  readonly coreId: string;
  checkClosure(tx: Tx, tenantId: string, userId: string, reason: string): Promise<{ allowed: boolean; reasons: readonly string[] }>;
  /** 与身份关闭同一事务；只关闭该Core关系，保留原订单、账票和他人权利。 */
  close(tx: Tx, tenantId: string, userId: string, reason: string): Promise<void>;
}
export interface PreparedClientSession {
  readonly session: NewPlatformAuthenticationSession;
  readonly response: PlatformClientLoginResponse;
  readonly credentialVersion: number;
}
export interface ExternalCustomerHost<Tx extends ExternalClientTransaction> {
  readonly database: ExternalClientDatabase<Tx>;
  readonly verification: ClientVerificationService<Tx>;
  readonly users: { findUserById(id: string, tx?: Tx): Promise<SystemUserRow | undefined> };
  readonly lifecycle?: readonly CustomerLifecycleParticipant<Tx>[];
  /** 必须对当前固定Core声明及部署核验；租户配置不能制造客户权限。 */
  readonly validateCorePolicy?: (tx: Tx, policy: ExternalClientPolicy, tenantId: string) => Promise<void>;
  readonly coreCatalogue?: () => readonly import("@rental-os/platform-contracts/external-client").ExternalClientCoreCatalogue[];
  readonly websites?: readonly { readonly id: string; readonly tenantCode: string; readonly origin: string }[];
}
type ApplicationRow = { id: string; userId: string; kind: ExternalClientApplication["kind"]; state: ExternalClientApplication["state"];
  reason: string; decisionReason?: string | null; handledAt?: Date | null; revision: number; createdAt: Date };
const applicationSummary = ({ decisionReason, handledAt, ...row }: ApplicationRow): ExternalClientApplication => ({ ...row,
  createdAt: row.createdAt.toISOString(), ...(decisionReason ? { decisionReason } : {}), ...(handledAt ? { handledAt: handledAt.toISOString() } : {}) });
const operationPurpose: Readonly<Record<string, ClientVerificationPurpose>> = { registration: "register", sms_login: "login",
  reset_password: "reset_password", change_phone: "change_phone", closure: "closure" };
const searchPattern = (value: string) => `%${value.replace(/[!%_]/gu, character => `!${character}`)}%`;

export class ExternalCustomerService<Tx extends ExternalClientTransaction = ExternalClientTransaction> {
  private issuer?: { prepare(account: ExternalAccountRow): Promise<PreparedClientSession>; assertPassword(password: string): Promise<void> };
  private readonly participants: ReadonlyMap<string, CustomerLifecycleParticipant<Tx>>;
  constructor(readonly host: ExternalCustomerHost<Tx>) {
    const participants = host.lifecycle ?? [];
    if (new Set(participants.map(participant => participant.coreId)).size !== participants.length) throw new Error("客户生命周期Core参加者不能重复");
    this.participants = new Map(participants.map(participant => [participant.coreId, participant]));
  }
  attachIssuer(issuer: NonNullable<ExternalCustomerService<Tx>["issuer"]>): void {
    if (this.issuer) throw new Error("客户原会话签发参加者只能装配一次");
    this.issuer = issuer;
  }
  private requireIssuer() { if (!this.issuer) throw new ServiceUnavailableException("原客户认证服务尚未装配"); return this.issuer; }
  operationId(tenantId: string, kind: string, requestKey: string) { return this.host.verification.hash("operation", [tenantId, kind, requestKey]); }
  private async management<T>(work: (tx: Tx, tenantId: string, actor: SystemUserRow) => Promise<T>): Promise<T> {
    const principals = new PlatformPrincipalAuthority<Tx>(this.host.users), actor = principals.current();
    return this.host.database.$transaction(async tx => {
      const lease = await principals.lock(tx, actor, actor.tenantId);
      const require = (user: SystemUserRow) => {
        if (user.isSaasAdmin || user.identityKind === "external" || !user.isPlatformAdmin
          && (user.dataScope !== "all" || !user.permissions.includes(PLATFORM_CLIENT_MANAGE_PERMISSION)))
          throw new ForbiddenException("客户管理需要完整租户范围及客户管理权限");
      };
      require(lease.user);
      const result = await work(tx, actor.tenantId, lease.user);
      require(await lease.revalidate());
      return result;
    }, { isolationLevel: "ReadCommitted" });
  }
  async policy(tenantId: string): Promise<ExternalClientPolicySummary> {
    return this.host.database.$transaction(async tx => { await lockClientTenant(tx, tenantId); return readClientPolicy(tx, tenantId); }, { isolationLevel: "ReadCommitted" });
  }
  async managementPolicy(): Promise<ExternalClientPolicySummary | { revision: 0; policy: null }> {
    return this.management(async (tx, tenantId) => {
      const rows = await tx.$queryRaw<Array<{ tenantId: string }>>`SELECT tenantId FROM platform_client_policies WHERE tenantId=${tenantId} FOR UPDATE`;
      return rows.length ? readClientPolicy(tx, tenantId) : { revision: 0, policy: null };
    });
  }
  async coreCatalogue() { return this.management(async () => this.host.coreCatalogue?.() ?? []); }
  async websites() { return this.management(async (tx, tenantId) => {
    const tenants = await tx.$queryRaw<Array<{ code: string }>>`SELECT code FROM Tenant WHERE id=${tenantId}`;
    return (this.host.websites ?? []).filter(site => site.tenantCode.toLowerCase() === tenants[0]?.code.toLowerCase()).map(({ id, origin }) => ({ id, origin }));
  }); }
  async savePolicy(input: import("@rental-os/platform-contracts/external-client").ClientPolicySaveRequest) {
    const policy = clientPolicy.parse(input.policy);
    return this.management(async (tx, tenantId, actor) => {
      const operationId = this.operationId(tenantId, "policy", input.requestKey), inputHash = this.host.verification.hash("operation-input", { ...input, actorId: actor.id });
      const original = await readClientOperation(tx, tenantId, operationId);
      if (original) {
        if (original.kind !== "policy" || original.actorId !== actor.id || !equalClientHash(inputHash, original.inputHash))
          throw new ConflictException("原客户政策操作不能更换输入或人员");
        return readClientPolicy(tx, tenantId);
      }
      const rows = await tx.$queryRaw<Array<{ revision: number }>>`SELECT revision FROM platform_client_policies WHERE tenantId=${tenantId} FOR UPDATE`;
      if ((rows[0]?.revision ?? 0) !== input.revision) throw new ConflictException("客户政策已变化，请重新读取");
      if (policy.cores.length && !this.host.validateCorePolicy) throw new ServiceUnavailableException("客户Core政策校验参加者未配置");
      await this.host.validateCorePolicy?.(tx, policy, tenantId);
      const revision = input.revision + 1;
      await tx.$executeRaw`INSERT INTO platform_client_policies (tenantId,revision,policy,updatedBy,createdAt,updatedAt)
        VALUES (${tenantId},${revision},${JSON.stringify(policy)},${actor.id},NOW(3),NOW(3))
        ON DUPLICATE KEY UPDATE revision=VALUES(revision),policy=VALUES(policy),updatedBy=VALUES(updatedBy),updatedAt=NOW(3)`;
      await tx.$executeRaw`INSERT INTO OperationLog (id,tenantId,userId,action,detail,createdAt)
        VALUES (UUID(),${tenantId},${actor.id},'client.policy.changed',${JSON.stringify({ revision })},NOW(3))`;
      await saveClientOperation(tx, tenantId, { operationId, kind: "policy", state: "completed", policyRevision: revision }, inputHash, actor.id);
      return { ...policy, revision };
    });
  }
  /** 查询和原子关闭共用原结果投影；已完成邀请仍返回当前可用的本人链接，不把关闭说成撤回。 */
  private async managementOriginalResult(tx: Tx, tenantId: string, actorId: string, input: ClientManagementOriginal,
    original: NonNullable<Awaited<ReturnType<typeof readClientOperation>>>): Promise<ClientManagementResult> {
    if (original.actorId !== actorId || original.kind !== input.kind && original.kind !== "management_cancelled")
      throw new ForbiddenException("原客户管理操作不属于当前人员或用途");
    if (original.kind === "management_cancelled") return { state: "cancelled" };
    if (input.kind !== "invitation" || !original.receipt.account) return { state: "completed", receipt: original.receipt };
    const account = await readExternalAccount(tx, tenantId, { userId: original.receipt.account.id });
    const operationId = this.operationId(tenantId, input.kind, input.requestKey);
    const invitation = this.host.verification.hash("invitation-value", [tenantId, operationId]);
    const usable = account?.state === "pending" && account.invitationExpiresAt && account.invitationExpiresAt > new Date()
      && equalClientHash(this.host.verification.hash("invitation", invitation), account.invitationHash);
    return { state: "completed", receipt: original.receipt, ...(usable ? { invitation } : {}) };
  }
  async managementReceipt(input: ClientManagementOriginal): Promise<ClientManagementResult> {
    return this.management(async (tx, tenantId, actor) => {
      const operationId = this.operationId(tenantId, input.kind, input.requestKey), original = await readClientOperation(tx, tenantId, operationId);
      if (!original) return { state: "unknown" };
      return this.managementOriginalResult(tx, tenantId, actor.id, input, original);
    });
  }
  async cancelManagementOperation(input: ClientManagementOriginal): Promise<ClientManagementResult> {
    return this.management(async (tx, tenantId, actor) => {
      const operationId = this.operationId(tenantId, input.kind, input.requestKey), original = await readClientOperation(tx, tenantId, operationId);
      if (original) return this.managementOriginalResult(tx, tenantId, actor.id, input, original);
      await saveClientOperation(tx, tenantId, { operationId, kind: "management_cancelled", state: "completed" },
        this.host.verification.hash("management-cancelled", [tenantId, actor.id, input]), actor.id);
      return { state: "cancelled" };
    });
  }
  async passwordCandidate(tenantId: string, phone: string): Promise<ExternalAccountRow | undefined> {
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const policy = await readClientPolicy(tx, tenantId), account = await readExternalAccount(tx, tenantId, { phone });
      return policy.enabled && policy.passwordLogin && account && activeAccount(account) ? account : undefined;
    }, { isolationLevel: "ReadCommitted" });
  }
  async available(tenantId: string, userId: string): Promise<boolean> {
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const account = await readExternalAccount(tx, tenantId, { userId });
      // 入口关闭在新登录/业务处裁定；现有会话仍可按原收据合同读取本人结果。
      return Boolean(account && activeAccount(account));
    }, { isolationLevel: "ReadCommitted" });
  }
  async authorizationRevision(tenantId: string, userId: string): Promise<string> {
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const account = await readExternalAccount(tx, tenantId, { userId }), policy = await readClientPolicy(tx, tenantId);
      if (!account || !activeAccount(account)) throw new UnauthorizedException("客户账号不可用");
      return this.host.verification.hash("authorization", [account.userId, account.revision, account.state, policy.revision, policy.enabled, policy.cores]);
    }, { isolationLevel: "ReadCommitted" });
  }
  async createPasswordSession(input: NewPlatformAuthenticationSession, expectedVersion?: number) {
    return this.host.database.$transaction(async tx => {
      const users = await tx.$queryRaw<Array<{ tenantId: string }>>`SELECT tenantId FROM User WHERE id=${input.userId}`;
      if (users.length !== 1) throw new UnauthorizedException("客户账号不可用");
      await lockClientTenant(tx, users[0].tenantId);
      const policy = await readClientPolicy(tx, users[0].tenantId);
      if (!policy.enabled || !policy.passwordLogin) throw new ForbiddenException("密码登录已关闭");
      await this.persistSession(tx, users[0].tenantId, input, expectedVersion);
      return { ...input };
    }, { isolationLevel: "ReadCommitted" });
  }
  private async persistSession(tx: Tx, tenantId: string, input: NewPlatformAuthenticationSession, expectedVersion?: number) {
    const account = await readExternalAccount(tx, tenantId, { userId: input.userId });
    if (!account || !activeAccount(account) || input.audience !== "client" || !input.id.startsWith("zc1.") || input.currentWorkspaceId != null
      || !Number.isSafeInteger(expectedVersion) || account.tokenVersion !== expectedVersion) throw new ConflictException("客户凭据或状态已变化，请重新登录");
    await tx.authSession.create({ data: input });
    await tx.$executeRaw`UPDATE User SET lastLoginAt=NOW(3) WHERE id=${account.userId} AND tenantId=${tenantId}`;
  }
  async rotateSession(previousId: string, input: NewPlatformAuthenticationSession): Promise<boolean> {
    return this.host.database.$transaction(async tx => {
      const users = await tx.$queryRaw<Array<{ tenantId: string }>>`SELECT tenantId FROM User WHERE id=${input.userId}`;
      if (users.length !== 1) return false;
      const tenantId = users[0].tenantId;
      await lockClientTenant(tx, tenantId);
      const account = await readExternalAccount(tx, tenantId, { userId: input.userId });
      if (!account || !activeAccount(account) || input.audience !== "client" || !previousId.startsWith("zc1.")) return false;
      const revoked = await tx.authSession.updateMany({ where: { id: previousId, userId: input.userId, audience: "client", revokedAt: null, expiresAt: { gt: new Date() } },
        data: { revokedAt: new Date() } });
      if (revoked.count !== 1) return false;
      await this.persistSession(tx, tenantId, input, account.tokenVersion);
      return true;
    }, { isolationLevel: "ReadCommitted" });
  }
  private async updatePassword(tx: Tx, account: ExternalAccountRow, passwordHash: string): Promise<number> {
    const changed = await tx.$executeRaw`UPDATE User SET passwordHash=${passwordHash},tokenVersion=tokenVersion+1,
      mustChangePassword=FALSE,needsTenantOnboarding=FALSE,passwordChangedAt=NOW(3),updatedAt=NOW(3)
      WHERE id=${account.userId} AND tenantId=${account.tenantId} AND identityKind='external' AND tokenVersion=${account.tokenVersion}`;
    if (changed !== 1) throw new ConflictException("客户凭据已变化");
    await tx.authSession.updateMany({ where: { userId: account.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    return account.tokenVersion + 1;
  }
  async changePassword(tenantId: string, actor: VerifiedExternalActor, current: string, next: string): Promise<PlatformClientLoginResponse> {
    await this.requireIssuer().assertPassword(next);
    if (current === next) throw new BadRequestException("新密码不能与当前密码相同");
    const account = await this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); return lockExternalActor(tx, actor, tenantId);
    }, { isolationLevel: "ReadCommitted" });
    if (!account || !activeAccount(account) || !verifyPassword(account.passwordHash, current)) throw new BadRequestException("当前密码不正确");
    const passwordHash = hashPassword(next), prepared = await this.requireIssuer().prepare(account);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const policy = await readClientPolicy(tx, tenantId), fresh = await lockExternalActor(tx, actor, tenantId);
      if (!policy.enabled || fresh.state !== "active" || fresh.tokenVersion !== account.tokenVersion
        || fresh.passwordHash !== account.passwordHash) throw new ConflictException("客户凭据或状态已变化");
      const version = await this.updatePassword(tx, fresh, passwordHash);
      // 修改、撤销旧会话与签发同一原算法的新会话一并提交；SMS-only也可正常改密。
      await this.persistSession(tx, tenantId, prepared.session, version);
      await tx.$executeRaw`INSERT INTO OperationLog (id,tenantId,userId,action,detail,createdAt)
        VALUES (UUID(),${tenantId},${actor.userId},'client.password.changed','客户修改密码并撤销旧会话',NOW(3))`;
      return prepared.response;
    }, { isolationLevel: "ReadCommitted" });
  }
  private async createAccount(tx: Tx, tenantId: string, input: { phone: string; displayName: string; passwordHash: string;
    active: boolean; agreementVersion: string; invitationHash?: string }): Promise<ExternalAccountRow> {
    const id = randomUUID();
    await tx.$executeRaw`INSERT INTO User
      (id,tenantId,account,displayName,phone,passwordHash,identityKind,isSaasAdmin,isPlatformAdmin,isActive,mustChangePassword,needsTenantOnboarding,tokenVersion,createdAt,updatedAt)
      VALUES (${id},${tenantId},${`client:${input.phone}`},${input.displayName},${input.phone},${input.passwordHash},'external',FALSE,FALSE,
        ${input.active},FALSE,FALSE,1,NOW(3),NOW(3))`;
    await tx.$executeRaw`INSERT INTO platform_customer_accounts
      (userId,tenantId,phone,state,revision,agreementVersion,phoneVerifiedAt,invitationHash,invitationExpiresAt,createdAt,updatedAt)
      VALUES (${id},${tenantId},${input.phone},${input.active ? "active" : "pending"},1,${input.agreementVersion},
        ${input.invitationHash ? null : new Date()},${input.invitationHash ?? null},${input.invitationHash ? new Date(Date.now() + 48 * 60 * 60_000) : null},NOW(3),NOW(3))`;
    return (await readExternalAccount(tx, tenantId, { userId: id }))!;
  }
  private async application(tx: Tx, tenantId: string, userId: string, kind: ApplicationRow["kind"], reason: string) {
    const id = randomUUID();
    await tx.$executeRaw`INSERT INTO platform_client_applications (id,tenantId,userId,kind,state,reason,revision,createdAt,updatedAt)
      VALUES (${id},${tenantId},${userId},${kind},'pending',${reason},1,NOW(3),NOW(3))`;
    return applicationSummary({ id, userId, kind, state: "pending", reason, revision: 1, createdAt: new Date() });
  }
  private async duplicate(tx: Tx, tenantId: string, kind: string, input: ClientProofSubmission & object, actor?: VerifiedExternalActor) {
    const id = this.operationId(tenantId, kind, input.requestKey), original = await readClientOperation(tx, tenantId, id);
    if (!original) return undefined;
    if (original.kind !== kind || !equalClientHash(this.host.verification.hash("operation-input", input), original.inputHash)
      || actor && original.actorId !== actor.userId) throw new ConflictException("原操作键不能更换输入或主体");
    await this.host.verification.assertOriginalProof(tx, tenantId, input.challengeId, input.proof, id);
    return original.receipt;
  }
  async register(tenantId: string, input: ClientRegistrationRequest): Promise<ClientOperationReceipt> {
    await this.requireIssuer().assertPassword(input.password);
    const phone = normalizeClientPhone(input.phone);
    const original = await this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const receipt = await this.duplicate(tx, tenantId, "registration", input); if (receipt) return receipt;
      const policy = await readClientPolicy(tx, tenantId);
      if (policy.agreement.version !== input.agreementVersion) throw new ConflictException("注册协议已更新，请阅读后重新确认");
      await this.host.verification.usableProof(tx, tenantId, policy, { ...input, phone, purpose: "register" });
    }, { isolationLevel: "ReadCommitted" });
    if (original) return original;
    // 匿名无效证明和原请求重读不触发昂贵密码运算；运算在锁外，提交事务仍重新核验并消费证明。
    const passwordHash = hashPassword(input.password);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const original = await this.duplicate(tx, tenantId, "registration", input); if (original) return original;
      const policy = await readClientPolicy(tx, tenantId);
      if (policy.agreement.version !== input.agreementVersion) throw new ConflictException("注册协议已更新，请阅读后重新确认");
      const operationId = this.operationId(tenantId, "registration", input.requestKey);
      await this.host.verification.consume(tx, tenantId, policy, { ...input, phone, purpose: "register" }, operationId);
      let account = await readExternalAccount(tx, tenantId, { phone });
      if (account && !input.invitation) throw new ConflictException("此号码已有客户账号；审核、停用或关闭账号不会由注册恢复");
      if (account) {
        if (account.state !== "pending" || !account.invitationHash) throw new ForbiddenException("开户邀请不可用");
        await this.updatePassword(tx, account, passwordHash);
        await tx.$executeRaw`UPDATE User SET isActive=TRUE WHERE id=${account.userId} AND tenantId=${tenantId}`;
        await tx.$executeRaw`UPDATE platform_customer_accounts SET state='active',revision=revision+1,agreementVersion=${input.agreementVersion},
          phoneVerifiedAt=NOW(3),invitationHash=NULL,invitationExpiresAt=NULL,updatedAt=NOW(3) WHERE tenantId=${tenantId} AND userId=${account.userId}`;
        account = (await readExternalAccount(tx, tenantId, { userId: account.userId }))!;
      } else account = await this.createAccount(tx, tenantId, { phone, displayName: input.displayName,
        passwordHash, active: policy.registration === "self_service", agreementVersion: input.agreementVersion });
      const application = account.state === "pending" ? await this.application(tx, tenantId, account.userId, "registration", "客户完成手机号验证及协议确认，等待开通审核") : undefined;
      const receipt: ClientOperationReceipt = { operationId, kind: "registration", state: "completed", account: externalAccountSummary(account), application, signInRequired: true };
      await saveClientOperation(tx, tenantId, receipt, this.host.verification.hash("operation-input", input), undefined, input.challengeId);
      return receipt;
    }, { isolationLevel: "ReadCommitted" });
  }
  async smsLogin(tenantId: string, input: ClientProofSubmission & { phone: string }) {
    const phone = normalizeClientPhone(input.phone), candidate = await this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const original = await this.duplicate(tx, tenantId, "sms_login", input);
      if (original) return { original };
      const policy = await readClientPolicy(tx, tenantId);
      // 先核号码控制权再判断账号，避免任意无效proof探测已注册/已停用手机号。
      await this.host.verification.usableProof(tx, tenantId, policy, { ...input, phone, purpose: "login" });
      return { account: await readExternalAccount(tx, tenantId, { phone }) };
    }, { isolationLevel: "ReadCommitted" });
    if (candidate.original) return { status: "completed" as const, receipt: candidate.original };
    if (!candidate.account || !activeAccount(candidate.account)) throw new UnauthorizedException("当前客户账号不可登录");
    const account = candidate.account, prepared = await this.requireIssuer().prepare(account);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const original = await this.duplicate(tx, tenantId, "sms_login", input);
      if (original) return { status: "completed" as const, receipt: original };
      const policy = await readClientPolicy(tx, tenantId);
      if (!policy.smsLogin) throw new ForbiddenException("短信登录已关闭");
      const operationId = this.operationId(tenantId, "sms_login", input.requestKey);
      await this.host.verification.consume(tx, tenantId, policy, { ...input, phone, purpose: "login" }, operationId);
      await this.persistSession(tx, tenantId, prepared.session, prepared.credentialVersion);
      const receipt: ClientOperationReceipt = { operationId, kind: "sms_login", state: "completed", signInRequired: true };
      await saveClientOperation(tx, tenantId, receipt, this.host.verification.hash("operation-input", input), account.userId, input.challengeId);
      return { status: "authenticated" as const, operationId, login: prepared.response };
    }, { isolationLevel: "ReadCommitted" });
  }
  async resetPassword(tenantId: string, input: ClientProofSubmission & { phone: string; newPassword: string }): Promise<ClientOperationReceipt> {
    await this.requireIssuer().assertPassword(input.newPassword);
    const phone = normalizeClientPhone(input.phone);
    const original = await this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const receipt = await this.duplicate(tx, tenantId, "reset_password", input); if (receipt) return receipt;
      const policy = await readClientPolicy(tx, tenantId);
      await this.host.verification.usableProof(tx, tenantId, policy, { ...input, phone, purpose: "reset_password" });
    }, { isolationLevel: "ReadCommitted" });
    if (original) return original;
    const passwordHash = hashPassword(input.newPassword);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const original = await this.duplicate(tx, tenantId, "reset_password", input); if (original) return original;
      const policy = await readClientPolicy(tx, tenantId), operationId = this.operationId(tenantId, "reset_password", input.requestKey);
      await this.host.verification.consume(tx, tenantId, policy, { ...input, phone, purpose: "reset_password" }, operationId);
      const account = await readExternalAccount(tx, tenantId, { phone });
      if (!account || account.state !== "active") throw new ForbiddenException("当前账号不能重置密码");
      await this.updatePassword(tx, account, passwordHash);
      const receipt: ClientOperationReceipt = { operationId, kind: "reset_password", state: "completed", signInRequired: true };
      await saveClientOperation(tx, tenantId, receipt, this.host.verification.hash("operation-input", input), account.userId, input.challengeId);
      return receipt;
    }, { isolationLevel: "ReadCommitted" });
  }
  async changePhone(tenantId: string, actor: VerifiedExternalActor, input: ClientProofSubmission & { phone: string }): Promise<ClientOperationReceipt> {
    const phone = normalizeClientPhone(input.phone);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); const account = await lockExternalActor(tx, actor, tenantId);
      const original = await this.duplicate(tx, tenantId, "change_phone", input, actor); if (original) return original;
      const policy = await readClientPolicy(tx, tenantId), operationId = this.operationId(tenantId, "change_phone", input.requestKey);
      await this.host.verification.consume(tx, tenantId, policy, { ...input, phone, purpose: "change_phone" }, operationId, actor);
      if (await readExternalAccount(tx, tenantId, { phone })) throw new ConflictException("目标号码已绑定客户账号");
      await tx.$executeRaw`UPDATE User SET phone=${phone},account=${`client:${phone}`},tokenVersion=tokenVersion+1,updatedAt=NOW(3)
        WHERE id=${account.userId} AND tenantId=${tenantId} AND identityKind='external'`;
      await tx.$executeRaw`UPDATE platform_customer_accounts SET phone=${phone},phoneVerifiedAt=NOW(3),revision=revision+1,updatedAt=NOW(3)
        WHERE userId=${account.userId} AND tenantId=${tenantId}`;
      await tx.authSession.updateMany({ where: { userId: account.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      const receipt: ClientOperationReceipt = { operationId, kind: "change_phone", state: "completed", signInRequired: true };
      await saveClientOperation(tx, tenantId, receipt, this.host.verification.hash("operation-input", input), actor.userId, input.challengeId);
      return receipt;
    }, { isolationLevel: "ReadCommitted" });
  }
  async receipt(tenantId: string, input: ClientProofSubmission & { kind: string }, address: TrustedPublicRequest): Promise<ClientAccountOriginalResult> {
    await this.host.verification.limitRecovery(tenantId, address);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); const id = this.operationId(tenantId, input.kind, input.requestKey);
      const purpose = operationPurpose[input.kind]; if (!purpose) throw new BadRequestException("原办理用途未登记");
      const challenge = await this.host.verification.recoveryProof(tx, tenantId, input.challengeId, input.proof, purpose, id);
      const original = await readClientOperation(tx, tenantId, id);
      if (!original) return { state: "unknown" };
      if (original.challengeId !== input.challengeId || !challenge.consumedAt
        || ![input.kind, `${input.kind}_cancelled`].includes(original.kind)) throw new ForbiddenException("原客户办理定位不匹配");
      await this.host.verification.assertOriginalProof(tx, tenantId, input.challengeId, input.proof, id);
      return original.kind === `${input.kind}_cancelled` ? { state: "cancelled" } : { state: "completed", receipt: original.receipt };
    }, { isolationLevel: "ReadCommitted" });
  }
  async cancelOriginal(tenantId: string, input: ClientProofSubmission & { kind: string }, address: TrustedPublicRequest): Promise<ClientAccountOriginalResult> {
    await this.host.verification.limitRecovery(tenantId, address, true);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); const id = this.operationId(tenantId, input.kind, input.requestKey);
      const purpose = operationPurpose[input.kind]; if (!purpose) throw new BadRequestException("原办理用途未登记");
      const challenge = await this.host.verification.recoveryProof(tx, tenantId, input.challengeId, input.proof, purpose, id);
      const original = await readClientOperation(tx, tenantId, id);
      if (original) {
        if (original.challengeId !== input.challengeId || !challenge.consumedAt
          || ![input.kind, `${input.kind}_cancelled`].includes(original.kind)) throw new ForbiddenException("原办理定位不匹配");
        return original.kind === `${input.kind}_cancelled` ? { state: "cancelled" } : { state: "completed", receipt: original.receipt };
      }
      if (challenge.consumedAt) throw new ServiceUnavailableException("原证明已消费但原办理记录缺失，不能取消或重做");
      // 同一租户锁内关闭原键并消费恢复证明。迟到办理在duplicate处拒绝，不能换输入复活。
      await tx.$executeRaw`UPDATE platform_client_challenges SET consumedAt=NOW(3),operationId=${id},proofExpiresAt=NOW(3),updatedAt=NOW(3)
        WHERE tenantId=${tenantId} AND id=${input.challengeId} AND consumedAt IS NULL`;
      await saveClientOperation(tx, tenantId, { operationId: id, kind: `${input.kind}_cancelled`, state: "completed" },
        this.host.verification.hash("account-cancelled", input), challenge.subjectId ?? undefined, input.challengeId);
      return { state: "cancelled" };
    }, { isolationLevel: "ReadCommitted" });
  }
  async registrationProgress(tenantId: string, input: ClientProofSubmission, address: TrustedPublicRequest): Promise<ClientRegistrationProgress> {
    await this.host.verification.limitRecovery(tenantId, address);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const id = this.operationId(tenantId, "registration", input.requestKey), original = await readClientOperation(tx, tenantId, id);
      if (!original || original.kind !== "registration" || original.challengeId !== input.challengeId || !original.receipt.account)
        throw new ForbiddenException("原注册申请不能核定");
      await this.host.verification.assertOriginalProof(tx, tenantId, input.challengeId, input.proof, id);
      const account = await readExternalAccount(tx, tenantId, { userId: original.receipt.account.id });
      if (!account) throw new ForbiddenException("原注册身份不能核定");
      const rows = await tx.$queryRaw<ApplicationRow[]>`SELECT id,userId,kind,state,reason,decisionReason,handledAt,revision,createdAt
        FROM platform_client_applications WHERE tenantId=${tenantId} AND userId=${account.userId} AND kind='registration'
        ORDER BY createdAt DESC,id DESC LIMIT 1`;
      // 注册证明只恢复原开户及审核状态，不把此长期原定位扩成读取后来登录号码/资料的权利。
      return { account: { ...original.receipt.account, state: account.state, revision: account.revision },
        ...(rows[0] ? { application: applicationSummary(rows[0]) } : {}) };
    }, { isolationLevel: "ReadCommitted" });
  }
  async closureProgress(tenantId: string, input: ClientProofSubmission, address: TrustedPublicRequest): Promise<ClientClosureProgress> {
    await this.host.verification.limitRecovery(tenantId, address);
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId);
      const id = this.operationId(tenantId, "closure", input.requestKey), original = await readClientOperation(tx, tenantId, id);
      const application = original?.receipt.application;
      if (!original || original.kind !== "closure" || original.challengeId !== input.challengeId || !original.actorId
        || !application || application.kind !== "closure" || application.userId !== original.actorId)
        throw new ForbiddenException("原注销申请不能核定");
      const challenge = await this.host.verification.recoveryProof(tx, tenantId, input.challengeId, input.proof, "closure", id);
      if (!challenge.consumedAt || challenge.subjectId !== original.actorId) throw new ForbiddenException("原注销证明与申请主体不匹配");
      const rows = await tx.$queryRaw<ApplicationRow[]>`SELECT id,userId,kind,state,reason,decisionReason,handledAt,revision,createdAt
        FROM platform_client_applications WHERE tenantId=${tenantId} AND id=${application.id} AND userId=${original.actorId} AND kind='closure' FOR UPDATE`;
      if (rows.length !== 1) throw new ServiceUnavailableException("原注销申请处理进度不可核定");
      const current = applicationSummary(rows[0]);
      // 审核会撤销会话。原消费证明只恢复这份申请的结果，不能查询后来申请或账号资料，也不改变原提交回执。
      return { application: { ...application, state: current.state, revision: current.revision,
        ...(current.decisionReason ? { decisionReason: current.decisionReason } : {}), ...(current.handledAt ? { handledAt: current.handledAt } : {}) } };
    }, { isolationLevel: "ReadCommitted" });
  }
  async invite(input: { requestKey: string; phone: string; displayName: string }) {
    const phone = normalizeClientPhone(input.phone), passwordHash = hashPassword(randomBytes(48).toString("base64url"));
    return this.management(async (tx, tenantId, actor) => {
      const policy = await readClientPolicy(tx, tenantId); if (!policy.enabled) throw new ForbiddenException("客户入口已关闭");
      const operationId = this.operationId(tenantId, "invitation", input.requestKey);
      const inputHash = this.host.verification.hash("operation-input", { ...input, actorId: actor.id });
      const invitation = this.host.verification.hash("invitation-value", [tenantId, operationId]);
      const original = await readClientOperation(tx, tenantId, operationId);
      if (original) {
        if (original.actorId !== actor.id || !equalClientHash(inputHash, original.inputHash)) throw new ConflictException("原开户邀请不能更换输入或人员");
        return { receipt: original.receipt, invitation };
      }
      let account = await readExternalAccount(tx, tenantId, { phone });
      if (account) {
        if (account.state !== "pending" || !account.invitationHash || !account.invitationExpiresAt || account.invitationExpiresAt > new Date())
          throw new ConflictException("该号码已有客户账号或有效邀请，请从原客户处理");
        // 仅续发已经到期、尚未验证的人工开户；新凭据版本使旧短信证明和邀请同时失效。
        await this.updatePassword(tx, account, passwordHash);
        await tx.$executeRaw`UPDATE platform_customer_accounts SET invitationHash=${this.host.verification.hash("invitation", invitation)},
          invitationExpiresAt=${new Date(Date.now() + 48 * 60 * 60_000)},revision=revision+1,updatedAt=NOW(3) WHERE tenantId=${tenantId} AND userId=${account.userId}`;
        account = (await readExternalAccount(tx, tenantId, { userId: account.userId }))!;
      } else account = await this.createAccount(tx, tenantId, { phone, displayName: input.displayName, passwordHash,
          active: false, agreementVersion: "", invitationHash: this.host.verification.hash("invitation", invitation) });
      const receipt: ClientOperationReceipt = { operationId, kind: "invitation", state: "completed", account: externalAccountSummary(account) };
      await saveClientOperation(tx, tenantId, receipt, inputHash, actor.id);
      return { receipt, invitation };
    });
  }
  async accounts(query: import("@rental-os/platform-contracts/external-client").ExternalClientAccountQuery = {}): Promise<import("@rental-os/platform-contracts/external-client").ExternalClientPage<ExternalClientSummary>> {
    const input = managementAccountQuery.parse(query), after = input.after ?? "", search = input.search ?? "", pattern = searchPattern(search);
    const phoneTail = /^[0-9]{4}$/u.test(search) ? search : "";
    return this.management(async (tx, tenantId) => {
      const rows = await tx.$queryRaw<Array<Pick<ExternalAccountRow, "userId" | "displayName" | "phone" | "state" | "revision" | "createdAt">>>`
        SELECT c.userId,u.displayName,c.phone,c.state,c.revision,c.createdAt,c.invitationExpiresAt FROM platform_customer_accounts c
        JOIN User u ON u.id=c.userId AND u.tenantId=c.tenantId AND u.identityKind='external'
        WHERE c.tenantId=${tenantId} AND c.userId>${after} AND (${input.state ?? ""}='' OR c.state=${input.state ?? ""})
          AND (${search}='' OR u.displayName LIKE ${pattern} ESCAPE '!' OR (${phoneTail}<>'' AND RIGHT(c.phone,4)=${phoneTail}))
        ORDER BY c.userId LIMIT 101`;
      return { items: rows.slice(0, 100).map(row => externalAccountSummary(row as ExternalAccountRow)),
        ...(rows.length > 100 ? { nextCursor: rows[99].userId } : {}) };
    });
  }
  async applications(query: import("@rental-os/platform-contracts/external-client").ExternalClientApplicationQuery = {}): Promise<import("@rental-os/platform-contracts/external-client").ExternalClientPage<ExternalClientApplication>> {
    const input = managementApplicationQuery.parse(query), after = input.after ?? "", search = input.search ?? "", pattern = searchPattern(search);
    const phoneTail = /^[0-9]{4}$/u.test(search) ? search : "";
    return this.management(async (tx, tenantId) => {
      const rows = await tx.$queryRaw<Array<ApplicationRow & { displayName: string; phone: string }>>`
        SELECT a.id,a.userId,a.kind,a.state,a.reason,a.decisionReason,a.handledAt,a.revision,a.createdAt,u.displayName,c.phone
        FROM platform_client_applications a JOIN platform_customer_accounts c ON c.tenantId=a.tenantId AND c.userId=a.userId
        JOIN User u ON u.id=c.userId AND u.tenantId=c.tenantId AND u.identityKind='external'
        WHERE a.tenantId=${tenantId} AND a.state=${input.state} AND a.id>${after}
          AND (${search}='' OR u.displayName LIKE ${pattern} ESCAPE '!' OR (${phoneTail}<>'' AND RIGHT(c.phone,4)=${phoneTail}))
        ORDER BY a.id LIMIT 101`;
      return { items: rows.slice(0, 100).map(({ displayName, phone, ...row }) => ({ ...applicationSummary(row),
        customer: { displayName, maskedPhone: maskClientPhone(phone) } })), ...(rows.length > 100 ? { nextCursor: rows[99].id } : {}) };
    });
  }
  async inspectApplication(id: string): Promise<import("@rental-os/platform-contracts/external-client").ClientApplicationInspection> {
    return this.management(async (tx, tenantId) => {
      const rows = await tx.$queryRaw<ApplicationRow[]>`SELECT id,userId,kind,state,reason,decisionReason,handledAt,revision,createdAt FROM platform_client_applications
        WHERE tenantId=${tenantId} AND id=${id} FOR UPDATE`;
      if (rows.length !== 1) throw new ForbiddenException("客户申请不属于当前租户");
      const application = rows[0], account = await readExternalAccount(tx, tenantId, { userId: application.userId });
      if (!account) throw new ForbiddenException("客户申请身份不能核定");
      const checks = application.kind === "closure" && application.state === "pending"
        ? await this.closureParticipants(tx, tenantId, account.userId, application.reason) : undefined;
      return { application: applicationSummary(application), account: externalAccountSummary(account),
        ...(checks ? { closureChecks: checks.map(({ coreId, allowed, reasons }) => ({ coreId, allowed, reasons })) } : {}) };
    });
  }
  async setActive(input: { requestKey: string; id: string; revision: number; active: boolean; reason: string }) {
    return this.management(async (tx, tenantId, actor) => {
      const id = this.operationId(tenantId, "account_state", input.requestKey), inputHash = this.host.verification.hash("operation-input", { ...input, actorId: actor.id });
      const original = await readClientOperation(tx, tenantId, id);
      if (original) { if (original.actorId !== actor.id || !equalClientHash(inputHash, original.inputHash)) throw new ConflictException("原客户状态操作不匹配"); return original.receipt; }
      const account = await readExternalAccount(tx, tenantId, { userId: input.id });
      if (!account || account.revision !== input.revision || !["active", "suspended"].includes(account.state)) throw new ConflictException("仅可停用或恢复已正式开通的客户");
      await tx.$executeRaw`UPDATE platform_customer_accounts SET state=${input.active ? "active" : "suspended"},revision=revision+1,updatedAt=NOW(3)
        WHERE tenantId=${tenantId} AND userId=${input.id}`;
      await tx.$executeRaw`UPDATE User SET isActive=${input.active},tokenVersion=tokenVersion+1,updatedAt=NOW(3) WHERE tenantId=${tenantId} AND id=${input.id}`;
      await tx.authSession.updateMany({ where: { userId: input.id, revokedAt: null }, data: { revokedAt: new Date() } });
      const receipt: ClientOperationReceipt = { operationId: id, kind: "account_state", state: "completed",
        account: externalAccountSummary((await readExternalAccount(tx, tenantId, { userId: input.id }))!) };
      await saveClientOperation(tx, tenantId, receipt, inputHash, actor.id); return receipt;
    });
  }
  private async closureParticipants(tx: Tx, tenantId: string, userId: string, reason: string) {
    const policy = await readClientPolicy(tx, tenantId), history = await tx.$queryRaw<Array<{ coreId: string }>>`
      SELECT coreId FROM platform_client_core_admissions WHERE tenantId=${tenantId} AND userId=${userId} ORDER BY coreId FOR UPDATE`;
    const coreIds = [...new Set([...policy.cores.map(core => core.coreId), ...history.map(row => row.coreId)])].sort();
    const results = [];
    for (const coreId of coreIds) {
      const participant = this.participants.get(coreId);
      if (!participant) throw new ServiceUnavailableException(`缺少${coreId}的客户注销责任检查，不能判定无在办业务`);
      const result = await participant.checkClosure(tx, tenantId, userId, reason);
      if (typeof result.allowed !== "boolean" || !Array.isArray(result.reasons) || result.reasons.some(value => typeof value !== "string" || value.length > 1000))
        throw new ServiceUnavailableException("Core注销依据无法核定");
      results.push({ coreId, participant, ...result });
    }
    return results;
  }
  async requestClosure(tenantId: string, actor: VerifiedExternalActor, input: ClientProofSubmission & { reason: string }): Promise<ClientOperationReceipt> {
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); const account = await lockExternalActor(tx, actor, tenantId);
      const original = await this.duplicate(tx, tenantId, "closure", input, actor); if (original) return original;
      const policy = await readClientPolicy(tx, tenantId), operationId = this.operationId(tenantId, "closure", input.requestKey);
      await this.host.verification.consume(tx, tenantId, policy, { ...input, phone: account.phone, purpose: "closure" }, operationId, actor);
      await this.closureParticipants(tx, tenantId, actor.userId, input.reason);
      await tx.$executeRaw`UPDATE platform_customer_accounts SET state='closure_pending',revision=revision+1,updatedAt=NOW(3)
        WHERE tenantId=${tenantId} AND userId=${actor.userId}`;
      const application = await this.application(tx, tenantId, actor.userId, "closure", input.reason);
      const receipt: ClientOperationReceipt = { operationId, kind: "closure", state: "completed", application };
      await saveClientOperation(tx, tenantId, receipt, this.host.verification.hash("operation-input", input), actor.userId, input.challengeId); return receipt;
    }, { isolationLevel: "ReadCommitted" });
  }
  async ownAccount(tenantId: string, actor: VerifiedExternalActor) {
    return this.host.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); const account = await lockExternalActor(tx, actor, tenantId);
      const applications = await tx.$queryRaw<ApplicationRow[]>`SELECT id,userId,kind,state,reason,decisionReason,handledAt,revision,createdAt
        FROM platform_client_applications WHERE tenantId=${tenantId} AND userId=${actor.userId} ORDER BY createdAt DESC,id DESC LIMIT 20`;
      return { account: externalAccountSummary(account), applications: applications.map(applicationSummary) };
    }, { isolationLevel: "ReadCommitted" });
  }
  async decideApplication(input: { requestKey: string; id: string; revision: number; approve: boolean; reason: string }) {
    return this.management(async (tx, tenantId, actor) => {
      const id = this.operationId(tenantId, "application_decision", input.requestKey), inputHash = this.host.verification.hash("operation-input", { ...input, actorId: actor.id });
      const original = await readClientOperation(tx, tenantId, id);
      if (original) { if (original.actorId !== actor.id || !equalClientHash(inputHash, original.inputHash)) throw new ConflictException("原申请处理不匹配"); return original.receipt; }
      const rows = await tx.$queryRaw<ApplicationRow[]>`SELECT id,userId,kind,state,reason,decisionReason,handledAt,revision,createdAt FROM platform_client_applications
        WHERE tenantId=${tenantId} AND id=${input.id} FOR UPDATE`;
      const application = rows[0];
      if (rows.length !== 1 || application.state !== "pending" || application.revision !== input.revision) throw new ConflictException("客户申请已被处理");
      const account = await readExternalAccount(tx, tenantId, { userId: application.userId });
      if (!account || account.state !== (application.kind === "registration" ? "pending" : "closure_pending") || account.invitationHash)
        throw new ConflictException("客户状态与原申请不匹配");
      if (application.kind === "closure" && input.approve) {
        const checks = await this.closureParticipants(tx, tenantId, account.userId, input.reason);
        if (checks.some(check => !check.allowed)) throw new ConflictException("Core在办业务或后续责任尚未处理，不能关闭客户");
        for (const check of checks) await check.participant.close(tx, tenantId, account.userId, input.reason);
      }
      const state = application.kind === "registration" ? input.approve ? "active" : "rejected" : input.approve ? "closed" : "active";
      await tx.$executeRaw`UPDATE platform_customer_accounts SET state=${state},revision=revision+1,updatedAt=NOW(3) WHERE tenantId=${tenantId} AND userId=${account.userId}`;
      await tx.$executeRaw`UPDATE User SET isActive=${state === "active"},tokenVersion=tokenVersion+1,updatedAt=NOW(3) WHERE tenantId=${tenantId} AND id=${account.userId}`;
      await tx.authSession.updateMany({ where: { userId: account.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.$executeRaw`UPDATE platform_client_applications SET state=${input.approve ? "approved" : "rejected"},revision=revision+1,
        decisionReason=${input.reason},handledBy=${actor.id},handledAt=NOW(3),updatedAt=NOW(3) WHERE tenantId=${tenantId} AND id=${input.id}`;
      const receipt: ClientOperationReceipt = { operationId: id, kind: "application_decision", state: "completed",
        account: externalAccountSummary((await readExternalAccount(tx, tenantId, { userId: account.userId }))!) };
      await saveClientOperation(tx, tenantId, receipt, inputHash, actor.id); return receipt;
    });
  }
  /** 粗准入只提供精确客户政策；原Core仍核本人/企业/对象/字段/提交点。 */
  async requireCore(tx: Tx, user: SystemUserRow, coreId: string, permissions: readonly string[], purpose: "business" | "original_receipt") {
    if (user.identityKind !== "external" || user.isSaasAdmin || user.isPlatformAdmin || user.permissions.length) throw new ForbiddenException("需要原外部客户身份");
    const policy = await readClientPolicy(tx, user.tenantId), account = await readExternalAccount(tx, user.tenantId, { userId: user.id });
    const core = policy.cores.find(value => value.coreId === coreId), allowed = purpose === "business" ? core?.permissions : core?.receiptPermissions;
    if (!account || !activeAccount(account) || purpose === "business" && (!policy.enabled || account.state !== "active")
      || !allowed || permissions.some(permission => !allowed.includes(permission))) throw new ForbiddenException("当前客户政策未开放该Core操作");
    if (purpose === "business") await tx.$executeRaw`INSERT IGNORE INTO platform_client_core_admissions (tenantId,userId,coreId,createdAt)
      VALUES (${user.tenantId},${user.id},${coreId},NOW(3))`;
    return { policyRevision: policy.revision, accountRevision: account.revision, permissions: [...allowed] };
  }
  async agentPolicy(tx: Tx, user: SystemUserRow): Promise<readonly import("@rental-os/platform-contracts/external-client").CustomerCorePolicy[]> {
    if (user.identityKind !== "external" || user.isSaasAdmin || user.isPlatformAdmin || user.permissions.length) throw new ForbiddenException("客户Agent需要原外部客户身份");
    const policy = await readClientPolicy(tx, user.tenantId), account = await readExternalAccount(tx, user.tenantId, { userId: user.id });
    if (!account || !activeAccount(account)) throw new ForbiddenException("客户账号不可用");
    return policy.cores.map(core => ({ ...core,
      agentPermissions: policy.enabled && account.state === "active" ? core.agentPermissions ?? [] : [],
      agentReceiptPermissions: core.agentReceiptPermissions ?? [] }));
  }
}
