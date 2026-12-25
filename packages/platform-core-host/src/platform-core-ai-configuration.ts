/** 标准能力模板的企业管理与原事务内的成员约束读取。
 * 配置不是执行许可；对象/用途/审批、Runtime资源、Gateway与Core提交仍须各原权威核验。 */
import { join, sqltag as sql } from "@prisma/client/runtime/library";
import { BadRequestException } from "@nestjs/common";
import { CoreAccessError, type CoreDeployedCatalogue, type CoreDeploymentAvailability } from "@rental-os/core-host";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import { CoreIdSchema, TenantCoreGrantSchema, type CorePrincipal } from "@rental-os/core-contracts";
import { ChangeCoreAiTenantConfigurationSchema, CoreAiPresetReferenceSchema, CoreAiConfigurationOperationQuerySchema,
  CoreAiConversationBindingSchema, CoreAiToolReferenceSchema, type CoreAiConversationBinding,
  recoverableCoreAiCapabilities, resolveCoreAiPreset, type CoreAiPresetReference, type CoreAiContribution, type CoreAiConfigurationObservation,
  type CoreAiCapabilityReference, type CoreAiTenantConfiguration } from "@rental-os/core-contracts/ai";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { PlatformPrincipalAuthority, isDelegatedOperatorRead, type PlatformPrincipalLease } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import type { PlatformCoreTransaction, PlatformCoreUsers, PlatformCoreTermPolicy } from "./ports";
import { PlatformCoreAccess } from "./platform-core-access";
import { CoreAiConfigurationStore, coreAiConfigurationFingerprint } from "./core-ai-configuration.store";
import { CORE_AI_MEMBER_CAPABILITIES_HTTP } from "@rental-os/core-contracts/ai/http";
import type { PlatformCoreSessionPermissionProjection } from "./platform-core-session";

const denied = () => new CoreAccessError("denied", "当前租户身份、工作能力分配或业务权限不足");
const unavailable = () => new CoreAccessError("core_unavailable", "工作能力模板未装配或原配置版本不可用");
const canManage = (user: SystemUserRow) => user.isSaasAdmin !== true && (user.isPlatformAdmin === true
  || user.dataScope === "all" && hasEffectivePermission(user.permissions, "system:user:manage"));
const recorded = (configuration: CoreAiTenantConfiguration | undefined): CoreAiConfigurationObservation =>
  configuration ? { status: "recorded", configuration } : { status: "unavailable" };
const capabilityKey = (ref: CoreAiCapabilityReference) => `${ref.id}@${ref.version}`;
const templateKey = (ref: CoreAiPresetReference) => `${ref.presetId}@${ref.templateVersion}`;

/** The member catalogue carries no per-action scope overrides. Each declared
 * scope must therefore reach its reader without borrowing a wider scope. */
function recoverableInDeclaredScopes(capabilities: CoreAiContribution["capabilities"]) {
  const readers = new Map(capabilities.map(capability => [capabilityKey(capability), capability]));
  const compatible = capabilities.filter(item => {
    const ref = item.reconcileRead;
    if (!ref) return true;
    const reader = readers.get(capabilityKey(ref));
    return reader && item.scopeKinds.every(kind => reader.scopeKinds.includes(kind));
  });
  // Removing one incompatible reader also retires all of its dependents.
  return recoverableCoreAiCapabilities(compatible);
}

/** 同版模板的声明固定摘要；schema与执行函数仍由准确能力/工具版本的原登记负责。 */
export function coreAiTemplateDigest(contribution: CoreAiContribution, reference: CoreAiPresetReference): string {
  return templateDigest(contribution, resolveCoreAiPreset(contribution, reference, {}));
}

function templateDigest(contribution: CoreAiContribution, { preset, capabilities }: ReturnType<typeof resolveCoreAiPreset>) {
  return requestFingerprint({ contractVersion: contribution.contractVersion, coreId: contribution.coreId,
    implementationVersion: contribution.implementationVersion, preset,
    capabilities: capabilities.map(({ inputSchema: _input, outputSchema: _output, ...metadata }) => metadata) });
}

function prepareTemplates(contribution: CoreAiContribution) {
  const references = contribution.presets.map(({ id, version }) => ({ coreId: contribution.coreId, presetId: id, templateVersion: version }));
  const templates = new Map(references.map(reference => {
    const selected = resolveCoreAiPreset(contribution, reference, {});
    const digest = templateDigest(contribution, selected);
    return [templateKey(reference), { contribution, preset: selected.preset, capabilities: selected.capabilities, digest }];
  }));
  return { references, templates };
}

export function composePlatformCoreAiConfiguration<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>;
  users: PlatformCoreUsers<Tx>;
  term: PlatformCoreTermPolicy<Tx>;
  catalogue: CoreDeployedCatalogue;
  deploymentForTransaction?: (transaction: Tx) => CoreDeploymentAvailability;
  permissionProjection?: PlatformCoreSessionPermissionProjection<Tx>;
}) {
  const principals = new PlatformPrincipalAuthority<Tx>(input.users, Date.now, input.users.currentIdentity);
  const access = new PlatformCoreAccess<Tx>(input.term, input.catalogue.availability, input.deploymentForTransaction);
  // 部署目录已校验并冻结AI声明；这里只固定元数据，不缓存任何企业配置或成员权利。
  const contributions = new Map([...input.catalogue.registrations].flatMap(([id, registration]) =>
    registration.ai ? [[id, prepareTemplates(registration.ai)] as const] : []));
  const projection = input.permissionProjection;
  if (projection && (!input.catalogue.registrations.has(projection.coreId) || typeof projection.project !== "function"))
    throw new Error("工作能力权限投影须属于已登记Core的原会话投影");
  const projectedCoreId = projection?.coreId, project = projection?.project.bind(projection);
  const definition = (reference: CoreAiPresetReference) => {
    const selected = contributions.get(reference.coreId)?.templates.get(templateKey(reference));
    if (!selected) throw unavailable();
    return selected;
  };
  const manage = <T>(writing: boolean, work: (transaction: Tx, actor: CorePrincipal) => Promise<T>) => {
    const actor = principals.current();
    return input.database.$transaction(async transaction => {
      const lease = writing ? await principals.lock(transaction, actor, actor.tenantId)
        : await principals.lockRead(transaction, actor);
      if (!canManage(lease.user)) throw denied();
      const result = await work(transaction, actor);
      if (!canManage(await lease.revalidate())) throw denied();
      return result;
    }, { isolationLevel: "ReadCommitted" });
  };
  const requireGrant = async (transaction: Tx, tenantId: string, coreId: string, enabling = true) => {
    const rows = await transaction.$queryRaw<Array<{ state: string; revision: number | bigint; operationId: string }>>`
      SELECT state,revision,operation_id AS "operationId" FROM platform_tenant_core_grants
      WHERE tenant_id=${tenantId} AND core_id=${coreId} FOR SHARE`;
    if (!Array.isArray(rows) || rows.length !== 1) throw denied();
    const grant = TenantCoreGrantSchema.parse({ ...rows[0], revision: Number(rows[0].revision), tenantId, coreId });
    if (enabling && grant.state !== "enabled") throw denied();
  };
  const requireAssignees = async (transaction: Tx, tenantId: string, assignees: CoreAiTenantConfiguration["assignees"]) => {
    // Tenant父锁已串行化公共成员/角色管理；仍按精确原ID核归属，不用行数代替身份比较。
    const users = assignees.users.length ? await transaction.$queryRaw<Array<{ id: string }>>(sql`
      SELECT "id" FROM "User" WHERE "tenantId"=${tenantId} AND "id" IN (${join(assignees.users)})
        AND "isActive"=TRUE AND "isSaasAdmin"=FALSE ORDER BY "id" FOR SHARE`) : [];
    const roles = assignees.roles.length ? await transaction.$queryRaw<Array<{ id: string }>>(sql`
      SELECT "id" FROM "Role" WHERE "tenantId"=${tenantId} AND "id" IN (${join(assignees.roles)})
        AND "isActive"=TRUE ORDER BY "id" FOR SHARE`) : [];
    const matches = (rows: Array<{ id: string }>, ids: string[]) => {
      if (!Array.isArray(rows) || rows.length !== ids.length) return false;
      const found = new Set(rows.map(row => row.id));
      return ids.every(id => found.has(id));
    };
    if (!matches(users, assignees.users) || !matches(roles, assignees.roles)) throw denied();
  };

  // 员工发现与逐调用限制共用一条身份/权限路径；一个Core目录只读两次原权限和一次启用角色。
  const memberContext = async (transaction: Tx, coreId: string, delegated?: PlatformPrincipalLease) => {
    if (!transaction || "$transaction" in transaction) throw denied();
    const actor = delegated?.principal ?? principals.current(), lease = delegated ?? await principals.lockRead(transaction, actor);
    if (delegated && (projectedCoreId === coreId || actor.audience !== "operator" || actor.subjectId !== lease.user.id
      || actor.tenantId !== lease.user.tenantId)) throw denied();
    // 每次核验独立读取一次权限。经营空间投影只认精确码，通配权限仅适用于公共身份。
    const readMember = async (user: SystemUserRow) => {
      if (user.isSaasAdmin) throw denied();
      const projected = project && projectedCoreId === coreId;
      const permissions = projected ? await project(transaction, user) : user.permissions;
      if (!Array.isArray(permissions) || permissions.some(code => typeof code !== "string")) throw denied();
      const granted = new Set(permissions), all = !projected && granted.has("*");
      return { id: user.id, roleIds: new Set(user.roleIds), permitted: (code: string) => all || granted.has(code) };
    };
    const initial = await readMember(lease.user);
    // 与本人 Core 会话保持相同锁序：公共身份 → 经营空间身份 → Core 授权/成员分配。
    await access.requireMemberRead(transaction, lease.user, coreId);
    await access.requireBusinessAdmission(transaction, coreId);
    await access.requireNewBusiness(transaction, actor.tenantId);
    // 原roleIds含停用角色供管理展示，能力分配只能采用仍启用且属于当前租户的原角色。
    const roles = lease.user.roleIds.length ? await transaction.$queryRaw<Array<{ id: string }>>(sql`
      SELECT "id" FROM "Role" WHERE "tenantId"=${actor.tenantId} AND "id" IN (${join(lease.user.roleIds)})
        AND "isActive"=TRUE ORDER BY "id" FOR SHARE`) : [];
    if (!Array.isArray(roles) || roles.some(role => !initial.roleIds.has(role.id))) throw denied();
    const activeRoles = new Set(roles.map(role => role.id));
    const assigned = (configuration: CoreAiTenantConfiguration, member: typeof initial) =>
      configuration.assignees.users.includes(member.id) || configuration.assignees.roles.some(id =>
        activeRoles.has(id) && member.roleIds.has(id));
    return { actor, lease, initial, readMember, assigned };
  };
  type MemberContext = Awaited<ReturnType<typeof memberContext>>;
  const memberSelection = (context: MemberContext, reference: CoreAiPresetReference, configuration: CoreAiTenantConfiguration | undefined) => {
    if (!configuration?.enabled || !context.assigned(configuration, context.initial)) return undefined;
    const selected = definition(reference);
    if (configuration.templateDigest !== selected.digest) return undefined;
    const effective = resolveCoreAiPreset(selected.contribution, reference, configuration.restrictions);
    const { permitted } = context.initial;
    if (!selected.preset.permissions.every(permitted)) return undefined;
    const allowed = effective.capabilities.filter(capability => capability.permissions.every(permitted));
    const available = recoverableInDeclaredScopes(allowed);
    if (!available.length) return undefined;
    return { ...effective, configuration, capabilities: available, limits: { ...effective.limits,
      capabilities: available.map(({ id, version }) => ({ id, version })) } };
  };
  type MemberSelection = NonNullable<ReturnType<typeof memberSelection>>;
  const revalidateSelections = async (context: MemberContext, selections: readonly MemberSelection[]) => {
    const current = await context.readMember(await context.lease.revalidate());
    if (selections.some(selection => !context.assigned(selection.configuration, current)
      || !selection.preset.permissions.every(current.permitted)
      || selection.capabilities.some(capability => !capability.permissions.every(current.permitted)))) throw denied();
  };

  const memberRestrictions = async (transaction: Tx, reference: CoreAiPresetReference, delegated?: PlatformPrincipalLease) => {
    const context = await memberContext(transaction, reference.coreId, delegated);
    const configuration = await new CoreAiConfigurationStore(transaction, context.actor, reference, true).current();
    const selection = memberSelection(context, reference, configuration);
    if (!selection) throw denied();
    await revalidateSelections(context, [selection]);
    return { actor: context.actor, selection };
  };
  const conversationRestrictions = async (transaction: Tx, value: unknown) => {
    // 绑定只来自原会话持久记录。NULL/缺失不能重新捕获当前模板冒充旧会话的绑定。
    const binding = CoreAiConversationBindingSchema.parse(value), actor = principals.current();
    if (binding.tenantId !== actor.tenantId || binding.subjectId !== actor.subjectId || binding.audience !== actor.audience) throw denied();
    const reference = { coreId: binding.coreId, presetId: binding.presetId, templateVersion: binding.templateVersion };
    const { selection } = await memberRestrictions(transaction, reference);
    if (selection.configuration.templateDigest !== binding.templateDigest
      || selection.configuration.revision < binding.configurationRevision) throw unavailable();
    // 修订增大不使会话改绑：使用当前的收紧配置，不复用创建时的工具、模型或资源上限。
    return { binding: Object.freeze(binding), ...selection };
  };

  return {
    /** 不要求企业管理权；只投影本人的配置摘要，整个读取不调用模型或业务执行器。 */
    members(value: unknown) {
      const { coreId } = CORE_AI_MEMBER_CAPABILITIES_HTTP.request.parse(value);
      return input.database.$transaction(async transaction => {
        const context = await memberContext(transaction, coreId), contribution = contributions.get(coreId);
        const references = contribution?.references ?? [];
        const configurations = await CoreAiConfigurationStore.currentForTemplates(transaction, context.actor, references);
        const selections = references.flatMap(reference => {
          const selection = memberSelection(context, reference, configurations.get(JSON.stringify(reference)));
          return selection ? [selection] : [];
        });
        await revalidateSelections(context, selections);
        return CORE_AI_MEMBER_CAPABILITIES_HTTP.response.parse({ tenantId: context.actor.tenantId, subjectId: context.actor.subjectId, coreId,
          capabilities: selections.map(({ preset, capabilities, configuration, limits }) => {
            const approvals = new Set(limits.requireApprovalFor.map(capabilityKey));
            return {
              coreId, presetId: preset.id, templateVersion: preset.version, title: preset.title, description: preset.description,
              goal: preset.goal, requiredPages: preset.requiredPages, permissions: preset.permissions,
              ...(preset.conversationScene ? { conversationScene: preset.conversationScene } : {}),
              configurationRevision: configuration.revision, templateDigest: configuration.templateDigest,
              tools: capabilities.map(({ id, version, effectLevel, approvalPolicy, reconcileRead }) => ({
                id, version, effectLevel, approvalPolicy, ...(reconcileRead ? { reconcileRead } : {}),
                requiresApproval: approvalPolicy === "mandatory_proposal" || approvals.has(capabilityKey({ id, version })),
              })), state: "configured", executionGranted: false,
            };
          }) });
      }, { isolationLevel: "ReadCommitted" });
    },
    list(value: unknown) {
      return manage(false, (transaction, actor) => CoreAiConfigurationStore.list(transaction, actor, value));
    },
    templates(coreId: string) {
      const selectedId = CoreIdSchema.parse(coreId);
      return manage(false, async (transaction, actor) => {
        await requireGrant(transaction, actor.tenantId, selectedId, false);
        const contribution = contributions.get(selectedId);
        if (!contribution) throw unavailable();
        return [...contribution.templates.values()].map(({ preset: template, capabilities, digest }) => {
          return { coreId: selectedId, template, templateDigest: digest,
            capabilities: capabilities.map(({ id, version, effectLevel, approvalPolicy, reconcileRead }) => ({
              id, version, effectLevel, approvalPolicy, ...(reconcileRead ? { reconcileRead } : {}),
            })) };
        });
      });
    },
    read(value: unknown) {
      const reference = CoreAiPresetReferenceSchema.parse(value);
      // 已停用、卸载或模板版本失效时仍可核对自己租户的配置；读取不恢复准入。
      return manage(false, async (transaction, actor) => recorded(await new CoreAiConfigurationStore(transaction, actor, reference, true).current()));
    },
    readOperation(value: unknown) {
      const reference = CoreAiConfigurationOperationQuerySchema.parse(value);
      return manage(false, async (transaction, actor) => recorded(
        (await new CoreAiConfigurationStore(transaction, actor, reference, true).operation(reference.operationId))?.configuration));
    },
    change(value: unknown) {
      const change = ChangeCoreAiTenantConfigurationSchema.parse(value);
      return manage(true, async (transaction, actor) => {
        const store = new CoreAiConfigurationStore(transaction, actor, change, false);
        const original = await store.operation(change.operationId);
        if (original) {
          if (original.fingerprint !== coreAiConfigurationFingerprint(actor, change))
            throw new CoreAccessError("operation_conflict", "原配置操作键已用于不同输入");
          return original.configuration;
        }
        const current = await store.current();
        if ((current?.revision ?? 0) !== change.expectedRevision)
          throw new CoreAccessError("revision_conflict", "工作能力配置修订已变化，请先读取当前记录");
        // 紧急停用只翻转原开关，保留原配置/版本；缺模板、授权过期或分配对象失效不能挡住止损。
        if (!change.enabled && current && requestFingerprint(change.assignees) === requestFingerprint(current.assignees)
          && requestFingerprint(change.restrictions) === requestFingerprint(current.restrictions))
          return store.save(current, change, current.templateDigest);
        const reference = { coreId: change.coreId, presetId: change.presetId, templateVersion: change.templateVersion };
        const selected = definition(reference);
        if (current && current.templateDigest !== selected.digest)
          throw new CoreAccessError("revision_conflict", "同一模板版本的内容已变化，须发布新模板版本，不能覆盖旧绑定");
        try {
          const { capabilities } = resolveCoreAiPreset(selected.contribution, reference, change.restrictions);
          // A direct reader can itself depend on another reader. Reject cycles
          // on enablement, without blocking a shutdown or original receipt replay.
          if (change.enabled && recoverableInDeclaredScopes(capabilities).length !== capabilities.length)
            throw new Error("原结果核对路径未闭合");
        }
        catch { throw new BadRequestException("企业配置只能收紧模板公开的工具、范围、模型、资源和审批要求，且须保留原结果核对能力"); }
        await requireGrant(transaction, actor.tenantId, change.coreId);
        await requireAssignees(transaction, actor.tenantId, change.assignees);
        return store.save(current, change, selected.digest);
      });
    },
    /** 原事务内只读限制，不发放可缓存的执行票据，也不在身份锁内调用模型或Core。
     * 当前operator的发起路径可消费；worker仍须接原任务主体权威，不能伪造ALS。 */
    async readMemberRestrictions(transaction: Tx, value: unknown) {
      const reference = CoreAiPresetReferenceSchema.parse(value);
      return (await memberRestrictions(transaction, reference)).selection;
    },
    /** 仅供独立的后台委托读口核当前模板。不能用短会话或 workspace 权限替代。 */
    async readDelegatedRestrictions(transaction: Tx, value: unknown, lease: PlatformPrincipalLease) {
      if (!lease || !isDelegatedOperatorRead(transaction, lease)) throw denied();
      return (await memberRestrictions(transaction, CoreAiPresetReferenceSchema.parse(value), lease)).selection;
    },
    /** 仅原会话创建器调用，并在同一Native事务持久保存返回绑定；无独立保存或改绑接口。
     * 原操作重放先读原收据，不调用本方法重新选模板。不会写配置表或新增执行账。 */
    async captureConversationBinding(transaction: Tx, value: unknown) {
      const reference = CoreAiPresetReferenceSchema.parse(value);
      const { actor, selection } = await memberRestrictions(transaction, reference);
      const binding: CoreAiConversationBinding = Object.freeze(CoreAiConversationBindingSchema.parse({
        ...reference, bindingVersion: 1, ...actor, templateDigest: selection.configuration.templateDigest,
        configurationRevision: selection.configuration.revision,
      }));
      return { binding, ...selection };
    },
    /** 新轮次/重新准备前读取当前限制。原会话/Task/业务范围仍由原调用方验证。
     * 历史与unknown原结果读取沿原读权，不经过本方法的新工作准入。 */
    readConversationRestrictions: conversationRestrictions,
    /** 调用前核固定工具版本；仍有其他工具可用不代表此工具被允许。
     * 这不是审批或执行票据，不能跨事务缓存，也不用于伪造worker主体。 */
    async readConversationToolRestrictions(transaction: Tx, value: unknown, toolValue: unknown) {
      const tool = CoreAiToolReferenceSchema.parse(toolValue);
      const selection = await conversationRestrictions(transaction, value);
      const capability = selection.capabilities.find(item => item.tool.code === tool.code && item.tool.version === tool.version);
      if (!capability) throw denied();
      // 只给审批下限；policy_conditional仍须原策略求值，false绝不等于已批准。
      return { ...selection, capability, minimumApprovalRequired: capability.approvalPolicy === "mandatory_proposal"
        || selection.limits.requireApprovalFor.some(ref => ref.id === capability.id && ref.version === capability.version) };
    },
  };
}
