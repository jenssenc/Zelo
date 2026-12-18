/** 普通交接引用原正向合同或原逆向计划；两种依据保持独立，客户端引用本身不授予接收权。 */
import { z } from "zod";
import { ProjectExecutionReference } from "../transport-plans/project-execution-contracts";
import { ReverseExecutionReference } from "../transport-plans/reverse-execution-contracts";

export const HandoverExecutionReference = z.union([ProjectExecutionReference, ReverseExecutionReference]);
export type HandoverExecutionReference = z.infer<typeof HandoverExecutionReference>;
export function handoverCommission(reference: HandoverExecutionReference) {
  return isReverseHandoverExecution(reference) ? reference.commission : reference.basis.kind === "commission" ? reference.basis : undefined;
}
export function isReverseHandoverExecution(reference: HandoverExecutionReference | undefined): reference is ReverseExecutionReference {
  return !!reference && "kind" in reference && reference.kind === "reverse";
}
