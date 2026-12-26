/** 逐笔展示原客户页选中的费用，按原顺序填写字符串。余额、争议上限与税额只由各自业务端口核定。 */
import { z } from "zod";
import type { ClientActionFieldContext } from "@rental-os/platform-client-web/customer";
import { Input } from "@/registry/components/input/input";
import type { ClientPageData, ClientPageRequest } from "@rental-os/platform-client-contracts";

const charge = z.object({ chargeId: z.string().uuid() });
const statement = z.object({ statement: z.object({ id: z.string().uuid(), enterpriseId: z.string().uuid(),
  counterpartyId: z.string().uuid(), lines: z.array(charge).min(1).max(200) }) });
const invoice = z.object({ enterpriseId: z.string().uuid(), customerId: z.string().uuid(), requireAmounts: z.boolean().optional(),
  mergeAnchorId: z.string().uuid().optional(), lines: z.array(charge.extend({ requireAmounts: z.boolean().optional() })).min(1).max(100) });
const labels = { net: "本次未税额", tax: "本次税额", gross: "本次含税额" };
const amountPattern = String.raw`(0|[1-9][0-9]{0,23})(\.[0-9]{1,2})?`;

// 输入行号只用于与原客户端交换数据。表单不让用户改写费用号、调整顺序或粘贴其他账单的定位。
export function amountSource(actionId: string, page: ClientPageData, { params }: ClientPageRequest) {
  const reviewing = actionId === "decide-statement-lines";
  const merged = !reviewing && Boolean(params.mergeAnchorId);
  let raw: unknown;
  try { raw = JSON.parse(page.actionBasis ?? "null"); } catch { return; }
  const review = reviewing ? statement.safeParse(raw).data?.statement : undefined;
  const selection = reviewing ? undefined : invoice.safeParse(raw).data;
  if (reviewing ? !review || review.id !== params.id || review.enterpriseId !== params.enterpriseId || review.counterpartyId !== params.customerId
    : !selection || selection.enterpriseId !== params.enterpriseId
    || selection.customerId !== params.customerId || selection.mergeAnchorId !== params.mergeAnchorId
    || selection.lines.map(line => line.chargeId).join(",") !== (merged ? params.selected : params.chargeId)) return;
  const lines = selection?.lines ?? review!.lines;
  const items = lines.map(line => page.items.find(item => item.id === (merged ? "selected-" : "") + line.chargeId));
  if (items.some(item => !item) || new Set(lines.map(line => line.chargeId)).size !== lines.length) return;
  return { items, selection, reviewing, merged, lines };
}

export function AmountFields({ context, update }: { context: ClientActionFieldContext; update(patch: Record<string, string>): void }) {
  const { action, page, request, values, disabled, setValue, field } = context;
  const source = amountSource(action.id, page, request);
  if (!source) return null;
  const { items, selection, reviewing, merged, lines } = source;
  const rows = new Map((values[field.name] || "").split("\n").map(row => {
    const [number, first, ...rest] = row.split("|");
    return [number, reviewing ? [first, rest.join("|")] : [first, ...rest]];
  }));
  const entries = lines.map((_, i) => rows.get(String(i + 1)) ?? Array<string>(reviewing ? 2 : 3).fill(""));
  const edit = (i: number, column: number, value: string) => {
    if (disabled || /[\r\n]/u.test(value) || (!reviewing || column !== 1) && /[|｜]/u.test(value)) return;
    const next = entries.map((row, index) => index === i ? row.map((cell, j) => j === column ? value : cell) : row);
    setValue(next.flatMap((row, index) => row.some(Boolean) ? [[index + 1, ...row].join("|")] : []).join("\n"));
  };
  return <div className="mm-form-stack">
    {items.map((item, i) => {
      const required = reviewing || (merged ? selection?.lines[i].requireAmounts !== false || entries[i].some(Boolean) : selection?.requireAmounts !== false);
      return <section key={item!.id} className="mm-ws-line-card">
        <strong>{item!.title}</strong>
        <span>{item!.detail}</span>
        {reviewing ? <>
          <Input label="认可金额（元，保留两位小数）" inputMode="decimal" pattern={String.raw`(0|[1-9][0-9]{0,23})\.[0-9]{2}`}
            maxLength={27} required disabled={disabled} value={entries[i][0]} onChange={e => edit(i, 0, e.target.value)} />
          <Input label="本行说明" required disabled={disabled} maxLength={2000} value={entries[i][1]} onChange={e => edit(i, 1, e.target.value)} />
        </> : <>
          <span>{required ? "请明确填写本行三项金额。" : "本行留空沿用原价税余额。"}</span>
          {Object.entries(labels).map(([name, label], column) => <Input key={name} label={label + "（元）"} inputMode="decimal"
            pattern={amountPattern} maxLength={27} disabled={disabled} required={required} value={merged ? entries[i][column] : values[name] ?? ""}
            onChange={e => merged ? edit(i, column, e.target.value) : update({ [name]: e.target.value })} />)}
        </>}
      </section>;
    })}
  </div>;
}
