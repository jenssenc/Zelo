/** 浏览器与服务端共用的闭合动作目录；不包含Runtime、Provider或任意工具调用。 */
import { z } from "zod";
import { CarrierScopeQuery, ContinueTask, Key, PrepareGoal, PreparationQuery, Selection, TaskListQuery, TaskQuery } from "./contracts";
import { OperatorProposalDecision, OperatorProposalReference } from "./proposal-contracts";
export const OPERATOR_ASSISTANT_REQUESTS = {
  enterprises: { body: CarrierScopeQuery, effect: "read" },
  context: { body: Selection, effect: "read" },
  prepare: { body: PrepareGoal, effect: "write" }, preparation: { body: PreparationQuery, effect: "read" },
  create: { body: PreparationQuery, effect: "write" }, creation: { body: PreparationQuery, effect: "read" },
  list: { body: TaskListQuery, effect: "read" }, snapshot: { body: TaskQuery, effect: "read" },
  events: { body: TaskQuery.extend({ after: z.string().regex(/^(0|[1-9][0-9]{0,19})$/), limit: z.number().int().min(1).max(50).default(20) }).strict(), effect: "read" },
  continue: { body: ContinueTask, effect: "write" }, continuationReceipt: { body: ContinueTask, effect: "read" },
  result: { body: TaskQuery.extend({ resultId: Key }).strict(), effect: "read" },
  proposals: { body: TaskQuery, effect: "read" }, proposal: { body: OperatorProposalReference, effect: "read" },
  decideProposal: { body: OperatorProposalDecision, effect: "write" }, decisionReceipt: { body: OperatorProposalReference, effect: "read" },
  entry: { body: TaskQuery.extend({ reference: Key }).strict(), effect: "read" }
} as const;
export type OperatorAssistantAction = keyof typeof OPERATOR_ASSISTANT_REQUESTS;
export const operatorAssistantPath = (action: OperatorAssistantAction) => `/assistant/operator/${action}`;
