/** 工单MCP宿主的Prisma原始SQL数值视图。PostgreSQL BIGINT 可返回 bigint，
 * 正式MCP持久合同使用有界JSON整数；只转换已知表/列，不改SQL、事务、账或授权。
 */
import type { PrismaClient } from "@prisma/client";

const columns: Readonly<Record<string, readonly string[]>> = Object.freeze({
  mcp_oauth_public_clients: ["revision"], mcp_oauth_families: ["revoked"], mcp_oauth_refresh: ["used"],
  mcp_read_goal_budgets: ["revision", "consumedCalls", "consumedActiveMs", "reservedActiveMs", "concurrentReads"],
  mcp_read_calls: ["activeMs"], example_tickets_mcp_policies: ["revision"],
  example_tickets_mcp_consents: ["revision"], example_tickets_mcp_grants: ["revision", "revoked"]
});

export function createTicketsMcpSqlDatabase(database: PrismaClient): PrismaClient {
  const views = new WeakMap<object, object>();
  const wrap = <T extends object>(native: T): T => {
    const prior = views.get(native); if (prior) return prior as T;
    const view = new Proxy(native, { get(target, key) {
      const member: unknown = Reflect.get(target, key);
      if (key === "$transaction" && typeof member === "function") return (consume: unknown, options: unknown) => {
        if (typeof consume !== "function") throw new Error("工单MCP只支持原回调事务");
        return member.call(target, (transaction: object) => consume(wrap(transaction)), options);
      };
      if (key === "$queryRaw" && typeof member === "function") return async (query: unknown, ...values: unknown[]) => {
        const rows: unknown = await member.call(target, query, ...values);
        // 只读取固定语句模板，不读取绑定参数、不匹配模型/客户端提供的SQL。
        const template = Array.isArray(query) && query.every(part => typeof part === "string") ? query.join("?") : "";
        const table = /^\s*SELECT\s+[\s\S]+?\s+FROM\s+"?([a-z_]+)"?\s+WHERE\b/iu.exec(template)?.[1];
        const fields = table && Object.hasOwn(columns, table) ? columns[table] : undefined;
        if (!fields || !Array.isArray(rows)) return rows;
        return rows.map(row => {
          if (!row || typeof row !== "object" || Array.isArray(row)) return row;
          const copy = { ...row };
          for (const field of fields) {
            const value: unknown = Reflect.get(copy, field);
            if (typeof value !== "bigint") continue;
            // 原SQL列是uint32；正式读取器随后再核自己的修订/额度/flag限制。
            if (value < 0n || value > 4294967295n) throw new Error("工单MCP原始整数超出列范围");
            const number = Number(value);
            if (!Number.isSafeInteger(number) || BigInt(number) !== value) throw new Error("工单MCP原始整数不可无损转换");
            Reflect.set(copy, field, number);
          }
          return copy;
        });
      };
      return typeof member === "function" ? member.bind(target) : member;
    } });
    views.set(native, view); return view;
  };
  return wrap(database);
}
