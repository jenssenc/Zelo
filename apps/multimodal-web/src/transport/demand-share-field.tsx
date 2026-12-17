/** 拆分当前本人份额的公共表单字段；数量预览使用原精确计量，实际拆分由原订单事务决定。 */
import { useId, useRef, useState } from "react";
import { ClientError } from "@rental-os/platform-client-contracts";
import type { ClientActionFieldContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import { DEMAND_SHARE_SPLIT, DemandShareSplitBasis, demandShareRemainder } from "@rental-os/multimodal-core/client-orders";

type Entry = { key: number; lineId: string; quantity: string };
type Part = { key: number; entries: Entry[] };
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
const units: Readonly<Record<string, readonly [string, string]>> = {
  tonne: ["吨", "tonnes"], kg: ["千克", "kg"], m3: ["立方米", "m³"], piece: ["件", "pieces"], container: ["箱", "containers"], vehicle: ["车", "vehicles"]
};

function DemandShareField({ context, basis }: { context: ClientActionFieldContext; basis: DemandShareSplitBasis }) {
  const prefix = useId(), start = useRef(context.page.actionBasis), nextKey = useRef(5);
  const emptyEntry = (key: number): Entry => ({ key, lineId: basis.lines.length === 1 ? basis.lines[0].lineId : "", quantity: "" });
  const [parts, setParts] = useState<Part[]>(() => [{ key: 1, entries: [emptyEntry(2)] }, { key: 3, entries: [emptyEntry(4)] }]);
  const [issue, setIssue] = useState<"stale" | "length">();
  const changed = context.page.actionBasis !== start.current, disabled = context.disabled || changed, en = context.locale === "en-US";
  const unitOf = (unit: string) => Object.hasOwn(units, unit) ? units[unit][en ? 1 : 0] : unit;
  function update(next: Part[]) {
    const now = context.view.getSnapshot();
    if (disabled || now.busy || now.generation !== context.generation || now.destination?.routeId !== context.routeId
      || now.page.status !== "ready" || now.page.data !== context.page || now.session.status !== "authenticated" || now.session.scope.principal.audience !== "client") return;
    const value = JSON.stringify({ id: basis.id, revision: basis.revision,
      parts: next.map(part => part.entries.map(({ lineId, quantity }) => ({ lineId, quantity }))) });
    if (context.field.maxLength !== undefined && value.length > context.field.maxLength) { setIssue("length"); return; }
    try { context.setValue(value); setParts(next); setIssue(undefined); }
    catch (error) { if (!(error instanceof ClientError)) throw error; setIssue("stale"); }
  }
  const changeEntries = (key: number, entries: Entry[]) => update(parts.map(part => part.key === key ? { ...part, entries } : part));
  const amounts = new Map<string, string[]>();
  for (const part of parts) for (const value of part.entries) {
    const values = amounts.get(value.lineId) ?? []; values.push(value.quantity); amounts.set(value.lineId, values);
  }
  const remainderText = (line: DemandShareSplitBasis["lines"][number]) => {
    const result = demandShareRemainder(line, amounts.get(line.lineId) ?? []);
    if (result.status === "invalid") return en ? "Check the entered quantities" : "请核对填写的数量";
    if (result.status === "complete") return en ? "Fully allocated" : "已分完";
    return `${result.status === "over" ? en ? "Over by" : "超出" : en ? "Remaining" : "待分"} ${result.quantity} ${unitOf(line.unit)}`;
  };
  return <section aria-labelledby={`${prefix}-title`}>
    <h2 id={`${prefix}-title`}>{en ? "Allocate the request share" : "分配本份额"}</h2>
    <p>{en ? "Allocate every line in full. Each new share must contain at least one line." : "逐行分完当前数量。每个子份额至少包含一项。"}</p>
    <ul aria-label={en ? "Remaining quantities" : "待分数量"} aria-live="polite">
      {basis.lines.map(line => <li key={line.lineId}>{line.title}：{remainderText(line)}</li>)}
    </ul>
    {(changed || issue) && <p role="alert">{issue === "length" && !changed
      ? en ? "This split has too many entries." : "分配内容过多，请减少明细项数。"
      : en ? "The original share changed. Close the form and refresh." : "原份额已变化，请关闭表单并刷新后重填。"}</p>}
    <ol className="zc-items">{parts.map((part, index) => <li key={part.key}><div>
      <h3>{en ? `Share ${index + 1}` : `子份额 ${index + 1}`}</h3>
      {part.entries.map((entry, rowIndex) => {
        const id = `${prefix}-${entry.key}`, line = basis.lines.find(value => value.lineId === entry.lineId);
        const change = (patch: Partial<Entry>) => changeEntries(part.key, part.entries.map(value => value.key === entry.key ? { ...value, ...patch } : value));
        return <div key={entry.key}>
          <label htmlFor={`${id}-line`}>{en ? "Original line" : "原明细"}<select id={`${id}-line`} required value={entry.lineId} disabled={disabled}
            onChange={event => change({ lineId: event.target.value, quantity: "" })}>
            <option value="">{en ? "Choose a line…" : "请选择原明细"}</option>
            {basis.lines.map(value => <option key={value.lineId} value={value.lineId}
              disabled={part.entries.some(other => other.key !== entry.key && other.lineId === value.lineId)}>{value.title}（{value.quantity} {unitOf(value.unit)}）</option>)}
          </select></label>
          <label htmlFor={`${id}-amount`}>{en ? "Quantity for this share" : "本份数量"}{line && `（${unitOf(line.unit)}）`}
            <input id={`${id}-amount`} type="text" inputMode="decimal" required maxLength={19} disabled={disabled} value={entry.quantity}
              onChange={event => change({ quantity: event.target.value })} /></label>
          {part.entries.length > 1 && <button type="button" disabled={disabled}
            onClick={() => changeEntries(part.key, part.entries.filter(value => value.key !== entry.key))}>{en ? `Remove line ${rowIndex + 1}` : `移除第 ${rowIndex + 1} 项`}</button>}
        </div>;
      })}
      <div className="zc-controls">
        {part.entries.length < basis.lines.length && <button type="button" disabled={disabled}
          onClick={() => changeEntries(part.key, [...part.entries, emptyEntry(nextKey.current++)])}>{en ? "Add a line to this share" : "给本份添加明细"}</button>}
        {parts.length > 2 && <button type="button" disabled={disabled} onClick={() => update(parts.filter(value => value.key !== part.key))}>
          {en ? `Remove share ${index + 1}` : `移除子份额 ${index + 1}`}</button>}
      </div>
    </div></li>)}</ol>
    <button type="button" disabled={disabled || parts.length >= DEMAND_SHARE_SPLIT.maxParts}
      onClick={() => update([...parts, { key: nextKey.current++, entries: [emptyEntry(nextKey.current++)] }])}>{en ? "Add share" : "添加子份额"}</button>
  </section>;
}

export function withCustomerDemandShareField(previous?: ClientShellProps["renderActionField"]): NonNullable<ClientShellProps["renderActionField"]> {
  return context => {
    if (local(context.routeId) !== DEMAND_SHARE_SPLIT.route || context.action.id !== DEMAND_SHARE_SPLIT.action || context.field.name !== DEMAND_SHARE_SPLIT.field)
      return previous?.(context);
    let raw: unknown;
    try { raw = JSON.parse(context.page.actionBasis ?? "null"); } catch { raw = null; }
    const basis = DemandShareSplitBasis.safeParse(raw);
    if (!basis.success || basis.data.id !== context.request.params.id || basis.data.demandId !== context.request.params.demandId)
      return <p role="alert">{context.locale === "en-US" ? "The original share cannot be read. Refresh and try again." : "暂不能读取份额，请刷新后再试。"}</p>;
    return <DemandShareField context={context} basis={basis.data} />;
  };
}
