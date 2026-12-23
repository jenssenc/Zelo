/** Core AI 运行时贡献和企业配置上限。只校验可信装配的声明，不授予身份、工具或执行权。
 * 原输入/输出 schema、Core 业务检查、Task/Gateway 资源账和审批仍由各自权威执行。 */
import { z } from "zod";
import { CorePageTextSchema } from "./admin";
import { CoreIdSchema, corePermissionCode, type CoreManifest } from "./manifest";
import { CoreReleaseVersionSchema } from "./version";
import type { CoreInputSchema } from "./server";

export const CORE_AI_CONTRIBUTION_VERSION = 1;
const localId = z.string().min(1).max(80).regex(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$(?![\s\S])/);
const identifier = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/);
const policyId = z.string().min(1).max(80).regex(/^[a-zA-Z][a-zA-Z0-9._-]*$(?![\s\S])/);
const permission = z.string().max(191).regex(/^[a-z][a-z0-9.-]*:[a-z][a-z0-9.-]*:[a-z][a-z0-9.-]*$(?![\s\S])/);
const originalSchema = z.custom<CoreInputSchema<unknown>>(value => value !== null && typeof value === "object"
  && typeof (value as CoreInputSchema<unknown>).parse === "function", "必须提供原输入或输出 schema，不能传路径或模型生成的代码");

export const CoreAiCapabilityReferenceSchema = z.object({ id: identifier, version: CoreReleaseVersionSchema }).strict();
export type CoreAiCapabilityReference = z.infer<typeof CoreAiCapabilityReferenceSchema>;
const referenceKey = (value: CoreAiCapabilityReference) => JSON.stringify([value.id, value.version]);
const unique = <T extends z.ZodType<string | CoreAiCapabilityReference>>(schema: T, maximum: number, minimum = 0) =>
  z.array(schema).min(minimum).max(maximum).refine(values => {
    if (values.length < 2) return true;
    const seen = new Set<string>();
    for (const value of values) seen.add(typeof value === "string" ? value : referenceKey(value));
    return seen.size === values.length;
  }, "声明不能重复");
export const CoreAiToolReferenceSchema = z.object({ code: identifier, version: identifier }).strict();
export type CoreAiToolReference = z.infer<typeof CoreAiToolReferenceSchema>;
/** 原Runtime的会话入口；装配时须同时核实际场景生产者，声明不安装执行器。 */
export const CoreAiConversationSceneSchema = z.object({ code: identifier.max(64), version: identifier.max(64) }).strict();
export type CoreAiConversationScene = z.infer<typeof CoreAiConversationSceneSchema>;

// 后台按语言装配整份目录，任一翻译为空白都会令对应岗位失去可用名称或说明。
const agentText = CorePageTextSchema.refine(value => {
  const labels = typeof value === "string" ? [value] : [value.default, ...Object.values(value.translations ?? {})];
  return labels.every(label => label.trim().length > 0);
}, "岗位名称、说明和翻译须包含有效文本");

/** 岗位只组织本 Core 的技能 ID。各个版本共用归属，具体版本、场景与权限由原模板裁定。 */
export const CoreAgentDirectorySchema = z.object({
  version: z.literal(1),
  coreId: CoreIdSchema,
  assistants: z.array(z.object({
    id: localId,
    name: agentText,
    description: agentText,
    skills: unique(localId, 64, 1),
  }).strict()).min(1).max(64),
}).strict().superRefine(({ assistants }, context) => {
  const roles = new Set<string>(), assigned = new Set<string>();
  assistants.forEach((role, index) => {
    if (roles.has(role.id)) context.addIssue({ code: "custom", path: ["assistants", index, "id"], message: "岗位标识重复" });
    roles.add(role.id);
    role.skills.forEach((id, at) => {
      if (assigned.has(id)) context.addIssue({ code: "custom", path: ["assistants", index, "skills", at], message: "同一技能只能归属一个默认岗位" });
      assigned.add(id);
    });
  });
});
export type CoreAgentDirectory = z.infer<typeof CoreAgentDirectorySchema>;

function freezeDeclaration(value: unknown): void {
  if (!value || typeof value !== "object" || typeof (value as CoreInputSchema<unknown>).parse === "function") return;
  Object.values(value).forEach(freezeDeclaration);
  Object.freeze(value);
}

export function defineCoreAgentDirectory(value: CoreAgentDirectory): CoreAgentDirectory {
  const directory = CoreAgentDirectorySchema.parse(value);
  freezeDeclaration(directory);
  return directory;
}

export const CoreAiCapabilitySchema = z.object({
  id: identifier,
  version: CoreReleaseVersionSchema,
  effectLevel: z.enum(["read", "simulate", "draft", "commit"]),
  /** 指向原 Runtime 的固定工具登记，声明自身没有执行回调。 */
  tool: CoreAiToolReferenceSchema,
  inputSchema: originalSchema,
  outputSchema: originalSchema,
  permissions: unique(permission, 64, 1),
  scopeKinds: unique(z.enum(["tenant", "container"]), 2, 1),
  resourceTypes: unique(localId, 64),
  purposes: unique(localId, 32, 1),
  /** 引用 Core 已登记的对象/字段投影规则，不能用字段名数组取代原对象 ACL。 */
  projectionPolicy: localId,
  preconditions: unique(localId, 64),
  approvalPolicy: z.enum(["none", "policy_conditional", "mandatory_proposal"]),
  /** 所有写入沿原幂等键及原结果读取恢复，不从这里创建第二份执行账。 */
  idempotencyPolicy: localId.optional(),
  reconcileRead: CoreAiCapabilityReferenceSchema.optional(),
}).strict().superRefine((capability, context) => {
  if (["draft", "commit"].includes(capability.effectLevel) && (!capability.idempotencyPolicy || !capability.reconcileRead))
    context.addIssue({ code: "custom", path: ["reconcileRead"], message: "持久化动作必须声明原幂等规则及原结果读取能力" });
});
export type CoreAiCapability = z.infer<typeof CoreAiCapabilitySchema>;

/** Apply after member and template restrictions. A write needs an unambiguous
 * chain to a terminal read in the same projection. This does not grant access. */
export function recoverableCoreAiCapabilities<T extends Pick<CoreAiCapability, "id" | "version" | "effectLevel" | "reconcileRead">>(
  allowed: readonly T[],
): T[] {
  const byVersion = new Map<string, T | null>();
  for (const item of allowed) {
    const key = referenceKey(item);
    byVersion.set(key, byVersion.has(key) ? null : item);
  }
  const verified = new Map<T, boolean>();
  function available(item: T): boolean {
    if (!item.reconcileRead) return item.effectLevel === "read" || item.effectLevel === "simulate";
    const known = verified.get(item);
    if (known !== undefined) return known;
    // Mark before descending so a cycle cannot provide its own proof.
    verified.set(item, false);
    const reader = byVersion.get(referenceKey(item.reconcileRead));
    const ok = reader?.effectLevel === "read" && available(reader);
    verified.set(item, ok);
    return ok;
  }
  // 版本表沿输入顺序遍历，重复版本已置空，入口及其整条读取链都只能使用唯一声明。
  const result: T[] = [];
  for (const item of byVersion.values()) if (item && available(item)) result.push(item);
  return result;
}

/** 数值键由模板引用原资源政策的具名上限；不定义货币、token 或调用额度之间的换算。 */
const resourceLimits = z.record(policyId, z.number().finite().int().min(0).max(Number.MAX_SAFE_INTEGER))
  .refine(value => Object.keys(value).length <= 32, "资源上限最多32项");
const settings = z.enum(["capabilities", "modelPolicies", "resourceLimits", "scopePolicies", "requireApprovalFor"]);
const tenantConstraints = z.object({
  capabilities: unique(CoreAiCapabilityReferenceSchema, 128),
  modelPolicies: unique(localId, 32),
  resourceLimits,
  /** 只能选择模板列出的、已由宿主登记的收紧策略，不接受任意过滤SQL或URL。 */
  scopePolicies: unique(localId, 32),
  requireApprovalFor: unique(CoreAiCapabilityReferenceSchema, 128),
}).strict();
export const CoreAiTenantRestrictionsSchema = tenantConstraints.partial().strict();
export type CoreAiTenantRestrictions = z.infer<typeof CoreAiTenantRestrictionsSchema>;

export const CoreAiPresetSchema = z.object({
  id: localId,
  version: CoreReleaseVersionSchema,
  title: CorePageTextSchema,
  description: CorePageTextSchema,
  goal: z.string().min(1).max(4000),
  conversationScene: CoreAiConversationSceneSchema.optional(),
  requiredPages: unique(localId, 64),
  permissions: unique(permission, 64),
  resourceTypes: unique(localId, 64),
  capabilities: unique(CoreAiCapabilityReferenceSchema, 128, 1),
  modelPolicies: unique(localId, 32),
  resourceLimits,
  requiredScopePolicies: unique(localId, 32),
  optionalScopePolicies: unique(localId, 32),
  requireApprovalFor: unique(CoreAiCapabilityReferenceSchema, 128),
  configurable: unique(settings, 5),
}).strict();
export type CoreAiPreset = z.infer<typeof CoreAiPresetSchema>;

export const CORE_AI_CONFIGURATION_MAX_REVISION = 2147483646;
export const CoreAiPresetReferenceSchema = z.object({
  coreId: CoreIdSchema, presetId: localId, templateVersion: CoreReleaseVersionSchema,
}).strict();
export type CoreAiPresetReference = z.infer<typeof CoreAiPresetReferenceSchema>;

/** 租户身份来自原Auth，不能由配置请求指定；分配项引用原成员/角色，不创建新角色。 */
export const ChangeCoreAiTenantConfigurationSchema = CoreAiPresetReferenceSchema.extend({
  expectedRevision: z.number().int().min(0).max(CORE_AI_CONFIGURATION_MAX_REVISION - 1), operationId: identifier.max(128),
  enabled: z.boolean(),
  assignees: z.object({ users: unique(identifier, 1000), roles: unique(identifier, 1000) }).strict(),
  restrictions: CoreAiTenantRestrictionsSchema,
}).strict();
export type ChangeCoreAiTenantConfiguration = z.infer<typeof ChangeCoreAiTenantConfigurationSchema>;
export const CoreAiTenantConfigurationSchema = ChangeCoreAiTenantConfigurationSchema.omit({ expectedRevision: true }).extend({
  revision: z.number().int().min(1).max(CORE_AI_CONFIGURATION_MAX_REVISION),
  /** 同一模板版本的已核定内容不能随代码热更静默变化。摘要不代表执行授权。 */
  templateDigest: z.string().length(64).regex(/^[a-f0-9]+$(?![\s\S])/),
}).strict();
export type CoreAiTenantConfiguration = z.infer<typeof CoreAiTenantConfigurationSchema>;
/** 原会话创建事务保存的不可变绑定，不接受HTTP/模型/目录缓存代替原会话记录。
 * 原会话头仍拥有会话ID、AI scope和业务范围；此对象不授予执行权或保存权限快照。 */
export const CoreAiConversationBindingSchema = CoreAiPresetReferenceSchema.extend({
  bindingVersion: z.literal(1),
  tenantId: identifier,
  subjectId: identifier,
  audience: z.literal("operator"),
  templateDigest: CoreAiTenantConfigurationSchema.shape.templateDigest,
  /** 创建时观察的配置修订，只用于证据和回退拒绝；后续动作必须重读当前限制。 */
  configurationRevision: CoreAiTenantConfigurationSchema.shape.revision,
}).strict();
export type CoreAiConversationBinding = Readonly<z.infer<typeof CoreAiConversationBindingSchema>>;
/** 原会话历史只投影准确模板与摘要，不携带主体、分配或执行票据。
 * 历史可读性仍由原会话/任务ACL裁定，不能用该元数据继续派发。 */
export const CoreAiConversationPresetSchema = CoreAiConversationBindingSchema.pick({
  coreId: true, presetId: true, templateVersion: true, templateDigest: true,
}).strict();
export type CoreAiConversationPreset = Readonly<z.infer<typeof CoreAiConversationPresetSchema>>;
/** Metadata-only Task -> original conversation navigation. A host reauthorizes
 * the original task before returning this; no route or execution grant exists. */
export const CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION = 'task-workspace-reference-1' as const;
export const CoreAiTaskWorkspaceReferenceSchema = z.object({
  referenceVersion: z.literal(CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION), taskId: identifier,
  sceneCode: identifier, sceneVersion: identifier,
  conversation: z.object({ conversationId: identifier, admissionKey: identifier.max(128),
    capabilityPreset: CoreAiConversationPresetSchema }).strict().nullable(),
  execution: z.literal('read_only_no_start_no_dispatch'),
}).strict();
export type CoreAiTaskWorkspaceReference = Readonly<z.infer<typeof CoreAiTaskWorkspaceReferenceSchema>>;
export const CoreAiConfigurationOperationQuerySchema = CoreAiPresetReferenceSchema.extend({ operationId: identifier.max(128) });
export const CoreAiConfigurationObservationSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), configuration: CoreAiTenantConfigurationSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict(),
]);
export type CoreAiConfigurationObservation = z.infer<typeof CoreAiConfigurationObservationSchema>;
/** 管理目录保留所有已配置版本；Core/模板撤下不应使停用和原键核对入口消失。 */
export const CoreAiConfigurationSummarySchema = CoreAiTenantConfigurationSchema.pick({
  coreId: true, presetId: true, templateVersion: true, enabled: true, revision: true,
});
export type CoreAiConfigurationSummary = z.infer<typeof CoreAiConfigurationSummarySchema>;
export const CoreAiConfigurationCursorSchema = z.string().length(69).regex(/^aicc_[a-f0-9]{64}$/);
export const CoreAiConfigurationListQuerySchema = z.object({
  after: CoreAiConfigurationCursorSchema.optional(), limit: z.number().int().min(1).max(100),
}).strict();
export const CoreAiConfigurationListSchema = z.object({
  configurations: z.array(CoreAiConfigurationSummarySchema).max(100), nextCursor: CoreAiConfigurationCursorSchema.nullable(),
}).strict();

export const CoreAiContributionSchema = z.object({
  contractVersion: z.literal(CORE_AI_CONTRIBUTION_VERSION),
  coreId: CoreIdSchema,
  implementationVersion: CoreReleaseVersionSchema,
  /** 可同时声明尚未发布的技能。旧版贡献继续按原模板装配。 */
  agentDirectory: CoreAgentDirectorySchema.optional(),
  capabilities: z.array(CoreAiCapabilitySchema).max(500),
  checkpoints: z.array(z.object({ id: localId, capabilities: unique(CoreAiCapabilityReferenceSchema, 128) }).strict()).max(128),
  presets: z.array(CoreAiPresetSchema).max(64),
  artifactRenderers: z.array(z.object({
    kind: localId, schema: originalSchema, view: localId,
    /** 只引用原 Core 页面登记；实际参数仍经原路由 schema 校验。 */
    pageId: localId.optional(),
  }).strict()).max(128),
  proposalTargets: unique(z.string().max(191).regex(/^core:[a-z][a-z0-9-]*:[a-z][a-z0-9.-]*$(?![\s\S])/), 128),
}).strict().superRefine((contribution, context) => {
  const issue = (path: (string | number)[], message: string) => context.addIssue({ code: "custom", path, message });
  const identities = new Map(contribution.capabilities.map(capability => [referenceKey(capability), capability]));
  const checkUnique = (items: string[], field: string) => {
    const seen = new Set<string>();
    items.forEach((id, index) => { if (seen.has(id)) issue([field, index], "同一贡献中标识与版本不能重复"); seen.add(id); });
  };
  checkUnique(contribution.capabilities.map(referenceKey), "capabilities");
  checkUnique(contribution.capabilities.map(item => JSON.stringify([item.tool.code, item.tool.version])), "capabilities");
  checkUnique(contribution.checkpoints.map(item => item.id), "checkpoints");
  checkUnique(contribution.presets.map(referenceKey), "presets");
  checkUnique(contribution.artifactRenderers.map(item => item.kind), "artifactRenderers");
  if (contribution.agentDirectory) {
    if (contribution.agentDirectory.coreId !== contribution.coreId) issue(["agentDirectory", "coreId"], "岗位目录必须属于本 Core");
    const skills = new Set(contribution.agentDirectory.assistants.flatMap(role => role.skills));
    contribution.presets.forEach((preset, index) => {
      if (!skills.has(preset.id)) issue(["presets", index, "id"], "工作模板必须归属本 Core 已声明的岗位技能");
    });
  }
  const checkpoints = new Map(contribution.checkpoints.map(item => [item.id, new Set(item.capabilities.map(referenceKey))]));
  const referenced = (ref: CoreAiCapabilityReference, path: (string | number)[]) => {
    const capability = identities.get(referenceKey(ref));
    if (!capability) issue(path, "必须引用本次贡献中已登记的准确能力版本");
    return capability;
  };
  contribution.capabilities.forEach((capability, index) => {
    if (!capability.id.startsWith(`${contribution.coreId}.`) || !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*){2,}$(?![\s\S])/.test(capability.id))
      issue(["capabilities", index, "id"], "能力须使用所属Core的领域/动作命名空间");
    capability.preconditions.forEach((id, at) => {
      if (!checkpoints.get(id)?.has(referenceKey(capability)))
        issue(["capabilities", index, "preconditions", at], "前置检查点必须登记并绑定本能力版本");
    });
    if (capability.reconcileRead) {
      const read = referenced(capability.reconcileRead, ["capabilities", index, "reconcileRead"]);
      if (read && read.effectLevel !== "read") issue(["capabilities", index, "reconcileRead"], "原结果恢复必须引用只读能力");
    }
  });
  contribution.checkpoints.forEach((checkpoint, index) => checkpoint.capabilities.forEach((ref, at) => {
    const capability = referenced(ref, ["checkpoints", index, "capabilities", at]);
    if (capability && !capability.preconditions.includes(checkpoint.id))
      issue(["checkpoints", index, "capabilities", at], "能力必须保留绑定的刚性检查点");
  }));
  contribution.presets.forEach((preset, index) => {
    preset.capabilities.forEach((ref, at) => referenced(ref, ["presets", index, "capabilities", at]));
    const allowed = new Set(preset.capabilities.map(referenceKey));
    const approvals = new Set(preset.requireApprovalFor.map(referenceKey));
    for (const ref of preset.capabilities) {
      const capability = identities.get(referenceKey(ref));
      if (capability?.reconcileRead && !allowed.has(referenceKey(capability.reconcileRead)))
        issue(["presets", index, "capabilities"], "模板必须包含写入能力的原结果读取能力");
      if (capability?.approvalPolicy === "mandatory_proposal"
        && !approvals.has(referenceKey(ref)))
        issue(["presets", index, "requireApprovalFor"], "模板必须保留能力的强制审批要求");
    }
    preset.requireApprovalFor.forEach((ref, at) => {
      if (!allowed.has(referenceKey(ref))) issue(["presets", index, "requireApprovalFor", at], "审批约束只能引用本模板能力");
    });
    if (preset.requiredScopePolicies.some(id => preset.optionalScopePolicies.includes(id)))
      issue(["presets", index, "optionalScopePolicies"], "强制范围策略不能同时作为可选策略");
  });
  contribution.proposalTargets.forEach((target, index) => {
    if (!target.startsWith(`core:${contribution.coreId}:`)) issue(["proposalTargets", index], "提案目标必须属于本Core");
  });
});
export type CoreAiContribution = z.infer<typeof CoreAiContributionSchema>;

// 只为原注册入口核定并深冻结的声明建立索引。独立调用者可传可变对象，每次按当前值解析。
const installed = new WeakMap<CoreAiContribution, ReadonlyMap<string, CoreAiPreset>>();
const presetCapabilities = new WeakMap<CoreAiPreset, ReadonlyMap<string, CoreAiCapability>>();

/** 受控服务器装配消费者使用；manifest声明AI文件不等于宿主已启用AI。 */
export function parseCoreAiContribution(manifest: CoreManifest, value: unknown): CoreAiContribution {
  const contribution = CoreAiContributionSchema.parse(value);
  if (!manifest.entries.ai || contribution.coreId !== manifest.id || contribution.implementationVersion !== manifest.version)
    throw new Error("AI贡献必须对应已声明AI入口的同版Core清单");
  const allowed = new Set(manifest.permissions.map(permission => corePermissionCode(manifest.id, permission)));
  for (const item of [...contribution.capabilities, ...contribution.presets]) {
    if (item.permissions.some(permission => !allowed.has(permission))) throw new Error("AI贡献引用了清单未声明的权限");
  }
  for (const capability of contribution.capabilities) {
    if (capability.scopeKinds.includes("container") && manifest.scope.kind !== "container"
      || capability.scopeKinds.includes("tenant") && manifest.scope.kind === "container" && !manifest.scope.tenantScope)
      throw new Error("AI能力不能超出Core清单声明的业务范围");
  }
  // 克隆后的声明冻结，调用者之后修改原数组不能改变已装配上限；不冻结或执行原schema对象。
  freezeDeclaration(contribution);
  installed.set(contribution, new Map(contribution.presets.map(preset => [referenceKey(preset), preset])));
  const byVersion = new Map(contribution.capabilities.map(item => [referenceKey(item), item]));
  for (const preset of contribution.presets) {
    // 登记已核定每项引用及其原结果读取能力。按模板顺序绑定，同一份索引也限定企业可选范围。
    const declared = new Map<string, CoreAiCapability>();
    for (const ref of preset.capabilities) {
      const key = referenceKey(ref);
      const capability = byVersion.get(key);
      if (!capability) throw new Error("模板引用的能力版本未装配");
      declared.set(key, capability);
    }
    presetCapabilities.set(preset, declared);
  }
  return contribution;
}

/** 纯上限校验：调用者仍须按原事务验证企业管理员、配置版本、分配对象和审计。
 * 返回的是限制，不能作为已授权执行或已获审批的证据。 */
export function constrainCoreAiPreset(template: CoreAiPreset, value: unknown) {
  return presetRestrictions(template, value).limits;
}

function presetRestrictions(template: CoreAiPreset, value: unknown) {
  const declared = presetCapabilities.get(template);
  const preset = declared ? template : CoreAiPresetSchema.parse(template);
  const requested = CoreAiTenantRestrictionsSchema.parse(value);
  const allowedKeys = declared ?? new Set(preset.capabilities.map(referenceKey));
  if (!declared && (preset.requiredScopePolicies.some(id => preset.optionalScopePolicies.includes(id))
    || preset.requireApprovalFor.some(ref => !allowedKeys.has(referenceKey(ref)))))
    throw new Error("模板的范围或审批约束不一致");
  for (const key of Object.keys(requested) as (keyof CoreAiTenantRestrictions)[])
    if (!preset.configurable.includes(key)) throw new Error("企业不能修改模板未开放的配置");
  const selectedKeys = requested.capabilities?.map(referenceKey);
  if (selectedKeys?.some(key => !allowedKeys.has(key))
    || requested.requireApprovalFor?.some(ref => !allowedKeys.has(referenceKey(ref)))
    || requested.modelPolicies?.some(id => !preset.modelPolicies.includes(id))
    || requested.scopePolicies?.some(id => !preset.optionalScopePolicies.includes(id)))
    throw new Error("企业配置不能扩大模板允许范围");
  const capabilities = requested.capabilities ?? preset.capabilities.map(ref => ({ ...ref }));
  const modelPolicies = requested.modelPolicies ?? [...preset.modelPolicies];
  // 未指定可选范围策略表示不追加；强制策略始终保留，不能被请求中的空数组删除。
  const scopePolicies = [...preset.requiredScopePolicies, ...(requested.scopePolicies ?? [])];
  const resourceLimits = { ...preset.resourceLimits };
  for (const [key, value] of Object.entries(requested.resourceLimits ?? {})) {
    if (!Object.hasOwn(resourceLimits, key) || value > resourceLimits[key]) throw new Error("企业资源上限不能新增项目或高于模板");
    resourceLimits[key] = value;
  }
  const approvals = requested.requireApprovalFor?.length
    ? new Map([...preset.requireApprovalFor, ...requested.requireApprovalFor].map(ref => [referenceKey(ref), ref])).values()
    : preset.requireApprovalFor;
  const requireApprovalFor = Array.from(approvals, ref => ({ ...ref }));
  const limits = { capabilities, modelPolicies, resourceLimits, scopePolicies, requireApprovalFor, executionGranted: false as const };
  return { limits, selectedKeys, declared };
}

/** 从已装配贡献定位精确模板，收紧后仍须保留可用的原键核对路径。 */
export function resolveCoreAiPreset(contribution: CoreAiContribution, reference: CoreAiPresetReference, restrictions: unknown) {
  const selected = CoreAiPresetReferenceSchema.parse(reference);
  const index = installed.get(contribution);
  const preset = index ? index.get(referenceKey({ id: selected.presetId, version: selected.templateVersion }))
    : contribution.presets.find(item => item.id === selected.presetId && item.version === selected.templateVersion);
  if (!preset || contribution.coreId !== selected.coreId) throw new Error("当前宿主未装配该工作能力的准确版本");
  const { limits, selectedKeys, declared } = presetRestrictions(preset, restrictions);
  // 可变贡献即使借用了已登记模板，仍必须从它自己的能力表解析。显式空选择不能回落到默认值。
  const bound = index && declared;
  if (bound && selectedKeys === undefined) return { preset, limits, capabilities: Array.from(bound.values()) };
  const keys = selectedKeys ?? limits.capabilities.map(referenceKey);
  const retained = new Set(keys);
  const capabilities = limits.capabilities.map((ref, at) => {
    const capability = bound ? bound.get(keys[at])
      : contribution.capabilities.find(item => item.id === ref.id && item.version === ref.version);
    if (!capability) throw new Error("模板引用的能力版本未装配");
    if (capability.reconcileRead && !retained.has(referenceKey(capability.reconcileRead)))
      throw new Error("保留写入能力时不能移除其原结果核对能力");
    return capability;
  });
  return { preset, limits, capabilities };
}

/** 原事务消费者的窄接点。Native由原宿主拥有；返回限制不代表业务/审批/模型执行许可。 */
export type CoreAiConversationSelection = ReturnType<typeof resolveCoreAiPreset> & {
  binding: CoreAiConversationBinding;
  configuration: CoreAiTenantConfiguration;
};
export type CoreAiConversationToolSelection = CoreAiConversationSelection & {
  capability: CoreAiCapability;
  minimumApprovalRequired: boolean;
};
export interface CoreAiConversationAuthority<Native> {
  captureConversationBinding(transaction: Native, reference: unknown): Promise<CoreAiConversationSelection>;
  readConversationRestrictions(transaction: Native, persistedBinding: unknown): Promise<CoreAiConversationSelection>;
  readConversationToolRestrictions(transaction: Native, persistedBinding: unknown, tool: unknown): Promise<CoreAiConversationToolSelection>;
}
