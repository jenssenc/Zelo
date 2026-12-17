/** 原签收字段的展示与文本装配；只保留用户填写的字符串，不计算数量、计量或签收结果。 */
import { z } from "zod";
import type { ClientPageData, ClientPageRequest } from "@rental-os/platform-client-contracts";

const Id = z.string().uuid(), Revision = z.number().int().positive();
// 完整依据已经原客户端解码；这里只取当前字段展示所需的原批次、授权及逐行定位。
const Basis = z.object({ id: Id, orderId: Id, revision: Revision, kind: z.literal("delivery"), state: z.literal("offered"),
  authorityId: Id, authorityRevision: Revision, lines: z.array(z.object({ positionId: Id, lineId: Id,
    title: z.string(), unit: z.string(), quantity: z.string() })).min(1).max(100),
  wholeBoxTransfer: z.object({ basis: z.literal("unopened_manifest"), boxes: z.array(z.object({ container: z.object({ id: Id, version: Revision }),
    containerType: z.string(), positionIds: z.array(Id).min(1), sent: z.object({ registry: z.string(), identifier: z.string(), seal: z.string().nullable() }) })).min(1).max(100) }).optional() });
export type DeliveryActualInputBasis = z.infer<typeof Basis>;

export function deliveryActualInputBasis(request: ClientPageRequest, page: ClientPageData): DeliveryActualInputBasis | undefined {
  try {
    const value = Basis.parse(JSON.parse(page.actionBasis ?? "null"));
    if (value.id !== request.params.id || value.authorityId !== request.params.authorityId
      || new Set(value.lines.map(line => line.positionId)).size !== value.lines.length) return;
    return value;
  } catch { return; }
}

/** 未填数量保持空；原文本不符时交回原字段修正，不能截断、补零或丢行。 */
export function deliveryActualInputRows(value: string, count: number, width: 4 | 7 = 7): string[][] | undefined {
  if (!Number.isInteger(count) || count < 1 || count > 100) return;
  if (!value.trim()) return Array.from({ length: count }, () => Array<string>(width).fill(""));
  const rows = value.split(/\r?\n/).filter(line => line.trim()).map(line => line.split(/[|｜]/));
  if (rows.length !== count) return;
  const result = new Map<number, string[]>();
  for (const row of rows) {
    if (row.length !== width + 1 || !/^[1-9]\d*$/.test(row[0].trim())) return;
    const index = Number(row[0].trim()) - 1;
    if (index >= count || result.has(index)) return;
    result.set(index, row.slice(1));
  }
  if (result.size !== count) return;
  return Array.from({ length: count }, (_, index) => result.get(index)!);
}

export function changeDeliveryActualInput(rows: readonly (readonly string[])[], row: number, column: number, value: string, width: 4 | 7 = 7): string {
  if (!rows.length || rows.length > 100 || !Number.isInteger(row) || row < 0 || row >= rows.length
    || !Number.isInteger(column) || column < 0 || column >= width || rows.some(cells => cells.length !== width)) throw new Error("签收行定位不符");
  return rows.map((cells, index) => [String(index + 1), ...cells.map((cell, field) => index === row && field === column ? value : cell)].join("｜")).join("\n");
}

/** 原客户端没有分隔符转义，不能让单格文字变成另一列或另一条货物。 */
export function validDeliveryActualCell(value: string): boolean {
  return !/[|｜\r\n]/.test(value);
}
