"use strict";

/**
 * 恢复安全内核：校验原生 PG plain SQL，并分别连接源库与克隆库采样。
 * 不从备份创建数据库，不修改业务字符串、注释或迁移原字节；实际连接和
 * 独占新库生命周期由调用方负责。任何切库、外部执行或不完整采样均失败。
 */
const { OpsTargetError } = require("./dedicated-env.cjs");
const safeName = value => typeof value === "string" && /^[A-Za-z0-9_]{1,63}$/u.test(value);
const identifier = value => {
  if (!safeName(value)) throw new OpsTargetError("只接受不超过 63 字符的安全数据库/表标识符");
  return `"${value}"`;
};

/** 退出码之外还须核原生头尾及主版本，不能接受空输出或被截断的备份。 */
function assertPostgresDump(value) {
  const text = Buffer.isBuffer(value) ? new TextDecoder("utf-8", { fatal: true }).decode(value) : String(value);
  if (!text.length || !/^-- PostgreSQL database dump\s*$/mu.test(text)
    || !/^-- Dumped from database version 17(?:\.\d+)*(?:\s|$)/mu.test(text)
    || !/^-- Dumped by pg_dump version 17(?:\.\d+)*(?:\s|$)/mu.test(text)
    || !/(?:^|\n)-- PostgreSQL database dump complete[ \t]*(?:\r?\n--[ \t]*)?[ \t\r\n]*(?:\\unrestrict[ \t]+[A-Za-z0-9]{1,128}[ \t\r\n]*)?$/u.test(text)) {
    throw new OpsTargetError("备份缺少 PostgreSQL 17 原生头尾标记，或文件为空/被截断");
  }
  return text;
}

/**
 * PG dump 不带 --create，目标由客户端连接参数决定，所以只校验并返回原文。
 * 按 PG 词法跳过字符串、美元引用、嵌套注释和 COPY 数据；仅接受原生
 * restrict/unrestrict 与 COPY 结束符，不接受切库、包含文件或执行 shell。
 * 动态 SQL、事务控制与外部连接不属于该 plain dump 的恢复范围。
 */
function rewriteBackupForTarget(sqlText, sourceDatabase, targetDatabase) {
  if (!sourceDatabase || !targetDatabase) throw new OpsTargetError("校验备份需要同时给出源库与目标库名");
  if (!safeName(sourceDatabase) || !safeName(targetDatabase)) throw new OpsTargetError("恢复只接受 63 字符内的安全数据库标识符");
  if (sourceDatabase.toLowerCase() === targetDatabase.toLowerCase()) throw new OpsTargetError("目标库与源库同名，拒绝恢复到源库");
  const text = String(sqlText);
  const fail = () => { throw new OpsTargetError("备份脚本含不安全或不完整的 PostgreSQL 可执行语句，拒绝导入以免写回源库"); };
  if (!text.trim() || text.includes("\u0000")) fail();
  let tokens = [], restriction, restrictionSeen = false;
  const word = (token, value) => token?.kind === "word" && token.value.toUpperCase() === value;
  const named = token => token && ["word", "identifier"].includes(token.kind);
  const source = token => named(token) && token.value.toLowerCase() === sourceDatabase.toLowerCase();
  const sourceInReference = token => token?.escaped
    || new RegExp(`^\\s*(?:"${sourceDatabase}"|${sourceDatabase})\\s*\\.`, "iu").test(token?.value ?? "");
  const settings = new Set(["statement_timeout", "lock_timeout", "idle_in_transaction_session_timeout", "transaction_timeout",
    "client_encoding", "standard_conforming_strings", "check_function_bodies", "xmloption", "client_min_messages",
    "row_security", "default_tablespace", "default_table_access_method", "search_path"]);
  const finish = () => {
    const statement = tokens; tokens = [];
    if (!statement.length) return false;
    if (!["SET", "SELECT", "CREATE", "ALTER", "DROP", "COMMENT", "INSERT", "COPY"].some(key => word(statement[0], key))) fail();
    if (["CREATE", "ALTER", "DROP"].some(key => word(statement[0], key)) && word(statement[1], "DATABASE")) fail();
    if (word(statement[0], "ALTER") && word(statement[1], "SYSTEM")) fail();
    if (word(statement[0], "CREATE") && statement.slice(1, 4).some(token =>
      ["FUNCTION", "PROCEDURE", "TRIGGER", "EXTENSION", "SERVER", "FOREIGN", "USER", "ROLE"].some(key => word(token, key)))) fail();
    if (word(statement[0], "SET")) {
      const key = statement[1]?.value.toLowerCase();
      if (!settings.has(key) || statement[2]?.value !== "=" || statement.length !== 4) fail();
      if (key === "standard_conforming_strings" && !word(statement[3], "ON")) fail();
      if (key === "client_encoding" && statement[3]?.value.toUpperCase() !== "UTF8") fail();
      if (key === "search_path" && statement[3]?.value !== "") fail();
    }
    for (let i = 0; i < statement.length; i++) {
      const token = statement[i], next = statement[i + 1];
      if (source(token) && next?.value === "." || word(token, "UESCAPE")) fail();
      // 三段限定名不属于 PG 的库内表访问，禁止把原库当成 schema 绕过隔离。
      if (named(token) && next?.value === "." && named(statement[i + 2]) && statement[i + 3]?.value === ".") fail();
      if (named(token) && next?.value === "(" && /^(?:dblink.*|lo_import|lo_export|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_terminate_backend|pg_cancel_backend|pg_reload_conf)$/iu.test(token.value)) fail();
      if (named(token) && token.value.toLowerCase() === "set_config" && next?.value === "(") {
        if (statement[i + 2]?.value !== "search_path" || statement[i + 3]?.value !== ","
          || statement[i + 4]?.value !== "" || statement[i + 5]?.value !== "," || !word(statement[i + 6], "FALSE")
          || statement[i + 7]?.value !== ")") fail();
      }
      if (token.kind === "string" && next?.value === ":" && statement[i + 2]?.value === ":"
        && /^reg(?:class|namespace|type|proc|procedure)$/iu.test(statement[i + 3]?.value ?? "") && sourceInReference(token)) fail();
      if (named(token) && /^(?:setval|nextval|currval)$/iu.test(token.value) && next?.value === "("
        && statement[i + 2]?.kind === "string" && sourceInReference(statement[i + 2])) fail();
    }
    if (!word(statement[0], "COPY")) return false;
    const from = statement.findIndex(token => word(token, "FROM"));
    if (from < 0 || !word(statement[from + 1], "STDIN") || from + 2 !== statement.length
      || statement.some(token => word(token, "TO") || word(token, "PROGRAM"))) fail();
    return true;
  };
  const quoted = (start, quote, kind, escaped = false, tokenStart = start) => {
    let i = start + 1, value = "", closed = false;
    for (; i < text.length;) {
      if (text[i] === quote) {
        if (text[i + 1] === quote) { value += quote; i += 2; continue; }
        i++; closed = true; break;
      }
      if (escaped && text[i] === "\\") {
        if (i + 1 >= text.length) fail();
        value += text.slice(i, i + 2); i += 2;
      } else value += text[i++];
    }
    if (!closed) fail();
    tokens.push({ kind, value, escaped, start: tokenStart });
    return i;
  };
  for (let i = 0; i < text.length;) {
    const char = text[i];
    if (/\s/u.test(char)) { i++; continue; }
    if (text.startsWith("--", i)) {
      const end = text.indexOf("\n", i); i = end < 0 ? text.length : end + 1; continue;
    }
    if (text.startsWith("/*", i)) {
      let depth = 1; i += 2;
      while (i < text.length && depth) {
        if (text.startsWith("/*", i)) { depth++; i += 2; }
        else if (text.startsWith("*/", i)) { depth--; i += 2; }
        else i++;
      }
      if (depth) fail();
      continue;
    }
    if (char === "\\") {
      const begin = text.lastIndexOf("\n", i - 1) + 1;
      let end = text.indexOf("\n", i); if (end < 0) end = text.length;
      const command = text.slice(i, end).replace(/\r$/u, "");
      const match = command.match(/^\\(restrict|unrestrict)[ \t]+([A-Za-z0-9]{1,128})[ \t]*$/u);
      if (tokens.length || !/^[ \t]*$/u.test(text.slice(begin, i)) || !match) fail();
      if (match[1] === "restrict") {
        if (restriction || restrictionSeen) fail();
        restriction = match[2]; restrictionSeen = true;
      } else {
        if (!restriction || restriction !== match[2]) fail();
        restriction = undefined;
      }
      i = end; continue;
    }
    if (char === "'" || char === '"') { i = quoted(i, char, char === '"' ? "identifier" : "string"); continue; }
    if (/[eE]/u.test(char) && text[i + 1] === "'") { i = quoted(i + 1, "'", "string", true, i); continue; }
    if (/[uU]/u.test(char) && text[i + 1] === "&") {
      if (text[i + 2] === '"') fail();
      if (text[i + 2] === "'") { i = quoted(i + 2, "'", "string", true, i); continue; }
    }
    if (char === "$") {
      const match = text.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/u);
      if (match) {
        const end = text.indexOf(match[0], i + match[0].length); if (end < 0) fail();
        tokens.push({ kind: "string", value: text.slice(i + match[0].length, end) });
        i = end + match[0].length; continue;
      }
    }
    if (char === ";") {
      const copy = finish(); i++;
      if (copy) {
        const begin = text.indexOf("\n", i);
        if (begin < 0 || !/^[ \t\r]*$/u.test(text.slice(i, begin))) fail();
        i = begin + 1;
        let ended = false;
        while (i < text.length) {
          let end = text.indexOf("\n", i); if (end < 0) end = text.length;
          const line = text.slice(i, end).replace(/\r$/u, ""); i = end < text.length ? end + 1 : end;
          if (line === "\\.") { ended = true; break; }
        }
        if (!ended) fail();
      }
      continue;
    }
    if (/[A-Za-z0-9_$\u0080-\uffff]/u.test(char)) {
      const begin = i++;
      while (i < text.length && /[A-Za-z0-9_$\u0080-\uffff]/u.test(text[i])) i++;
      tokens.push({ kind: "word", value: text.slice(begin, i) });
    } else { tokens.push({ kind: "symbol", value: char }); i++; }
  }
  if (tokens.length || restriction) fail();
  return text;
}

const BUSINESS_SAMPLE_TABLES = ["Tenant", "business_workspaces", "customer_profiles"];
const SAMPLE_TABLES = [...BUSINESS_SAMPLE_TABLES, "_prisma_migrations"];
const TABLE_COUNT_SQL = "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'";

/** 空串、布尔、NaN 和超出安全整数的结果不能被当作零或成功。 */
function readCount(value, label) {
  const text = String(value ?? "").trim();
  const number = Number(text);
  if (!/^[0-9]+$/u.test(text) || !Number.isSafeInteger(number)) throw new OpsTargetError(`${label} 未返回有效计数`);
  return number;
}

/** query(statement, { database }) 必须连接指定库，PG 没有跨库表引用。 */
function verifyClone(query, sourceDatabase, targetDatabase, { expectSameMigrations = true, sampleTables = SAMPLE_TABLES } = {}) {
  identifier(sourceDatabase); identifier(targetDatabase);
  if (sourceDatabase.toLowerCase() === targetDatabase.toLowerCase()) throw new OpsTargetError("目标库与源库同名，不能证明恢复隔离");
  if (!Array.isArray(sampleTables) || !sampleTables.length || new Set(sampleTables).size !== sampleTables.length) throw new OpsTargetError("抽样表清单为空或重复");
  sampleTables.forEach(identifier);
  for (const database of [sourceDatabase, targetDatabase]) {
    const actual = String(query("SELECT current_database()", { database }) ?? "").trim();
    if (actual !== database) throw new OpsTargetError(`采样连接库不符：要求 ${database}，实际 ${actual || "缺失"}，拒绝把源库结果冒充克隆库`);
  }
  const count = (statement, database, label) => readCount(query(statement, { database }), label);
  const sourceTables = count(TABLE_COUNT_SQL, sourceDatabase, "源库表数量");
  const targetTables = count(TABLE_COUNT_SQL, targetDatabase, "克隆库表数量");
  if (!targetTables) throw new OpsTargetError(`克隆库 ${targetDatabase} 没有任何表，导入未生效`);
  if (!sourceTables) throw new OpsTargetError("源库没有任何表，不能证明恢复一致性");
  const migrationSql = 'SELECT COUNT(*) FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL';
  const sourceMigrations = count(migrationSql, sourceDatabase, "源库迁移记录");
  const targetMigrations = count(migrationSql, targetDatabase, "克隆库迁移记录");
  if (expectSameMigrations) {
    if (sourceTables !== targetTables) throw new OpsTargetError(`表数量不一致：源库 ${sourceTables}，克隆库 ${targetTables}`);
    if (sourceMigrations !== targetMigrations) throw new OpsTargetError(`迁移记录不一致：源库 ${sourceMigrations}，克隆库 ${targetMigrations}`);
  }
  const rows = [];
  for (const table of sampleTables) {
    const existsSql = `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' AND table_name = '${table}'`;
    const sourceExists = count(existsSql, sourceDatabase, `源库抽样表 ${table}`);
    const targetExists = count(existsSql, targetDatabase, `克隆库抽样表 ${table}`);
    if (sourceExists > 1 || targetExists > 1) throw new OpsTargetError("抽样表存在性结果不合法");
    if (!sourceExists && !targetExists) continue;
    if (!sourceExists || !targetExists) throw new OpsTargetError(`抽样表 ${table} 在${sourceExists ? "克隆库" : "源库"}中缺失，不能跳过校验`);
    const statement = `SELECT COUNT(*) FROM ${identifier(table)}`;
    const a = count(statement, sourceDatabase, `源库 ${table} 行数`);
    const b = count(statement, targetDatabase, `克隆库 ${table} 行数`);
    if (a !== b) throw new OpsTargetError(`表 ${table} 行数不一致：源库 ${a}，克隆库 ${b}`);
    rows.push(`${table}=${b}`);
  }
  if (!rows.length) throw new OpsTargetError(`抽样表在克隆库中全部不存在（清单：${sampleTables.join("、")}），无法证明数据已恢复`);
  return { sourceTables, targetTables, sourceMigrations, targetMigrations, sampled: rows };
}

module.exports = { SAMPLE_TABLES, BUSINESS_SAMPLE_TABLES, TABLE_COUNT_SQL, assertPostgresDump, readCount, rewriteBackupForTarget, verifyClone };
