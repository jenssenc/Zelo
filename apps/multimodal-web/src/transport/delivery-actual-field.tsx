/** 货主逐货物填写原签收字段；沿公共编辑寿命和未保存保护，原客户端继续解析、准备、执行及查原号。 */
import { useId, useRef, useState } from "react";
import { clientScopeKey } from "@rental-os/platform-client-contracts";
import type { ClientActionFieldContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import { changeDeliveryActualInput, deliveryActualInputBasis, deliveryActualInputRows, validDeliveryActualCell, type DeliveryActualInputBasis } from "./delivery-actual-input";

const local = (routeId: string) => routeId.startsWith("multimodal.") ? routeId.slice("multimodal.".length) : routeId;
const labels = [["实际收到", "Received"], ["拒收", "Refused"], ["短少", "Shortage"], ["实收中破损", "Damaged within received"],
  ["实测净重", "Measured net weight"], ["实测体积（m³）", "Measured volume (m³)"], ["本行货况依据", "Cargo condition evidence"]] as const;

function DeliveryActualField({ context, basis }: { context: ClientActionFieldContext; basis: DeliveryActualInputBasis }) {
  const { view, page, routeId, generation, disabled } = context, session = view.getSnapshot().session;
  const owner = session.status === "authenticated" && session.scope.principal.audience === "client" ? clientScopeKey(session.scope) : "";
  const source = JSON.stringify([owner, basis]), accepted = useRef(source), live = useRef({ source, page, disabled });
  live.current = { source, page, disabled };
  const prefix = useId(), [error, setError] = useState<"length" | "separator">(), value = context.values.actualLines ?? "", en = context.locale === "en-US";
  const current = () => {
    const now = view.getSnapshot();
    return Boolean(owner) && live.current.source === source && live.current.page === page
      && now.generation === generation && now.destination?.routeId === routeId && now.destination.params?.id === basis.id
      && now.page.status === "ready" && now.page.data === page && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  const editable = () => current() && !live.current.disabled && !view.getSnapshot().busy;
  if (!value && accepted.current !== source) accepted.current = source;
  const changed = accepted.current !== source, rows = deliveryActualInputRows(value, basis.lines.length);
  const update = (next: string) => {
    if (!editable()) return;
    if (context.field.maxLength !== undefined && next.length > context.field.maxLength) { setError("length"); return; }
    context.setValue(next); setError(undefined);
  };
  const updateCell = (row: number, column: number, next: string) => {
    if (!editable() || !rows) return;
    if (!validDeliveryActualCell(next)) { setError("separator"); return; }
    update(changeDeliveryActualInput(rows, row, column, next));
  };
  if (!current()) return null;
  // 同页刷新改变了原货物/授权依据时，不按新行号套用旧输入；客户须明确清空后重新填写。
  if (changed) return <section aria-label={en ? "Delivery inputs changed" : "签收依据已变化"}>
    <p role="alert">{en ? "The cargo or authority has changed. Clear the previous quantities before entering this version." : "货物或授权依据已变化，请清空旧数量后按当前批次重新填写。"}</p>
    <label><input type="checkbox" required checked={false} disabled={disabled} onChange={() => {
      if (!editable()) return;
      context.setValue(""); accepted.current = source; setError(undefined);
    }} />{en ? "Clear the previous rows and enter the current batch" : "清空旧行，重新填写当前批次"}</label>
  </section>;
  if (!rows) return <section>
    <p role="alert">{en ? "The existing row text needs correction. Keep eight columns per cargo line; no input has been discarded." : "原逐行文本需要更正：每项货物须有八列，内容已完整保留。"}</p>
    <label htmlFor={`${prefix}-original`}>{context.field.label[context.locale]}<textarea id={`${prefix}-original`} name={context.field.name}
      required={context.field.required} disabled={disabled} maxLength={context.field.maxLength} value={value} onChange={event => update(event.target.value)} /></label>
  </section>;
  return <section aria-labelledby={`${prefix}-title`}>
    <h2 id={`${prefix}-title`}>{en ? "Actual receipt by cargo line" : "逐货物填写实际签收"}</h2>
    <p id={`${prefix}-help`}>{en ? "Enter every quantity, including zero. Received + refused + shortage must equal the batch quantity. For received cargo measured by weight or volume, enter the matching measured net weight or volume. Use - for an unmeasured secondary dimension."
      : "每项数量都须明确填写，包括 0。实收＋拒收＋短少须等于本批量。按重量或体积计量且有实收时，要填写与实收一致的实测净重或体积。未测的辅助计量项填 -。"}</p>
    <ul className="zc-items">{basis.lines.map((line, index) => <li key={line.positionId}><div>
      <h3>{index + 1}. {line.title}</h3><p>{en ? "Batch quantity: " : "本批量："}{line.quantity} {line.unit}</p>
      {labels.map((label, column) => <label key={column} htmlFor={`${prefix}-${index}-${column}`}>
        {label[en ? 1 : 0]}{column < 4 ? `（${line.unit}）` : ""}
        <input id={`${prefix}-${index}-${column}`} type="text" inputMode={column < 4 ? "decimal" : "text"}
          disabled={disabled} required aria-describedby={`${prefix}-help`} value={rows[index][column]}
          onChange={event => updateCell(index, column, event.target.value)} />
      </label>)}
    </div></li>)}</ul>
    {error && <p role="alert">{error === "separator"
      ? en ? "Remove vertical bars or line breaks from this field." : "请去掉本格中的竖线或换行后再填写。"
      : en ? "The batch input is too long. Shorten the cargo evidence before continuing." : "本批输入超过原字段长度，请缩短货况依据后继续。"}</p>}
  </section>;
}

export function withCustomerDeliveryActualField(previous?: ClientShellProps["renderActionField"]): NonNullable<ClientShellProps["renderActionField"]> {
  return context => {
    if (local(context.routeId) !== "transport-delivery-confirm" || context.action.id !== "confirm-transport-delivery" || context.field.name !== "actualLines")
      return previous?.(context);
    const basis = deliveryActualInputBasis(context.request, context.page);
    return basis ? <DeliveryActualField context={context} basis={basis} /> : previous?.(context);
  };
}
