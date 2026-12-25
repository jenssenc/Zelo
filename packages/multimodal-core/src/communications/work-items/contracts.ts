/** 有限事件只交接原对象与最小状态；不复制正文、客户名册、金额、附件或业务状态机。 */
import { z } from "zod";
const Id = z.string().uuid(), Key = z.string().min(1).max(191), Revision = z.number().int().min(1).max(4294967295);
export const EventOrigin = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("communication"), eventId: z.string().regex(/^multimodal:[a-f0-9]{64}$/) }).strict(),
  z.object({ kind: z.literal("supervision"), enterpriseId: Id, operationId: Id }).strict()
]);
export type EventOrigin = z.infer<typeof EventOrigin>;
export const EVENT_SCENES = {
  demand: { code: "multimodal.event.demand", version: "1", owner: "multimodal.agent.carrier", title: "原询价待企业处理" },
  quote: { code: "multimodal.event.quote", version: "1", owner: "multimodal.agent.shipper", title: "原报价已发布，待本人查看" },
  supervision: { code: "multimodal.event.supervision", version: "1", owner: "multimodal.agent.carrier", title: "原监管事项待企业说明" },
  governance: { code: "multimodal.event.governance", version: "1", owner: "multimodal.agent.carrier", title: "原治理事项待责任方处理" }
} as const;
export type EventScenario = keyof typeof EVENT_SCENES;
export const EventWorkItem = z.object({ key: z.string().regex(/^mm24:[a-f0-9]{64}$/), scenario: z.enum(["demand", "quote", "supervision", "governance"]),
  origin: EventOrigin, tenantId: Key, audience: z.enum(["operator", "client"]), enterpriseId: Id.nullable(),
  source: z.object({ kind: z.enum(["demand", "share", "quote", "support", "supervision_case"]), id: Id, revision: Revision,
    operationId: Id, occurredAt: z.string().datetime(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  target: z.object({ kind: z.enum(["inquiry", "quote", "support", "supervision_case"]), id: Id, revision: Revision }).strict(),
  intent: z.enum(["inquiry_review", "quote_review", "supervision_reply", "governance_assignment", "governance_reply"]),
  // 只投影当前主体与原业务的关系，不携带其他经办人身份或企业内部材料。
  responsibility: z.enum(["unclaimed", "mine", "handoff", "supervision_review", "operations_review", "closed"]).optional(),
  currentRevision: Revision, currentState: Key, state: z.enum(["pending", "changed", "resolved"]), title: z.string().max(100),
  delivery: z.object({ state: z.enum(["in_app_recorded", "not_received", "not_connected"]), messageId: Id.nullable() }).strict(),
  businessExecution: z.literal(false)
}).strict();
export type EventWorkItem = z.infer<typeof EventWorkItem>;
/** 普通待办与原分析来源共享同一结果；有限集合只读原对象，不生成业务执行状态。 */
export const EventWorkItems = z.object({
  state: z.enum(["available", "waiting_assignment", "not_applicable"]),
  items: z.array(EventWorkItem).max(20),
  storage: z.literal("original_business_objects"),
  businessExecution: z.literal(false)
}).strict();
export type EventWorkItems = z.infer<typeof EventWorkItems>;
export type EventInput = Omit<EventWorkItem, "key" | "title" | "businessExecution">;
export function eventInputRef(item: EventWorkItem) {
  return item.origin.kind === "communication" ? `mm24.c.${item.origin.eventId.slice(11)}.${item.target.id}`
    : `mm24.s.${item.origin.operationId}.${item.origin.enterpriseId}.${item.target.id}`;
}
export function parseEventInputRef(input: string): { origin: EventOrigin; targetId: string } {
  const value = Key.parse(input), communication = /^mm24\.c\.([a-f0-9]{64})\.([a-f0-9-]{36})$/.exec(value);
  if (communication) return { origin: EventOrigin.parse({ kind: "communication", eventId: `multimodal:${communication[1]}` }), targetId: Id.parse(communication[2]) };
  const supervision = /^mm24\.s\.([a-f0-9-]{36})\.([a-f0-9-]{36})\.([a-f0-9-]{36})$/.exec(value);
  if (!supervision) throw new Error("原事件输入引用无效");
  return { origin: EventOrigin.parse({ kind: "supervision", operationId: supervision[1], enterpriseId: supervision[2] }), targetId: Id.parse(supervision[3]) };
}
export function eventTaskLocator(item: EventWorkItem) {
  return { creationKey: item.key, sceneCode: EVENT_SCENES[item.scenario].code, inputRef: eventInputRef(item) };
}
export function eventOwner(item: EventWorkItem) {
  return item.scenario === "governance" && item.enterpriseId === null ? "multimodal.agent.operator" : EVENT_SCENES[item.scenario].owner;
}
export const EventTaskRequest = z.object({ sceneCode: z.enum([EVENT_SCENES.demand.code, EVENT_SCENES.quote.code,
  EVENT_SCENES.supervision.code, EVENT_SCENES.governance.code]), inputRef: Key }).strict();
export type EventTaskRequest = z.infer<typeof EventTaskRequest>;
/** 只交付受限文本；导航始终由原对象映射，不接受模型URL、动作或业务状态覆盖。 */
export const EventAnalysisText = z.object({ text: z.string().trim().min(1).max(4000),
  inputHash: z.string().regex(/^[a-f0-9]{64}$/), sourceRevision: Revision,
  target: EventWorkItem.shape.target }).strict();
export type EventAnalysisText = z.infer<typeof EventAnalysisText>;
