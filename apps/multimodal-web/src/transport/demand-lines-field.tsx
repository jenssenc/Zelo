/** 货主逐行填写需求；复用公共表单寿命、未保存保护和原保存动作。 */
import { useId, useRef, useState } from "react";
import type { ClientActionFieldContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import { ClientError } from "@rental-os/platform-client-contracts";
import { DEMAND_DRAFT_LINES, DemandDraftLinesBasis } from "@rental-os/multimodal-core/client-orders";

type Kind = "transport" | "service";
type Row = Readonly<Record<string, string | null | undefined>>;
type Option = readonly [value: string, zh: string, en: string];
interface Field {
  name: string;
  label: readonly [zh: string, en: string];
  options?: readonly Option[];
  max?: number;
  multiline?: boolean;
  decimal?: boolean;
  optional?: boolean;
  nullable?: boolean;
}
const flags = [["no", "不涉及", "No"], ["yes", "涉及", "Yes"], ["unknown", "待核对", "To be confirmed"]] as const;
const transportFields: readonly Field[] = [
  { name: "title", label: ["货物名称", "Cargo name"], max: 160 },
  { name: "category", label: ["货物类别", "Cargo category"], max: 160 },
  { name: "quantity", label: ["数量", "Quantity"], decimal: true, max: 19 },
  { name: "unit", label: ["计量单位", "Unit"], options: [["tonne", "吨", "Tonne"], ["kg", "千克", "Kilogram"], ["m3", "立方米", "Cubic metre"],
    ["piece", "件", "Piece"], ["container", "箱", "Container"], ["vehicle", "车", "Vehicle"]] },
  { name: "dangerousGoods", label: ["危险品", "Dangerous goods"], options: flags },
  { name: "coldChain", label: ["冷链", "Cold chain"], options: flags },
  { name: "oversize", label: ["超限", "Oversize cargo"], options: flags },
  { name: "specialRequirements", label: ["特殊要求", "Special requirements"], optional: true, multiline: true, max: 2000 }
];
const cargoMeasurements: readonly Field[] = [
  { name: "weightTonnes", label: ["重量（吨）", "Weight (tonnes)"], decimal: true, optional: true, nullable: true, max: 19 },
  { name: "volumeM3", label: ["体积（立方米）", "Volume (m³)"], decimal: true, optional: true, nullable: true, max: 19 },
  { name: "declaredValue", label: ["申报价值（元）", "Declared value (CNY)"], decimal: true, optional: true, nullable: true, max: 20 },
  { name: "cargoSaleValue", label: ["货物售价（元）", "Cargo sale value (CNY)"], decimal: true, optional: true, nullable: true, max: 20 }
];
const serviceFields: readonly Field[] = [
  { name: "title", label: ["服务名称", "Service name"], max: 160 },
  { name: "category", label: ["服务类型", "Service type"], options: [["insurance_service", "保险服务", "Insurance"], ["customs", "报关", "Customs"],
    ["storage", "仓储", "Storage"], ["handling", "装卸", "Handling"], ["other", "其他", "Other"]] },
  { name: "quantity", label: ["数量", "Quantity"], decimal: true, max: 19 },
  { name: "unit", label: ["计量单位", "Unit"], max: 40 },
  { name: "description", label: ["服务要求", "Service requirements"], multiline: true, max: 2000 },
  { name: "completionCondition", label: ["完成条件", "Completion criteria"], multiline: true, max: 2000 }
];
const newRow = (kind: Kind) => Object.fromEntries((kind === "transport" ? [...transportFields, ...cargoMeasurements] : serviceFields)
  .map(field => [field.name, field.nullable ? null : ""]));
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;

function DemandLineField({ context, kind, initial, source }: { context: ClientActionFieldContext; kind: Kind; initial: readonly Row[];
  source: { id: string; revision: number } | null }) {
  const prefix = useId(), nextKey = useRef(1), basis = useRef(context.page.actionBasis);
  const [rows, setRows] = useState(() => (initial.length ? initial : [newRow(kind)])
    .map((row, index) => ({ row, key: row.lineId ?? `initial-${index}` })));
  const [issue, setIssue] = useState<"length" | "stale">();
  const en = context.locale === "en-US", cargo = kind === "transport", changed = context.page.actionBasis !== basis.current;
  const disabled = context.disabled || changed;
  function update(next: typeof rows) {
    const now = context.view.getSnapshot();
    if (disabled || now.busy || now.generation !== context.generation || now.destination?.routeId !== context.routeId
      || now.page.status !== "ready" || now.page.data !== context.page || now.session.status !== "authenticated" || now.session.scope.principal.audience !== "client") return;
    const value = JSON.stringify({ source, rows: next.map(item => item.row) });
    if (context.field.maxLength !== undefined && value.length > context.field.maxLength) { setIssue("length"); return; }
    try { context.setValue(value); setRows(next); setIssue(undefined); }
    catch (error) { if (!(error instanceof ClientError)) throw error; setIssue("stale"); }
  }
  function input(field: Field, item: typeof rows[number]) {
    const name = field.name, id = `${prefix}-${item.key}-${name}`;
    const required = !field.optional || name === "specialRequirements" && ["dangerousGoods", "coldChain", "oversize"].some(flag => item.row[flag] === "yes");
    const props = { id, disabled, required, value: item.row[name] ?? "", maxLength: field.max,
      onChange: (event: { target: { value: string } }) => {
        const value = event.target.value;
        update(rows.map(record => record.key === item.key ? { ...record, row: { ...record.row, [name]: field.nullable && !value ? null : value } } : record));
      } };
    return <label key={name} htmlFor={id}>{field.label[en ? 1 : 0]}
      {field.options ? <select {...props}><option value="">{en ? "Choose…" : "请选择"}</option>
        {field.options.map(([value, zh, english]) => <option key={value} value={value}>{en ? english : zh}</option>)}</select>
        : field.multiline ? <textarea {...props} /> : <input {...props} type="text" inputMode={field.decimal ? "decimal" : undefined} />}
    </label>;
  }
  return <section aria-labelledby={`${prefix}-heading`}>
    <h2 id={`${prefix}-heading`}>{cargo ? en ? "Cargo lines" : "货物明细" : en ? "Service lines" : "服务明细"}</h2>
    <p aria-live="polite">{en ? `${rows.length} ${cargo ? "cargo" : "service"} ${rows.length === 1 ? "line" : "lines"}` : `共 ${rows.length} 项${cargo ? "货物" : "服务"}`}</p>
    {(changed || issue) && <p role="alert">{issue === "length" && !changed
      ? en ? "The request is too long. Shorten the line descriptions." : "内容过长，请缩短明细中的说明后再保存。"
      : en ? "This draft changed. Close the editor and refresh before continuing." : "草稿已变化，请关闭编辑并刷新后再填写。"}</p>}
    <ol className="zc-items">{rows.map((item, index) => <li key={item.key}><div>
      <h3>{en ? `${cargo ? "Cargo" : "Service"} ${index + 1}` : `第 ${index + 1} 项${cargo ? "货物" : "服务"}`}</h3>
      {(cargo ? transportFields : serviceFields).map(field => input(field, item))}
      {cargo && <details open={cargoMeasurements.some(field => Boolean(item.row[field.name])) || undefined}>
        <summary>{en ? "Weight, volume and cargo values" : "重量、体积及货物价值"}</summary>
        {cargoMeasurements.map(field => input(field, item))}
      </details>}
      <button type="button" disabled={disabled || rows.length === 1} onClick={() => update(rows.filter(record => record.key !== item.key))}>
        {en ? `Remove line ${index + 1}` : `移除第 ${index + 1} 项`}</button>
    </div></li>)}</ol>
    <button type="button" disabled={disabled || rows.length >= DEMAND_DRAFT_LINES.maxRows}
      onClick={() => update([...rows, { key: `new-${nextKey.current++}`, row: newRow(kind) }])}>
      {cargo ? en ? "Add cargo" : "添加货物" : en ? "Add service" : "添加服务"}
    </button>
  </section>;
}

export function withCustomerDemandLineField(previous?: ClientShellProps["renderActionField"]): NonNullable<ClientShellProps["renderActionField"]> {
  return context => {
    if (context.field.name !== DEMAND_DRAFT_LINES.field) return previous?.(context);
    const route = local(context.routeId), action = context.action.id;
    if (route === "transport-draft" && action === "save-transport-draft") return <DemandLineField context={context} kind="transport" initial={[]} source={null} />;
    if (route === "service-draft" && action === "save-service-draft") return <DemandLineField context={context} kind="service" initial={[]} source={null} />;
    if (route !== DEMAND_DRAFT_LINES.route || action !== DEMAND_DRAFT_LINES.action) return previous?.(context);
    let raw: unknown;
    try { raw = JSON.parse(context.page.actionBasis ?? "null"); } catch { raw = null; }
    const basis = DemandDraftLinesBasis.safeParse(raw);
    if (!basis.success || basis.data.id !== context.request.params.id)
      return <p role="alert">{context.locale === "en-US" ? "The draft cannot be read. Refresh and try again." : "暂时无法读取草稿，请刷新后再试。"}</p>;
    const { id, revision, kind, rows } = basis.data;
    return <DemandLineField context={context} kind={kind} initial={rows} source={{ id, revision }} />;
  };
}
