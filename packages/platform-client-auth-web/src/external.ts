/** 原认证运输的外部账号面；本标签只保存有限原查询证明，不保存密码/验证码或业务输入。 */
import { ClientError, type ClientLifetime, type ExternalCustomerAccountPort, type ExternalClientOperationKind,
  type ExternalClientRecovery, type ClientVerificationRecovery, type PublicActionVerificationRecovery } from "@rental-os/platform-client-contracts";
import { PLATFORM_EXTERNAL_CLIENT_PATH, type ClientOperationReceipt, type ClientProofSubmission,
  type ClientVerificationSummary, type ClientVerificationProof, type ClientVerificationRequest, type ClientRegistrationProgress, type ClientClosureProgress,
  type ExternalClientPolicySummary, type ExternalClientOwnAccount, type PublicActionVerificationResponse, type ClientVerificationPurpose,
  type ClientAccountOriginalResult, type PublicActionVerificationResult, type PublicActionVerificationOriginal } from "@rental-os/platform-contracts/external-client";

const kinds: readonly ExternalClientOperationKind[] = ["registration", "sms_login", "reset_password", "change_phone", "closure"];
const keyPattern = /^[A-Za-z0-9_-]{24,128}$/u, uuid = /^[a-f0-9-]{36}$/iu, proofPattern = /^[A-Za-z0-9_-]{43,128}$/u;
const hashPattern = /^[a-f0-9]{64}$/u;
interface StoredRecovery { id: string; kind: ExternalClientOperationKind; requestKey: string; challengeId: string; proof: string;
  ownerId?: string; sessionRevision?: string; status: "pending" | "completed" | "cancelled"; receipt?: ClientOperationReceipt }
interface StoredVerification extends ClientVerificationRecovery { readonly ownerId?: string; readonly grant?: string; readonly invitation?: string;
  summary?: ClientVerificationSummary }
interface StoredAction extends PublicActionVerificationOriginal { readonly id: string; status: "pending" | "completed" | "cancelled";
  verification?: PublicActionVerificationResponse }
const noActions: readonly PublicActionVerificationRecovery[] = [];
const emptyVerifications: readonly ClientVerificationRecovery[] = [];
const purposes: readonly ClientVerificationPurpose[] = ["register", "login", "reset_password", "change_phone", "closure", "public_action"];
type VerificationContext = Pick<ClientVerificationRequest, "purpose" | "grant" | "invitation">;
// 只用于私有恢复列表分组，不是服务端权威，也不向UI投影原邀请/办理凭证。
const verificationContext = (value: VerificationContext) => JSON.stringify([value.purpose, value.grant ?? null, value.invitation ?? null]);
function checkedSummary(value: ClientVerificationSummary): ClientVerificationSummary {
  if (!value || !uuid.test(value.challengeId) || !purposes.includes(value.purpose)
    || !["sending", "sent", "unknown", "failed", "cancelled"].includes(value.delivery) || !Number.isFinite(Date.parse(value.expiresAt))
    || typeof value.consumed !== "boolean" || !Number.isSafeInteger(value.retryAfterSeconds)
    || value.retryAfterSeconds < 0 || value.retryAfterSeconds > 600) throw new ClientError("unavailable");
  return { challengeId: value.challengeId, purpose: value.purpose, delivery: value.delivery, expiresAt: value.expiresAt,
    retryAfterSeconds: value.retryAfterSeconds, consumed: value.consumed };
}
function checkedAction(value: PublicActionVerificationResponse): PublicActionVerificationResponse {
  const scope = value?.scope;
  if (!value || !proofPattern.test(value.verifiedToken) || !scope || !/^[a-z][a-z0-9.-]{0,127}$/u.test(scope.coreId)
    || !/^[a-z][a-z0-9.-]{0,79}$/u.test(scope.purpose) || [scope.objectType, scope.objectId, scope.batchId, scope.version]
      .some(text => typeof text !== "string" || !text || text.length > 191 || /[\u0000-\u001f\u007f]/u.test(text))
    || !Number.isFinite(Date.parse(scope.expiresAt))) throw new ClientError("unavailable");
  return { verifiedToken: value.verifiedToken, scope: { coreId: scope.coreId, purpose: scope.purpose, objectType: scope.objectType,
    objectId: scope.objectId, batchId: scope.batchId, version: scope.version, expiresAt: scope.expiresAt } };
}
type Request = <T>(path: string, lifetime: ClientLifetime, input?: { method?: "get" | "post"; data?: unknown }) => Promise<T>;
export function createExternalCustomerAccount(input: { storage?: Storage; storageKey: string; request: Request;
  owner(): string | undefined; ownerSession(): string | undefined; signedOut(): boolean; credentialsChanged(): void }) {
  const storage = input.storage;
  let writable = Boolean(storage), disposed = false;
  let records: StoredRecovery[] = [];
  let credentialRecoveryId: string | undefined;
  let closureRecoveryId: string | undefined;
  let verifications: StoredVerification[] = [];
  let actions: StoredAction[] = [];
  let projectedActions = new Map<string, readonly PublicActionVerificationRecovery[]>();
  let projected: readonly ExternalClientRecovery[] = [];
  let projectedVerifications: readonly ClientVerificationRecovery[] = [];
  let projectedVerificationContexts = new Map<string, readonly ClientVerificationRecovery[]>();
  const listeners = new Set<() => void>();
  try {
    const raw = storage?.getItem(input.storageKey) ?? "[]";
    if (raw.length > 256 * 1024) throw new Error("invalid_auth_recovery");
    const loaded = JSON.parse(raw), value: unknown = Array.isArray(loaded) ? loaded : [2, 3, 4, 5, 6].includes(loaded?.version) ? loaded.operations : undefined;
    if (!Array.isArray(value) || value.length > 100 || value.some(row => !row || !uuid.test(row.id) || !kinds.includes(row.kind)
      || !keyPattern.test(row.requestKey) || !uuid.test(row.challengeId) || !proofPattern.test(row.proof)
      || !["pending", "completed", "cancelled"].includes(row.status) || row.ownerId !== undefined && (typeof row.ownerId !== "string" || row.ownerId.length > 191)
      || row.sessionRevision !== undefined && (typeof row.sessionRevision !== "string" || row.sessionRevision.length > 64)))
      throw new Error("invalid_auth_recovery");
    if (new Set(value.map(row => row.id)).size !== value.length || new Set(value.map(row => `${row.kind}:${row.requestKey}`)).size !== value.length)
      throw new Error("duplicate_auth_recovery");
    records = value.map(row => ({ id: row.id, kind: row.kind, requestKey: row.requestKey, challengeId: row.challengeId,
      proof: row.proof, ownerId: row.ownerId, sessionRevision: row.sessionRevision, status: row.status }));
    if (loaded?.credentialRecoveryId !== undefined) {
      if (!uuid.test(loaded.credentialRecoveryId) || !records.some(row => row.id === loaded.credentialRecoveryId && row.kind === "change_phone" && row.ownerId))
        throw new Error("invalid_credential_recovery");
      credentialRecoveryId = loaded.credentialRecoveryId;
    }
    if (loaded?.closureRecoveryId !== undefined) {
      if (!uuid.test(loaded.closureRecoveryId) || !records.some(row => row.id === loaded.closureRecoveryId && row.kind === "closure" && row.ownerId))
        throw new Error("invalid_closure_recovery");
      closureRecoveryId = loaded.closureRecoveryId;
    } else if (loaded?.version !== 6) {
      // 旧槽已保存本人原注销证明；仅迁移最后一份定位，服务端仍复核原目的、主体和申请，缓存不授业务权。
      closureRecoveryId = records.filter(row => row.kind === "closure" && row.ownerId).at(-1)?.id;
    }
    const pending = Array.isArray(loaded) ? [] : loaded.verifications;
    if (!Array.isArray(pending) || pending.length > 100 || pending.some(row => !row || !keyPattern.test(row.requestKey)
      || !purposes.includes(row.purpose) || typeof row.maskedPhone !== "string" || !/^[+0-9*]{1,32}$/u.test(row.maskedPhone)
      || row.ownerId !== undefined && (typeof row.ownerId !== "string" || row.ownerId.length > 191)
      || row.grant !== undefined && (row.purpose !== "public_action" || !proofPattern.test(row.grant))
      || row.invitation !== undefined && (row.purpose !== "register" || !proofPattern.test(row.invitation)))) throw new Error("invalid_verification_recovery");
    if (new Set(pending.map(row => row.requestKey)).size !== pending.length) throw new Error("duplicate_verification_recovery");
    verifications = pending.map(row => ({ requestKey: row.requestKey, purpose: row.purpose, maskedPhone: row.maskedPhone, ownerId: row.ownerId,
      ...(row.grant ? { grant: row.grant } : {}), ...(row.invitation ? { invitation: row.invitation } : {}),
      // 旧缓存没有消费状态，必须查询原记录，不能将缺字段解释为尚未使用。
      ...(row.summary && typeof row.summary.consumed === "boolean" ? { summary: checkedSummary(row.summary) } : {}) }));
    const previousActions = [4, 5, 6].includes(loaded?.version) ? loaded.actions : [];
    if (!Array.isArray(previousActions) || previousActions.length > 100 || previousActions.some(row => !row || !uuid.test(row.id)
      || !keyPattern.test(row.requestKey) || !uuid.test(row.challengeId) || !proofPattern.test(row.proof) || !proofPattern.test(row.grant)
      || row.verificationRequestKey !== undefined && !keyPattern.test(row.verificationRequestKey)
      || !["pending", "completed", "cancelled"].includes(row.status)) || new Set(previousActions.map(row => row.id)).size !== previousActions.length
      || new Set(previousActions.map(row => row.requestKey)).size !== previousActions.length) throw new Error("invalid_public_action_recovery");
    actions = previousActions.map(({ id, requestKey, challengeId, proof, grant, status, verificationRequestKey }) => ({ id, requestKey, challengeId, proof, grant, status,
      ...(verificationRequestKey ? { verificationRequestKey } : {}) }));
    if (storage) storage.setItem(input.storageKey, JSON.stringify({ version: 6, operations: records, verifications, credentialRecoveryId, closureRecoveryId, actions }));
  } catch { writable = false; records = []; verifications = []; actions = []; credentialRecoveryId = undefined; closureRecoveryId = undefined; }
  // 改号与注销各保留本标签最后一份原结果定位。另一账号登录清除它们，加载/未核会话不展示原身份。
  const visible = (record: StoredRecovery) => input.owner() ? record.ownerId === input.owner() || record.receipt?.account?.id === input.owner()
    : input.signedOut() && (!record.ownerId || record.kind === "change_phone" && record.id === credentialRecoveryId
      || record.kind === "closure" && record.id === closureRecoveryId);
  function emit() {
    projected = records.filter(visible).map(({ id, kind, status, receipt }) => ({ id, kind, status, ...(receipt ? { receipt } : {}) }));
    const visibleVerifications = verifications.filter(record => record.purpose === "public_action"
      || (input.owner() ? record.ownerId === input.owner() : input.signedOut() && !record.ownerId));
    projectedVerificationContexts = new Map();
    projectedVerifications = visibleVerifications.map(record => {
      const { requestKey, purpose, maskedPhone, summary } = record;
      const projected = { requestKey, purpose, maskedPhone, ...(summary ? { summary } : {}) }, key = verificationContext(record);
      projectedVerificationContexts.set(key, [...projectedVerificationContexts.get(key) ?? [], projected]);
      return projected;
    });
    projectedActions = new Map();
    for (const action of actions) {
      projectedActions.set(action.grant, [...projectedActions.get(action.grant) ?? [], { id: action.id, status: action.status,
        ...(action.verification ? { scope: action.verification.scope } : {}) }]);
    }
    for (const listener of listeners) { try { listener(); } catch { /* 不保留失败消费者的旧身份。 */ } }
  }
  function save() {
    if (disposed || !writable || !storage) throw new ClientError("storage_unavailable");
    try { const raw = JSON.stringify({ version: 6, operations: records, verifications, credentialRecoveryId, closureRecoveryId,
      actions: actions.map(({ id, requestKey, challengeId, proof, grant, status, verificationRequestKey }) => ({ id, requestKey, challengeId, proof, grant, status,
        ...(verificationRequestKey ? { verificationRequestKey } : {}) })) });
      if (raw.length > 256 * 1024) throw new Error("recovery_limit"); storage.setItem(input.storageKey, raw); }
    catch { writable = false; throw new ClientError("storage_unavailable"); }
    finally { emit(); }
  }
  function begin(kind: ExternalClientOperationKind, proof: ClientProofSubmission): string {
    if (!writable || disposed) throw new ClientError("storage_unavailable");
    if (!keyPattern.test(proof.requestKey) || !uuid.test(proof.challengeId) || !proofPattern.test(proof.proof)) throw new ClientError("proof_invalid");
    if (records.some(record => record.kind === kind && record.requestKey === proof.requestKey)) throw new ClientError("operation_pending");
    if (records.length >= 100) { records = records.filter(record => record.status === "pending"
      || record.id === credentialRecoveryId || record.id === closureRecoveryId); }
    if (!records.some(record => record.id === credentialRecoveryId)) credentialRecoveryId = undefined;
    if (!records.some(record => record.id === closureRecoveryId)) closureRecoveryId = undefined;
    if (records.length >= 100) throw new ClientError("storage_unavailable");
    const record: StoredRecovery = { id: crypto.randomUUID(), kind, requestKey: proof.requestKey, challengeId: proof.challengeId,
      proof: proof.proof, ownerId: input.owner(), sessionRevision: input.ownerSession(), status: "pending" };
    if (kind === "change_phone" || kind === "closure") {
      if (!record.ownerId || !record.sessionRevision) throw new ClientError("anonymous");
      if (kind === "change_phone") credentialRecoveryId = record.id;
      else closureRecoveryId = record.id;
    }
    records = [...records, record]; save(); return record.id;
  }
  function original(id: string): StoredRecovery {
    const record = records.find(row => row.id === id);
    if (disposed || !record || !visible(record)) throw new ClientError("denied");
    return record;
  }
  function complete(id: string, receipt: ClientOperationReceipt, ownerId?: string) {
    const record = original(id);
    if (record.status === "cancelled" || !receipt || receipt.state !== "completed" || receipt.kind !== record.kind || !hashPattern.test(receipt.operationId)
      || record.receipt && record.receipt.operationId !== receipt.operationId)
      throw new ClientError("unavailable");
    record.status = "completed"; record.receipt = receipt;
    // 匿名注册的查询证明在登录前仍须可用；不能把回执主体当成当前已认证身份。
    record.ownerId = ownerId ?? record.ownerId;
    verifications = verifications.filter(value => value.summary?.challengeId !== record.challengeId);
    // 已有回执即使本机存储失败也不重派；下次仍可从原proof查询。
    try { save(); } catch { /* writable投影为false，原请求已完成。 */ }
    return receipt;
  }
  function changedCredentials(record: StoredRecovery) {
    if (record.kind === "change_phone" && record.ownerId === input.owner() && record.sessionRevision === input.ownerSession()) input.credentialsChanged();
  }
  function settleOriginal(record: StoredRecovery, result: ClientAccountOriginalResult) {
    if (!result || !["completed", "unknown", "cancelled"].includes(result.state)) throw new ClientError("unavailable");
    // 查询可能早于提交、却晚于提交回执到达；已确认的原结果不能被迟到unknown降回待核。
    if (result.state === "unknown") return record.status === "cancelled" ? { state: "cancelled" as const }
      : record.status === "completed" && record.receipt ? { state: "completed" as const, receipt: record.receipt } : result;
    if (record.status !== "pending" && record.status !== result.state) throw new ClientError("unavailable");
    if (result.state === "completed") { complete(record.id, result.receipt); changedCredentials(record); }
    else if (result.state === "cancelled") {
      record.status = "cancelled"; delete record.receipt;
      verifications = verifications.filter(value => value.summary?.challengeId !== record.challengeId);
      try { save(); } catch { /* 原子关闭已确认，不重新办理。 */ }
    }
    return result;
  }
  async function submit(kind: ExternalClientOperationKind, path: string, value: ClientProofSubmission, life: ClientLifetime) {
    life.assertCurrent(); const id = begin(kind, value);
    try {
      const receipt = await input.request<ClientOperationReceipt>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/${path}`, life, { method: "post", data: value });
      life.assertCurrent(); complete(id, receipt); changedCredentials(records.find(record => record.id === id)!);
      return receipt;
    } catch (error) {
      // 运输层的普通拒绝码不证明账号事务未提交；保留原证明，只核原结果或原子关闭。
      if (error instanceof ClientError && ["proof_invalid", "denied", "auth_limited", "anonymous", "stale"].includes(error.code)) throw error;
      throw new ClientError("client_operation_unknown");
    }
  }
  function originalAction(id: string) { const action = actions.find(row => row.id === id);
    if (disposed || !action) throw new ClientError("denied"); return action; }
  function settleAction(action: StoredAction, result: PublicActionVerificationResult) {
    if (!result || !["completed", "unknown", "cancelled"].includes(result.state)) throw new ClientError("unavailable");
    if (result.state === "unknown") return action.status === "cancelled" ? { state: "cancelled" as const }
      : action.status === "completed" && action.verification ? { state: "completed" as const, verification: action.verification } : result;
    if (action.status !== "pending" && action.status !== result.state) throw new ClientError("unavailable");
    if (result.state === "completed") action.verification = checkedAction(result.verification);
    action.status = result.state;
    verifications = verifications.filter(row => row.summary?.challengeId !== action.challengeId);
    try { save(); } catch { /* 已知原结果保留，禁止重新派发。 */ }
    return result.state === "completed" ? { state: "completed" as const, verification: action.verification! } : result;
  }
  async function actionOriginal(id: string, cancel: boolean, life: ClientLifetime) {
    life.assertCurrent(); const action = originalAction(id);
    const result = await input.request<PublicActionVerificationResult>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/grant/${cancel ? "cancel" : "status"}`, life,
      { method: "post", data: { requestKey: action.requestKey, challengeId: action.challengeId, proof: action.proof, grant: action.grant,
        ...(action.verificationRequestKey ? { verificationRequestKey: action.verificationRequestKey } : {}) } });
    life.assertCurrent(); return settleAction(action, result);
  }
  const port: ExternalCustomerAccountPort = {
    get writable() { return !disposed && writable; },
    policy: life => input.request<ExternalClientPolicySummary>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/policy`, life),
    async requestVerification(value, life) {
      life.assertCurrent();
      if (!keyPattern.test(value.requestKey) || !purposes.includes(value.purpose) || !/^(?:1[3-9][0-9]{9}|\+[1-9][0-9]{7,14})$/u.test(value.phone.trim())
        || (value.purpose === "public_action" ? !value.grant || !proofPattern.test(value.grant) : value.grant !== undefined)
        || value.invitation !== undefined && (value.purpose !== "register" || !proofPattern.test(value.invitation))) throw new ClientError("proof_invalid");
      if (verifications.length >= 100) verifications = verifications.filter(row => !row.summary || !row.summary.consumed && !["failed", "cancelled"].includes(row.summary.delivery));
      if (verifications.length >= 100 || verifications.some(row => row.requestKey === value.requestKey)) throw new ClientError("operation_pending");
      const trimmed = value.phone.trim(), number = trimmed.startsWith("+") ? trimmed : `+86${trimmed}`, record: StoredVerification = { requestKey: value.requestKey, purpose: value.purpose,
        maskedPhone: number.slice(0, Math.max(0, number.length - 8)) + "****" + number.slice(-4),
        ...(["change_phone", "closure"].includes(value.purpose) ? { ownerId: input.owner() } : {}),
        ...(value.grant ? { grant: value.grant } : {}), ...(value.invitation ? { invitation: value.invitation } : {}) };
      verifications.push(record); save();
      // 原发送可能已持久或外发，普通HTTP错误也保留请求定位，不允许换键重发。
      const summary = checkedSummary(await input.request<ClientVerificationSummary>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/verification/request`, life, { method: "post", data: value }));
      life.assertCurrent(); if (summary.purpose !== record.purpose) throw new ClientError("unavailable"); record.summary = summary;
      try { save(); } catch { /* 发送已确认，本机保存失败不会重发。 */ } return summary;
    },
    async verificationStatus(requestKey, life) {
      if (!projectedVerifications.some(row => row.requestKey === requestKey)) throw new ClientError("denied");
      const summary = checkedSummary(await input.request<ClientVerificationSummary>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/verification/status`, life, { method: "post", data: { requestKey } }));
      life.assertCurrent(); const record = verifications.find(value => value.requestKey === requestKey);
      if (record) { if (record.purpose !== summary.purpose || record.summary && record.summary.challengeId !== summary.challengeId)
          throw new ClientError("unavailable"); record.summary = summary; try { save(); } catch { /* 保持已知原结果。 */ } }
      return summary;
    },
    verificationRequests: context => context ? projectedVerificationContexts.get(verificationContext(context)) ?? emptyVerifications : projectedVerifications,
    async cancelVerification(requestKey, purpose, life) {
      if (!projectedVerifications.some(row => row.requestKey === requestKey && row.purpose === purpose)) throw new ClientError("denied");
      const summary = checkedSummary(await input.request<ClientVerificationSummary>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/verification/cancel`, life, { method: "post", data: { requestKey, purpose } }));
      life.assertCurrent(); const record = verifications.find(value => value.requestKey === requestKey);
      if (!record || summary.purpose !== purpose || record.summary && record.summary.challengeId !== summary.challengeId
        || summary.delivery !== "cancelled" && !summary.consumed) throw new ClientError("unavailable");
      record.summary = summary; try { save(); } catch { /* 取消已确认，不重发。 */ } return summary;
    },
    dismissVerification(requestKey) {
      const record = projectedVerifications.find(value => value.requestKey === requestKey);
      if (!record?.summary || !record.summary.consumed && !["failed", "cancelled"].includes(record.summary.delivery)) throw new ClientError("operation_pending");
      verifications = verifications.filter(row => row.requestKey !== requestKey); save();
    },
    async verifyCode(challengeId, code, life) {
      life.assertCurrent();
      if (!projectedVerifications.some(record => record.summary?.challengeId === challengeId)) throw new ClientError("denied");
      const value = await input.request<ClientVerificationProof>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/verification/verify`, life, { method: "post", data: { challengeId, code } });
      life.assertCurrent();
      if (!value || value.challengeId !== challengeId || !proofPattern.test(value.proof) || !Number.isFinite(Date.parse(value.expiresAt))) throw new ClientError("unavailable");
      return { challengeId, proof: value.proof, expiresAt: value.expiresAt };
    },
    register: (value, life) => submit("registration", "register", value, life),
    resetPassword: (value, life) => submit("reset_password", "reset-password", value, life),
    changePhone: (value, life) => submit("change_phone", "change-phone", value, life),
    requestClosure: (value, life) => submit("closure", "closure", value, life),
    ownAccount: life => input.request<ExternalClientOwnAccount>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/account`, life),
    recoveries: () => projected,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async readReceipt(id, life) {
      const record = original(id);
      const result = await input.request<ClientAccountOriginalResult>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/receipt`, life, { method: "post",
        data: { kind: record.kind, requestKey: record.requestKey, challengeId: record.challengeId, proof: record.proof } });
      life.assertCurrent(); return settleOriginal(record, result);
    },
    async cancelRecovery(id, life) {
      const record = original(id);
      const result = await input.request<ClientAccountOriginalResult>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/cancel-original`, life, { method: "post",
        data: { kind: record.kind, requestKey: record.requestKey, challengeId: record.challengeId, proof: record.proof } });
      life.assertCurrent(); return settleOriginal(record, result);
    },
    registrationProgress(id, life) {
      const record = original(id); if (record.kind !== "registration") throw new ClientError("denied");
      return input.request<ClientRegistrationProgress>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/registration/status`, life,
        { method: "post", data: { requestKey: record.requestKey, challengeId: record.challengeId, proof: record.proof } });
    },
    closureProgress(id, life) {
      const record = original(id); if (record.kind !== "closure") throw new ClientError("denied");
      return input.request<ClientClosureProgress>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/closure/status`, life,
        { method: "post", data: { requestKey: record.requestKey, challengeId: record.challengeId, proof: record.proof } });
    },
    dismissCompleted(id) { const record = original(id); if (record.status === "pending") throw new ClientError("operation_pending");
      if (credentialRecoveryId === id) credentialRecoveryId = undefined;
      if (closureRecoveryId === id) closureRecoveryId = undefined;
      records = records.filter(row => row.id !== id); save(); },
    async verifyPublicAction(value, life) {
      life.assertCurrent();
      if (!keyPattern.test(value.requestKey) || !uuid.test(value.challengeId) || !proofPattern.test(value.proof) || !proofPattern.test(value.grant)
        || !keyPattern.test(value.verificationRequestKey))
        throw new ClientError("proof_invalid");
      if (!verifications.some(row => row.requestKey === value.verificationRequestKey && row.purpose === "public_action"
        && row.grant === value.grant && row.summary?.challengeId === value.challengeId)) throw new ClientError("proof_invalid");
      if (actions.some(row => row.grant === value.grant && row.status !== "cancelled")) throw new ClientError("operation_pending");
      if (actions.length >= 100) actions = actions.filter(row => row.status === "pending");
      if (actions.length >= 100) throw new ClientError("storage_unavailable");
      const action: StoredAction = { id: crypto.randomUUID(), requestKey: value.requestKey, challengeId: value.challengeId,
        proof: value.proof, grant: value.grant, verificationRequestKey: value.verificationRequestKey, status: "pending" };
      actions.push(action); save();
      try { const verification = await input.request<PublicActionVerificationResponse>(`${PLATFORM_EXTERNAL_CLIENT_PATH}/grant/verify`, life, { method: "post", data: value });
        life.assertCurrent(); const result = settleAction(action, { state: "completed", verification });
        if (result.state !== "completed") throw new ClientError("unavailable"); return result.verification;
      } catch (error) { throw error instanceof ClientError && error.code === "stale" ? error : new ClientError("client_operation_unknown"); }
    },
    publicActionRecoveries: grant => projectedActions.get(grant) ?? noActions,
    readPublicAction: (id, life) => actionOriginal(id, false, life),
    cancelPublicAction: (id, life) => actionOriginal(id, true, life),
    dismissPublicAction(id) { const action = originalAction(id); if (action.status === "pending") throw new ClientError("operation_pending");
      actions = actions.filter(row => row.id !== id); save(); },
  };
  emit();
  return { port, begin, complete,
    adopt(ownerId: string, authenticatedRecordId?: string) { records = records.filter(record => !record.ownerId || record.ownerId === ownerId);
      verifications = verifications.filter(record => !record.ownerId || record.ownerId === ownerId);
      if (!records.some(record => record.id === credentialRecoveryId && record.ownerId === ownerId)) credentialRecoveryId = undefined;
      if (!records.some(record => record.id === closureRecoveryId && record.ownerId === ownerId)) closureRecoveryId = undefined;
      for (const record of records) if (record.receipt?.account?.id === ownerId || record.id === authenticatedRecordId && record.kind === "sms_login") record.ownerId = ownerId;
      try { save(); } catch { /* 身份切换仍清内存。 */ } },
    refreshVisibility() { if (!input.owner()) for (const record of records) if (record.ownerId) delete record.receipt;
      for (const action of actions) delete action.verification; emit(); },
    dispose() { disposed = true; records = []; verifications = []; actions = []; projected = []; projectedVerifications = []; projectedVerificationContexts.clear(); projectedActions.clear(); listeners.clear(); } };
}
