/** 静态 Core 动作与不可变自动化规则合同。规则/领取不是业务许可；动作始终由原权威执行并读取原结果。
 * 不支持表达式代码、任意 URL/SQL、动态加载、模型调用或从超时推断可重发。 */
import { z } from "zod";
import { CoreIdSchema, corePermissionCode, type CoreManifest } from "./manifest";
import { CoreReleaseVersionSchema } from "./version";
import { PlatformEventSourceSchema } from "./platform-events";
import { CoreEventFieldSchema, CoreEventNameSchema, CoreEventValueSchema, CoreEventFieldNameSchema,
  CoreEventPermissionSchema, assertCoreEventFields, type CoreEventValue, type CoreEventEnvelope } from "./events";


export const CoreAutomationActionSchema = z.object({
  id: CoreEventNameSchema, version: z.number().int().min(1).max(65535), title: z.string().min(1).max(100),
  input: z.array(CoreEventFieldSchema).max(32), permissions: z.array(CoreEventPermissionSchema).min(1).max(16),
  approval: z.enum(["original_authority", "not_required"]),
  retry: z.enum(["never", "proven_not_submitted"])
}).strict();
export type CoreAutomationAction = z.infer<typeof CoreAutomationActionSchema>;
export const CoreAutomationContributionSchema = z.object({ coreId: CoreIdSchema,
  implementationVersion: CoreReleaseVersionSchema, actions: z.array(CoreAutomationActionSchema).max(100) }).strict();
export type CoreAutomationContribution = z.infer<typeof CoreAutomationContributionSchema>;
export interface RegisteredCoreAutomationAction extends CoreAutomationAction {
  readonly coreId: string; readonly implementationVersion: string; readonly permissionCodes: readonly string[];
}
export interface CoreAutomationRegistry {
  readonly entries: readonly RegisteredCoreAutomationAction[];
  resolve(coreId: string, actionId: string, version: number): RegisteredCoreAutomationAction | undefined;
}
export function registerCoreAutomationActions(sources: readonly { manifest: CoreManifest; contribution: CoreAutomationContribution }[]): CoreAutomationRegistry {
  if (sources.length > 100) throw new Error("automation_core_limit");
  const entries: RegisteredCoreAutomationAction[] = [], cores = new Set<string>(), keys = new Set<string>();
  for (const source of sources) {
    const contribution = CoreAutomationContributionSchema.parse(source.contribution);
    if (contribution.coreId !== source.manifest.id || contribution.implementationVersion !== source.manifest.version
      || cores.has(contribution.coreId)) throw new Error("automation_contribution_source_invalid");
    cores.add(contribution.coreId);
    const permissions = new Set(source.manifest.permissions.map(value => corePermissionCode(source.manifest.id, value)));
    for (const action of contribution.actions) {
      assertCoreEventFields(action.input);
      const key = `${contribution.coreId}:${action.id}:${action.version}`;
      const permissionCodes = action.permissions.map(value => corePermissionCode(contribution.coreId, value));
      if (keys.has(key) || permissionCodes.some(value => !permissions.has(value))) throw new Error("automation_contribution_registration_invalid");
      keys.add(key);
      entries.push({ ...action, coreId: contribution.coreId, implementationVersion: contribution.implementationVersion, permissionCodes });
    }
  }
  return Object.freeze({ get entries() { return structuredClone(entries); },
    resolve(coreId: string, actionId: string, version: number) {
      const found = entries.find(value => value.coreId === coreId && value.id === actionId && value.version === version);
      return found && structuredClone(found);
    } });
}

export const AutomationScheduleSchema = z.object({
  kind: z.literal("daily"), timeZone: z.string().min(1).max(100),
  localTime: z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$(?![\s\S])/),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  startsAt: z.string().datetime({ precision: 3 }), endsAt: z.string().datetime({ precision: 3 }).nullable(),
  missingTime: z.literal("skip"), repeatedTime: z.enum(["earlier", "later"]),
  catchUp: z.enum(["skip", "latest", "bounded"]), catchUpLimit: z.number().int().min(1).max(24),
  catchUpHours: z.number().int().min(1).max(168), overlap: z.enum(["skip", "queue_one"])
}).strict();
export type AutomationSchedule = z.infer<typeof AutomationScheduleSchema>;
export const AutomationConditionSchema = z.object({ field: CoreEventFieldNameSchema,
  operator: z.enum(["eq", "ne", "lt", "lte", "gt", "gte", "in"]),
  value: z.union([CoreEventValueSchema, z.array(CoreEventValueSchema).min(1).max(20)]) }).strict();
export type AutomationCondition = z.infer<typeof AutomationConditionSchema>;
export const AutomationInputBindingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("literal"), value: CoreEventValueSchema }).strict(),
  z.object({ kind: z.literal("event_field"), field: CoreEventFieldNameSchema }).strict(),
  z.object({ kind: z.literal("object_id") }).strict()
]);
export const AutomationRuleDefinitionSchema = z.object({
  name: z.string().trim().min(1).max(100),
  trigger: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("event"), coreId: CoreIdSchema, type: CoreEventNameSchema,
      version: z.number().int().min(1).max(65535) }).strict(),
    z.object({ kind: z.literal("platform_event"), source: PlatformEventSourceSchema, type: CoreEventNameSchema,
      version: z.number().int().min(1).max(65535) }).strict(),
    z.object({ kind: z.literal("schedule"), schedule: AutomationScheduleSchema }).strict()
  ]),
  conditions: z.array(AutomationConditionSchema).max(10),
  action: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("core"), coreId: CoreIdSchema, id: CoreEventNameSchema,
      version: z.number().int().min(1).max(65535), input: z.record(AutomationInputBindingSchema) }).strict(),
    /** 站内通知沿原通知记录；不是短信/邮件运输或任意收件人目录。 */
    z.object({ kind: z.literal("notification"), recipient: z.literal("delegate"),
      title: z.string().trim().min(1).max(100), text: z.string().trim().min(1).max(1000) }).strict()
  ]),
  limits: z.object({ maxAttempts: z.number().int().min(1).max(5), backoffSeconds: z.number().int().min(1).max(3600),
    maxBackoffSeconds: z.number().int().min(1).max(86400), concurrency: z.number().int().min(1).max(5),
    backlog: z.number().int().min(1).max(1000), maxDepth: z.number().int().min(1).max(8),
    perMinute: z.number().int().min(1).max(60) }).strict()
}).strict();
export type AutomationRuleDefinition = z.infer<typeof AutomationRuleDefinitionSchema>;

/** 受信宿主提供的有界配置建议。只填草稿，不代表保存、发布、业务批准或执行授权。 */
export const AutomationRuleSuggestionSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9.-]{0,99}$(?![\s\S])/),
  version: z.number().int().min(1).max(65535),
  description: z.string().trim().min(1).max(500),
  definition: AutomationRuleDefinitionSchema
}).strict();
export type AutomationRuleSuggestion = z.infer<typeof AutomationRuleSuggestionSchema>;

export interface AutomationActor { readonly tenantId: string; readonly userId: string; readonly audience: "operator" }
/** 新动作按当前业务准入；已持久派发仅按当前原结果读权观察，不因此恢复业务执行许可。 */
export type AutomationObservationPurpose = "business" | "original_receipt";
export interface AutomationOriginalReference { readonly type: string; readonly id: string }
export type AutomationActionOutcome =
  | { state: "succeeded"; reference: AutomationOriginalReference }
  | { state: "failed"; reference: AutomationOriginalReference; code: string }
  | { state: "not_submitted"; reference: AutomationOriginalReference; retryable: boolean }
  | { state: "unknown"; reference: AutomationOriginalReference | null };
export interface AutomationActionInvocation {
  readonly actor: AutomationActor;
  readonly actionKey: string;
  readonly executionId: string;
  readonly ruleId: string;
  readonly ruleVersion: number;
  readonly ruleHash: string;
  readonly actionVersion: number;
  readonly input: Readonly<Record<string, CoreEventValue>>;
  readonly event: Readonly<CoreEventEnvelope> | null;
  /** 已派发次数；读取原结果不能递增，超时不能生成下一次。 */
  readonly attempt: number;
}

/** 取得原动作事务前只传执行定位；源事件字段在该事务复权后才交给prepare/execute。 */
export type AutomationAuthorityRequest = Pick<AutomationActionInvocation,
  "actor" | "actionKey" | "executionId" | "ruleId" | "ruleVersion" | "ruleHash" | "actionVersion" | "attempt">;

/** 原业务权威必须在回调内锁定/复验当前主体、Core状态、对象、字段及原批准。
 * read_original_result沿当前原收据读权与可读数据版本；Core停用不等于该读权撤销，也不授重新派发权。
 * prepare/execute/readOriginalResult 不是HTTP登记端口，也不能由用户提供运行代码。 */
export interface CoreAutomationActionParticipant<Context = unknown> {
  readonly coreId: string;
  readonly actionId: string;
  readonly version: number;
  withCurrentAuthority<T>(invocation: AutomationAuthorityRequest,
    purpose: "prepare" | "execute" | "read_original_result", work: (context: Context) => Promise<T>): Promise<T>;
  prepare(context: Context, invocation: AutomationActionInvocation): Promise<
    { state: "ready"; preparationHash: string; approvalReference: string | null }
    | { state: "waiting_approval"; approvalReference: string; code: string }
    | { state: "rejected"; code: string }>;
  execute(context: Context, invocation: AutomationActionInvocation,
    prepared: { preparationHash: string; approvalReference: string | null }): Promise<AutomationActionOutcome>;
  readOriginalResult(context: Context, invocation: AutomationActionInvocation): Promise<AutomationActionOutcome>;
}
