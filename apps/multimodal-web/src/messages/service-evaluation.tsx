/** 原客户评价贡献的评分选择与结果入口；只写公共受控字段，正式保存和原记录读取仍由 Core 处理。 */
import { useId, useRef } from "react";
import { clientScopeKey } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientActionFieldContext, ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import { CUSTOMER_EVALUATION_ROUTES, CUSTOMER_EVALUATION_ACTION } from "@rental-os/multimodal-core/client-service-evaluations";

const createRoute = CUSTOMER_EVALUATION_ROUTES.create, recordRoute = CUSTOMER_EVALUATION_ROUTES.record, action = CUSTOMER_EVALUATION_ACTION;
const scoreLabels = { cargoCondition: ["货况", "Cargo condition"], delivery: ["时效／配送", "Timeliness / delivery"],
  packaging: ["包装", "Packaging"], service: ["服务", "Service"] } as const;
const local = (routeId: string) => routeId.startsWith("multimodal.") ? routeId.slice(11) : routeId;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
function ownerOf(context: ClientPageSupplementContext) {
  const session = context.view.getSnapshot().session;
  return session.status === "authenticated" && session.scope.principal.audience === "client" ? clientScopeKey(session.scope) : "";
}
function isCurrent(context: ClientPageSupplementContext, owner: string) {
  const now = context.view.getSnapshot();
  return !!owner && ownerOf(context) === owner && now.generation === context.generation && now.destination?.routeId === context.routeId
    && now.request === context.request && now.page.status === "ready" && now.page.data === context.page;
}
function EvaluationScore({ context, name }: { context: ClientActionFieldContext; name: keyof typeof scoreLabels }) {
  const id = useId(), owner = ownerOf(context), live = useRef(context); live.current = context;
  const en = context.locale === "en-US", value = context.values[name] ?? "", valid = value === "" || value === "na" || /^(?:[1-9]|10)$/u.test(value);
  if (!isCurrent(context, owner)) return null;
  return <label htmlFor={id}>{scoreLabels[name][en ? 1 : 0]}
    <select id={id} name={name} required disabled={context.disabled} value={valid ? value : "invalid"} onChange={event => {
      if (live.current !== context || context.disabled || context.view.getSnapshot().busy || !isCurrent(context, owner)) return;
      context.setValue(event.target.value);
    }}>
      <option value="" disabled>{en ? "Choose a score or not applicable" : "请选择评分或不适用"}</option>
      {!valid && <option value="invalid" disabled>{en ? "Choose again: previous value is invalid" : "原输入无效，请重新选择"}</option>}
      {Array.from({ length: 10 }, (_, index) => index + 1).map(score => <option key={score} value={String(score)}>{score} / 10</option>)}
      <option value="na">{en ? "Not applicable (not scored)" : "不适用（不计分）"}</option>
    </select>
  </label>;
}
export function withCustomerEvaluationFields(previous?: ClientShellProps["renderActionField"]): NonNullable<ClientShellProps["renderActionField"]> {
  return context => {
    if (local(context.routeId) !== createRoute || context.action.id !== action || !Object.hasOwn(scoreLabels, context.field.name)) return previous?.(context);
    return <EvaluationScore key={`${context.generation}:${context.page.actionBasis}:${context.field.name}`} context={context} name={context.field.name as keyof typeof scoreLabels} />;
  };
}
function EvaluationResult({ context }: { context: ClientPageSupplementContext }) {
  const owner = ownerOf(context), live = useRef(context); live.current = context;
  const feedback = context.view.getSnapshot().feedback;
  if (!isCurrent(context, owner) || feedback?.status !== "recorded" || feedback.reference.coreId !== "multimodal"
    || local(feedback.reference.routeId) !== createRoute || feedback.reference.actionId !== action
    || feedback.reference.targetId !== context.request.params.deliveryId || !uuid.test(feedback.reference.operationKey)) return null;
  const destination = { routeId: `${context.routeId.startsWith("multimodal.") ? "multimodal." : ""}${recordRoute}`, params: { id: feedback.reference.operationKey } };
  if (!context.view.runtime.routes.some(route => route.id === destination.routeId)) return null;
  const key = feedback.reference.operationKey;
  return <p><a href={clientHash(destination)} aria-disabled={context.disabled || undefined} onClick={event => {
    const now = context.view.getSnapshot().feedback;
    if (live.current !== context || context.disabled || context.view.getSnapshot().busy || !isCurrent(context, owner)
      || now?.status !== "recorded" || now.reference.operationKey !== key || now.reference.actionId !== action) event.preventDefault();
  }}>{context.locale === "en-US" ? "View this recorded evaluation" : "查看本次原评价"}</a></p>;
}
export function withCustomerEvaluationResult(previous?: ClientShellProps["renderPageSupplement"]): NonNullable<ClientShellProps["renderPageSupplement"]> {
  return context => <>{previous?.(context)}{local(context.routeId) === createRoute && <EvaluationResult key={context.generation} context={context} />}</>;
}
