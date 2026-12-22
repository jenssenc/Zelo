/** MM 的 UTC timestamp 参数序列化；保持原 Native、参数顺序和其余值。
 * Prisma 将 Date 绑定为 timestamptz，直接写入无时区列会受当前会话时区影响。
 * ISO UTC 文本显式转 TIMESTAMP(3)，与既有快照一致；不改变 JSON、金额或业务权限。 */
import { sqltag } from "@prisma/client/runtime/library";

/** 002 的时间点列使用带时区的 PG 原生参数。嵌入基线 SQL 时先按 UTC 固定时间点。 */
export const multimodalInstant = (date: Date) => sqltag(["CAST(", " AS TIMESTAMPTZ(3))"], date.toISOString());
export const multimodalInstantSql: typeof sqltag = (strings, ...values) => {
  const expanded = sqltag(strings, ...values);
  return sqltag(expanded.strings, ...expanded.values.map(value => value instanceof Date ? multimodalInstant(value) : value));
};

export const multimodalSql: typeof sqltag = (strings, ...values) => {
  // join/嵌套 Sql 先由官方实现展开，避免 Date 藏在片段中而沿会话时区写入。
  const expanded = sqltag(strings, ...values);
  return sqltag(expanded.strings, ...expanded.values.map(value =>
    value instanceof Date ? sqltag(["CAST(", " AS TIMESTAMP(3))"], value.toISOString()) : value));
};

/** 原正式端口只接 tagged SQL 时，使用同一已展开的参数与静态片段。
 * 不扩展端口类型，不代理 Native；raw/strings 仍对应同一条受控 SQL。 */
export function multimodalSqlArguments(value: ReturnType<typeof sqltag>): [TemplateStringsArray, ...unknown[]] {
  const expanded = multimodalSql(value.strings, ...value.values);
  const strings = Object.freeze(Object.assign([...expanded.strings], { raw: Object.freeze([...expanded.strings]) }));
  return [strings, ...expanded.values];
}
