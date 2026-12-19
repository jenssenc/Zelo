/** 公共客户表单的逐行金额输入映射；序号只定位本次已读取原行，不能引入其他费用或代替服务端授权。 */
import { DecideStatementLines } from "./contracts";

export function parseStatementLineDecisions(input: string, rows: readonly { chargeId: string }[]) {
  if (input.length > 420000) throw new Error("逐行说明过长，请精简后办理");
  const entries = input.split(/\r?\n/u).map(value => value.trim()).filter(Boolean), decisions = new Map<number, { chargeId: string; acceptedAmount: string; evidence: string }>();
  if (entries.length !== rows.length) throw new Error("请为页面中的每一行费用填写认可金额及说明");
  for (const entry of entries) {
    const match = /^([1-9]\d*)\s*[|｜]\s*((?:0|[1-9]\d*)\.\d{2})\s*[|｜]\s*(.+)$/u.exec(entry);
    if (!match) throw new Error("每行按“费用序号 | 认可金额 | 本行说明”填写，金额保留两位小数");
    const index = Number(match[1]) - 1;
    if (!Number.isSafeInteger(index) || !rows[index] || decisions.has(index)) throw new Error("费用序号须与当前页面一致，不能重复或遗漏");
    decisions.set(index, { chargeId: rows[index].chargeId, acceptedAmount: match[2], evidence: match[3].trim() });
  }
  return DecideStatementLines.shape.lines.parse(rows.map((_, index) => decisions.get(index)));
}
