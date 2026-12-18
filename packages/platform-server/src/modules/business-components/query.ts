/** 已校验查询到参数化SQL；字段表达式由Core固定映射提供，不能从请求生成SQL标识或片段。 */
import type { Sql } from "@prisma/client/runtime/library";
import { BusinessComponentsError, type BusinessFilter, type BusinessQuery } from "@rental-os/core-contracts/business-components";
import { prismaRuntime as p } from "../../prisma-runtime";

export function businessQuerySql(query: BusinessQuery, fields: Readonly<Record<string, Sql>>, tieBreaker: Sql) {
  const field = (id: string): Sql => { if (!Object.hasOwn(fields, id)) throw new BusinessComponentsError("invalid", "查询字段未登记"); return fields[id]; };
  const filter = (value: BusinessFilter): Sql => {
    if ("and" in value) return p.sql`(${p.join(value.and.map(filter), " AND ")})`;
    if ("or" in value) return p.sql`(${p.join(value.or.map(filter), " OR ")})`;
    const column = field(value.field), item = value.value;
    switch (value.op) {
      // 字符比较避免空字符串被误判，并防止有效的 0/false 被视为空。
      case "empty": return p.sql`(${column} IS NULL OR CAST(${column} AS TEXT) = '')`;
      case "eq": return item === null ? p.sql`${column} IS NULL` : p.sql`${column} = ${item}`;
      case "ne": return item === null ? p.sql`${column} IS NOT NULL` : p.sql`${column} <> ${item}`;
      case "contains": return p.sql`STRPOS(CAST(${column} AS TEXT), CAST(${item} AS TEXT)) > 0`;
      case "gt": return p.sql`${column} > ${item}`;
      case "gte": return p.sql`${column} >= ${item}`;
      case "lt": return p.sql`${column} < ${item}`;
      case "lte": return p.sql`${column} <= ${item}`;
      case "in": {
        if (!Array.isArray(item) || !item.length) throw new BusinessComponentsError("invalid", "筛选集合为空");
        const values = item.filter(value => value !== null), clauses = [];
        if (values.length) clauses.push(p.sql`${column} IN (${p.join(values)})`);
        if (item.includes(null)) clauses.push(p.sql`${column} IS NULL`);
        return p.sql`(${p.join(clauses, " OR ")})`;
      }
    }
  };
  return { filter: query.filter ? filter(query.filter) : p.sql`1 = 1`,
    order: p.join([...query.sort.map(sort => sort.direction === "asc" ? p.sql`${field(sort.field)} ASC` : p.sql`${field(sort.field)} DESC`), tieBreaker], ", ") };
}
