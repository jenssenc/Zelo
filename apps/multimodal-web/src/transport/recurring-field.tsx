/** 周期模板及待生成批次的字段；写入仍走公共表单及原订单客户端。 */
import { useId, useRef, useState } from "react";
import { ClientError } from "@rental-os/platform-client-contracts";
import type { ClientActionFieldContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import { ORDER_RECURRING, RecurringFormBasis } from "@rental-os/multimodal-core/client-orders";

type Input = { window: Record<string, string>; quantities: Record<string, string> };
type Batch = { key: number; number: string; settings: Input };
const transportTimes = [["readyFrom", "备货开始", "Ready from"], ["readyUntil", "备货截止", "Pickup deadline"], ["requestedArrivalAt", "要求到达", "Requested arrival"]] as const;
const serviceTimes = [["serviceFrom", "服务开始", "Service start"], ["serviceUntil", "服务截止", "Service end"]] as const;

function RecurringInput({ context, basis, generate }: { context: ClientActionFieldContext; basis: RecurringFormBasis; generate: boolean }) {
  const prefix = useId(), start = useRef(context.page.actionBasis), key = useRef(2), en = context.locale === "en-US";
  const times = basis.window.kind === "transport" ? transportTimes : serviceTimes;
  const initial = (batchKey: number): Batch => ({ key: batchKey, number: "", settings: { window: generate
    ? { kind: basis.window.kind, ...Object.fromEntries(times.map(([name]) => [name, ""])) } : { ...basis.window },
  quantities: Object.fromEntries(basis.lines.map(line => [line.lineId, line.quantity])) } });
  const [batches, setBatches] = useState(() => [initial(1)]), [issue, setIssue] = useState<"length" | "stale">();
  const changed = start.current !== context.page.actionBasis, disabled = context.disabled || changed;
  function update(next: Batch[]) {
    const now = context.view.getSnapshot();
    if (disabled || now.busy || now.generation !== context.generation || now.destination?.routeId !== context.routeId || now.page.status !== "ready"
      || now.page.data !== context.page || now.session.status !== "authenticated" || now.session.scope.principal.audience !== "client") return;
    const source = { id: basis.id, revision: basis.revision };
    const value = JSON.stringify(generate ? { ...source, batches: next.map(({ number, settings }) => ({ number: Number(number), settings })) }
      : { ...source, settings: next[0].settings });
    if (context.field.maxLength !== undefined && value.length > context.field.maxLength) { setIssue("length"); return; }
    try { context.setValue(value); setBatches(next); setIssue(undefined); }
    catch (error) { if (!(error instanceof ClientError)) throw error; setIssue("stale"); }
  }
  const change = (batchKey: number, patch: Partial<Batch>) => update(batches.map(batch => batch.key === batchKey ? { ...batch, ...patch } : batch));
  return <section aria-labelledby={`${prefix}-title`}>
    <h2 id={`${prefix}-title`}>{generate ? en ? "Batches to generate" : "本次生成的批次" : en ? "Template defaults" : "模板参考时间和每批数量"}</h2>
    <p id={`${prefix}-help`}>{generate ? en ? "Confirm the dates and quantities for each batch. This creates drafts only." : "逐批确认时间和数量。生成结果是草稿，需要另行提交询价。"
      : en ? "Changes apply only to future batches. Use dates with a timezone, for example 2026-12-21T09:00:00+08:00."
        : "这里的修改只用于后续批次。请填写含时区的时间，例如 2026-12-21T09:00:00+08:00。"}</p>
    {(changed || issue) && <p role="alert">{issue === "length" && !changed
      ? en ? "Generate fewer batches at a time." : "本次内容过长，请减少同时生成的批数。"
      : en ? "The template changed. Close the form and refresh." : "模板已变化，请关闭表单并刷新后重填。"}</p>}
    <ol className="zc-items">{batches.map((batch, index) => <li key={batch.key}><div>
      {generate && <><h3>{en ? `Batch choice ${index + 1}` : `第 ${index + 1} 项批次`}</h3><label htmlFor={`${prefix}-${batch.key}-number`}>
        {en ? `Batch number (1–${basis.batchCount})` : `实际批号（1～${basis.batchCount}）`}
        <input id={`${prefix}-${batch.key}-number`} required disabled={disabled} type="number" min={1} max={basis.batchCount} step={1}
          value={batch.number} onChange={event => change(batch.key, { number: event.target.value })} /></label></>}
      {times.map(([name, zh, english]) => <label key={name} htmlFor={`${prefix}-${batch.key}-${name}`}>{en ? `${english} (with timezone)` : `${zh}（含时区）`}
        <input id={`${prefix}-${batch.key}-${name}`} type="text" required disabled={disabled} maxLength={35} value={batch.settings.window[name]}
          placeholder="2026-12-21T09:00:00+08:00" onChange={event => change(batch.key, { settings: { ...batch.settings,
            window: { ...batch.settings.window, [name]: event.target.value } } })} /></label>)}
      {basis.lines.map(line => <label key={line.lineId} htmlFor={`${prefix}-${batch.key}-${line.lineId}`}>{line.title}（{line.unit}）
        <input id={`${prefix}-${batch.key}-${line.lineId}`} required disabled={disabled} inputMode="decimal" type="text" maxLength={19}
          value={batch.settings.quantities[line.lineId]} onChange={event => change(batch.key, { settings: { ...batch.settings,
            quantities: { ...batch.settings.quantities, [line.lineId]: event.target.value } } })} /></label>)}
      {generate && batches.length > 1 && <button type="button" disabled={disabled} onClick={() => update(batches.filter(value => value.key !== batch.key))}>
        {en ? `Remove batch choice ${index + 1}` : `移除第 ${index + 1} 项批次`}</button>}
    </div></li>)}</ol>
    {generate && <button type="button" disabled={disabled || batches.length >= Math.min(ORDER_RECURRING.maxBatches, basis.batchCount ?? 0)}
      onClick={() => update([...batches, initial(key.current++)])}>{en ? "Add batch" : "添加要生成的批次"}</button>}
  </section>;
}

export function withCustomerRecurringField(previous?: ClientShellProps["renderActionField"]): NonNullable<ClientShellProps["renderActionField"]> {
  return context => {
    const route = context.routeId.replace(/^multimodal\./, "");
    const generate = context.action.id === ORDER_RECURRING.generate && context.field.name === ORDER_RECURRING.batches;
    const defaults = context.action.id === ORDER_RECURRING.save && context.field.name === ORDER_RECURRING.defaults;
    if (route !== ORDER_RECURRING.route || !generate && !defaults) return previous?.(context);
    let raw: unknown;
    try { raw = JSON.parse(context.page.actionBasis ?? "null"); } catch { raw = null; }
    const basis = RecurringFormBasis.safeParse(raw);
    if (!basis.success || basis.data.id !== (basis.data.source === "template" ? context.request.params.id : context.request.params.sourceDemandId)
      || generate && (basis.data.source !== "template" || !basis.data.batchCount))
      return <p role="alert">{context.locale === "en-US" ? "The template is unavailable. Refresh and try again." : "暂时无法核对模板，请刷新后重试。"}</p>;
    return <RecurringInput context={context} basis={basis.data} generate={generate} />;
  };
}
