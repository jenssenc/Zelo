/** 从受控不可变迁移构造实际 PostgreSQL 结构预期；只解释本宿主固定迁移使用的结构语法。
 * 未识别 DDL 拒绝形成预期，不能忽略语句后把损坏结构判成就绪。此模块不执行 SQL。 */
import { createHash } from "node:crypto";

export interface PostgresColumnShape {
  name: string; type: string; nullable: boolean; collation: string | null; defaultValue: string | null;
  enumValues?: readonly string[];
}
export interface PostgresTableShape {
  name: string; collation: string; columns: PostgresColumnShape[];
  indexes: Array<{ name: string; columns: string[]; unique: boolean; primary?: boolean;
    method?: string; sortOptions?: readonly number[] }>;
  checks: Array<{ name: string; clause: string }>;
  foreignKeys: Array<{ name: string; columns: string[]; targetTable: string; targetColumns: string[]; deleteRule: string; updateRule: string }>;
}
export interface PostgresForeignKeyExtension {
  readonly table: string;
  readonly foreignKey: PostgresTableShape["foreignKeys"][number];
}

function keyColumns(list: string) {
  const options: number[] = [];
  const columns = list.split(",").map(part => {
    const match = /^(?:"((?:""|[^"])+)"|([A-Za-z_][A-Za-z0-9_]*))(?:\s+(ASC|DESC))?(?:\s+NULLS\s+(FIRST|LAST))?$/i.exec(part.trim());
    if (!match) throw new Error(`未支持的索引或外键列：${part}`);
    // PG17 B-tree 的 indoption 按键记录 DESC (1) 和 NULLS FIRST (2)。降序默认空值在前。
    const descending = match[3]?.toUpperCase() === "DESC";
    const nullsFirst = match[4] ? match[4].toUpperCase() === "FIRST" : descending;
    options.push((descending ? 1 : 0) | (nullsFirst ? 2 : 0));
    return match[1] ? match[1].replace(/""/g, '"') : match[2].toLowerCase();
  });
  return options.some(Boolean) ? { columns, sortOptions: Object.freeze(options) } : { columns };
}

const lowerOutsideText = (value: string) => value.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|[^'"]+/g,
  part => part.startsWith("'") || part.startsWith('"') ? part : part.toLowerCase().replace(/\s+/g, " ").replace(/,\s+/g, ","));

/** 归一 PostgreSQL 列类型至 pg_catalog format_type() 口径。 */
export function postgresColumnType(value: string): string {
  const trimmed = value.trim();
  if (/^"(?:""|[^"])+"$/.test(trimmed)) return trimmed;
  const normalized = lowerOutsideText(trimmed).trim();
  if (/^varchar\((\d+)\)$/.test(normalized)) return normalized.replace(/^varchar\(/, "character varying(");
  if (/^char\((\d+)\)$/.test(normalized)) return normalized.replace(/^char\(/, "character(");
  if (/^decimal\(([^)]+)\)$/.test(normalized)) return normalized.replace(/^decimal\(/, "numeric(");
  if (/^int(?:4)?$/.test(normalized)) return "integer";
  if (/^int2$/.test(normalized)) return "smallint";
  if (/^int8$/.test(normalized)) return "bigint";
  if (/^bool$/.test(normalized)) return "boolean";
  if (/^timestamp(?:\((\d+)\))?$/.test(normalized)) {
    const p = /^timestamp(?:\((\d+)\))?$/.exec(normalized)?.[1];
    return p ? `timestamp(${p}) without time zone` : "timestamp without time zone";
  }
  if (/^timestamptz(?:\((\d+)\))?$/.test(normalized)) {
    const p = /^timestamptz(?:\((\d+)\))?$/.exec(normalized)?.[1];
    return p ? `timestamp(${p}) with time zone` : "timestamp with time zone";
  }
  return normalized;
}

function parseDefaultExpression(value: string, columnType?: string): string | null {
  let text = value.trim();
  while (text.startsWith("(") && text.endsWith(")")) {
    let depth = 0, balanced = true;
    for (let i = 0; i < text.length - 1; i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")") { depth--; if (depth === 0) { balanced = false; break; } }
    }
    if (!balanced) break;
    text = text.slice(1, -1).trim();
  }
  // pg_get_expr 可省略枚举类型的引号，例如 'open'::review_state。仅剥离常量上的单个类型转换。
  const cast = /^('(?:''|[^'])*'|[+-]?\d+(?:\.\d+)?|true|false|null)::(?:"(?:""|[^"])+"|[a-z_][a-z0-9_$]*|character varying|double precision|(?:time|timestamp) with(?:out)? time zone)(?:\(\d+(?:,\s*\d+)?\))?(?:\[\])?$/i.exec(text);
  if (cast) text = cast[1];
  // 必须在解开字符串引号前区分 SQL NULL 和文本或枚举标签 'null'。
  if (/^null$/i.test(text)) return null;
  // pg_get_expr adds ::text to a literal timezone even when the original UTC
  // default omitted it. Normalize only that exact text coercion; do not rewrite
  // casts inside business strings or casts whose type changes the expression.
  text = text.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|(\bat\s+time\s+zone\s+)('(?:''|[^'])*')\s*::\s*(?:pg_catalog\.)?text\b/gi,
    (match, clause: string | undefined, literal: string | undefined) => clause ? clause + literal : match);
  // PG 在写入列之前就按函数精度舍入。只合并默认精度和与列精度相同的显式写法。
  const timestamp = /^current_timestamp(?:\s*\(\s*([0-6])\s*\))?$/i.exec(text);
  if (timestamp) {
    const precision = timestamp[1];
    const target = /^timestamp\(([0-6])\)/i.exec(columnType ?? "")?.[1];
    return !precision || precision === "6" || precision === target ? "current_timestamp" : `current_timestamp(${precision})`;
  }
  if (/^now\(\)$/i.test(text)) return "current_timestamp";
  if (/^true$/i.test(text)) return "true";
  if (/^false$/i.test(text)) return "false";
  if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
  return lowerOutsideText(text).trim();
}

export function postgresDefaultExpression(value: string): string {
  return parseDefaultExpression(value) ?? "null";
}

/** 归一 numeric/decimal 默认值小数位，避免浮点运算。 */
export function postgresColumnDefault(type: string, value: string | null): string | null {
  if (value === null) return null;
  const normalized = parseDefaultExpression(value, type);
  if (normalized === null) return null;
  if (!/^(?:numeric|decimal)\(/i.test(type) || !/^[+-]?\d+(?:\.\d+)?$/.test(normalized)) return normalized;
  const [whole, fraction = ""] = normalized.replace(/^\+/, "").split(".");
  const integer = whole.replace(/^(-?)0+(?=\d)/, "$1");
  const decimal = fraction.replace(/0+$/, "");
  const result = decimal ? `${integer}.${decimal}` : integer;
  return result === "-0" ? "0" : result;
}

function column(line: string, table: PostgresTableShape): PostgresColumnShape {
  const match = /^"((?:""|[^"])+)"\s+("(?:""|[^"])+"|(?:character\s+varying|character|timestamp(?:\(\d+\))?\s+(?:with|without)\s+time\s+zone|double\s+precision|[a-z]+)(?:\([^)]*\))?)(?:\s+(NOT NULL|NULL))?(?:\s+DEFAULT\s+(.+?))?(?:\s+(NOT NULL|NULL))?$/i.exec(line.trim());
  if (!match) throw new Error(`未支持的公共列定义：${table.name} ${line}`);
  const colName = match[1].replace(/""/g, '"');
  const type = postgresColumnType(match[2]);
  const nullability = (match[3] ?? match[5] ?? "NULL").toUpperCase();
  return { name: colName, type, nullable: nullability === "NULL", collation: null,
    defaultValue: postgresColumnDefault(type, match[4] ?? null) };
}

function foreignKey(line: string) {
  const match = /^CONSTRAINT\s+"((?:""|[^"])+)"\s+FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+"((?:""|[^"])+)"\s*\(([^)]+)\)(?:\s+ON\s+DELETE\s+(RESTRICT|CASCADE|SET NULL|SET DEFAULT|NO ACTION))?(?:\s+ON\s+UPDATE\s+(RESTRICT|CASCADE|SET NULL|SET DEFAULT|NO ACTION))?$/i.exec(line.trim());
  if (!match) throw new Error(`未支持的公共外键定义：${line}`);
  return {
    name: match[1].replace(/""/g, '"'),
    columns: keyColumns(match[2]).columns,
    targetTable: match[3].replace(/""/g, '"'),
    targetColumns: keyColumns(match[4]).columns,
    deleteRule: (match[5] ?? "NO ACTION").toUpperCase(),
    updateRule: (match[6] ?? "NO ACTION").toUpperCase()
  };
}

/** 所选 Core 迁移对公共表的显式外键，采用与建表相同的严格语法。 */
export function postgresForeignKeyExtension(statement: string): PostgresForeignKeyExtension {
  const match = /^ALTER\s+TABLE\s+"((?:""|[^"])+)"\s+ADD\s+(CONSTRAINT\s+[\s\S]+)$/i.exec(statement.trim().replace(/;$/, ""));
  if (!match) throw new Error("公共表扩展只接受明确的追加外键");
  return { table: match[1].replace(/""/g, '"'), foreignKey: foreignKey(match[2]) };
}

const structureCache = new Map<string, PostgresTableShape[]>();
const MAX_STRUCTURE_CACHE_ENTRIES = 64;

function cloneTableShapes(tables: readonly PostgresTableShape[]): PostgresTableShape[] {
  return tables.map(table => ({
    name: table.name,
    collation: table.collation,
    columns: table.columns.map(col => ({ ...col })),
    indexes: table.indexes.map(idx => ({ ...idx, columns: [...idx.columns] })),
    checks: table.checks.map(chk => ({ ...chk })),
    foreignKeys: table.foreignKeys.map(fk => ({
      name: fk.name,
      columns: [...fk.columns],
      targetTable: fk.targetTable,
      targetColumns: [...fk.targetColumns],
      deleteRule: fk.deleteRule,
      updateRule: fk.updateRule,
    })),
  }));
}

export function extendPostgresPublicForeignKeys(tables: readonly PostgresTableShape[],
  extensions: readonly PostgresForeignKeyExtension[]): PostgresTableShape[] {
  if (!extensions.length) return cloneTableShapes(tables);
  const result = cloneTableShapes(tables);
  for (const extension of extensions) {
    const table = result.find(candidate => candidate.name === extension.table);
    const key = extension.foreignKey;
    if (!table || table.foreignKeys.some(current => current.name === key.name)
      || key.columns.some(col => !table.columns.some(current => current.name === col))
      || !key.columns.length || key.columns.length !== key.targetColumns.length)
      throw new Error(`公共外键扩展冲突或无效：${extension.table}.${key.name}`);
    table.foreignKeys.push({
      name: key.name,
      columns: [...key.columns],
      targetTable: key.targetTable,
      targetColumns: [...key.targetColumns],
      deleteRule: key.deleteRule,
      updateRule: key.updateRule,
    });
  }
  return result;
}

function splitSql(body: string, separator: ";" | ","): string[] {
  const definitions: string[] = [];
  let part = "", depth = 0, quote: string | undefined;
  for (let index = 0; index < body.length; index++) {
    const character = body[index];
    if (quote) {
      part += character;
      if (character === quote) {
        if (body[index + 1] === quote) part += body[++index];
        else quote = undefined;
      }
      continue;
    }
    if (character === "'" || character === '"') quote = character;
    else if (character === "-" && body[index + 1] === "-") {
      while (index + 1 < body.length && body[index + 1] !== "\n") index++;
      part += "\n";
      continue;
    } else if (character === "/" && body[index + 1] === "*") {
      const end = body.indexOf("*/", index + 2);
      if (end < 0) throw new Error("SQL注释未闭合");
      index = end + 1;
      part += " ";
      continue;
    }
    if (!quote && character === "(") depth++;
    else if (!quote && character === ")") depth--;
    if (depth < 0) throw new Error("SQL定义括号不匹配");
    if (!quote && character === separator && depth === 0) {
      if (part.trim()) definitions.push(part.trim());
      part = "";
    } else part += character;
  }
  if (quote || depth !== 0) throw new Error("SQL定义引号或括号不匹配");
  if (part.trim()) definitions.push(part.trim());
  return definitions;
}

export const postgresMigrationStatements = (text: string): string[] => splitSql(text, ";");

function append<T extends { name: string }>(values: T[], value: T, table: string): void {
  if (values.some(current => current.name === value.name)) throw new Error(`结构重复定义：${table}.${value.name}`);
  values.push(value);
}

function addDefinition(table: PostgresTableShape, definition: string): void {
  const trimmed = definition.trim();
  if (trimmed.startsWith('"')) append(table.columns, column(trimmed, table), table.name);
  else {
    const primary = /^(?:CONSTRAINT\s+"((?:""|[^"])+)"\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)$/i.exec(trimmed);
    const unique = /^CONSTRAINT\s+"((?:""|[^"])+)"\s+UNIQUE\s*\(([^)]+)\)$/i.exec(trimmed);
    const check = /^CONSTRAINT\s+"((?:""|[^"])+)"\s+CHECK\s*\(([\s\S]+)\)$/i.exec(trimmed);
    if (primary) append(table.indexes, { name: primary[1] ? primary[1].replace(/""/g, '"') : `${table.name}_pkey`, ...keyColumns(primary[2]), unique: true, primary: true }, table.name);
    else if (unique) append(table.indexes, { name: unique[1].replace(/""/g, '"'), ...keyColumns(unique[2]), unique: true, primary: false }, table.name);
    else if (check) append(table.checks, { name: check[1].replace(/""/g, '"'), clause: check[2] }, table.name);
    else if (/^CONSTRAINT\s+"(?:""|[^"])+"\s+FOREIGN\s+KEY\b/i.test(trimmed)) append(table.foreignKeys, foreignKey(trimmed), table.name);
    else throw new Error(`未支持的表约束：${table.name} ${trimmed}`);
  }
}

export function postgresStructureFromMigrations(migrations: readonly string[]): PostgresTableShape[] {
  const hash = createHash("sha256");
  hash.update(String(migrations.length) + ":");
  for (const text of migrations) {
    hash.update(String(text.length) + ":");
    hash.update(text);
  }
  const cacheKey = hash.digest("hex");
  const cached = structureCache.get(cacheKey);
  if (cached) return cloneTableShapes(cached);
  const tables = new Map<string, PostgresTableShape>();
  const enums = new Map<string, readonly string[]>();
  for (const text of migrations) for (const statement of postgresMigrationStatements(text)) {
    const enumType = /^CREATE\s+TYPE\s+"((?:""|[^"])+)"\s+AS\s+ENUM\s*\(([\s\S]+)\)$/i.exec(statement);
    if (enumType) {
      const enumName = `"${enumType[1]}"`;
      if (enums.has(enumName)) throw new Error(`公共枚举重复定义：${enumName}`);
      const values = splitSql(enumType[2], ",").map(literal => {
        if (!/^'(?:''|[^'])*'$/.test(literal)) throw new Error(`未支持的枚举定义：${enumName}`);
        return literal.slice(1, -1).replace(/''/g, "'");
      });
      if (!values.length || new Set(values).size !== values.length) throw new Error(`枚举值缺失或重复：${enumName}`);
      enums.set(enumName, Object.freeze(values));
      continue;
    }
    const create = /^CREATE\s+TABLE\s+"((?:""|[^"])+)"\s*\(([\s\S]+)\)$/i.exec(statement);
    if (create) {
      const tableName = create[1].replace(/""/g, '"');
      if (tables.has(tableName)) throw new Error(`公共表重复定义：${tableName}`);
      const table: PostgresTableShape = { name: tableName, collation: "postgresql", columns: [], indexes: [], checks: [], foreignKeys: [] };
      for (const definition of splitSql(create[2], ",")) addDefinition(table, definition);
      tables.set(table.name, table);
      continue;
    }
    const index = /^CREATE\s+(UNIQUE\s+)?INDEX\s+"((?:""|[^"])+)"\s+ON\s+"((?:""|[^"])+)"(?:\s+USING\s+(\w+))?\s*\(([^)]+)\)$/i.exec(statement);
    if (index && tables.has(index[3].replace(/""/g, '"'))) {
      const table = tables.get(index[3].replace(/""/g, '"'))!;
      append(table.indexes, { name: index[2].replace(/""/g, '"'), ...keyColumns(index[5]),
        method: index[4]?.toLowerCase() ?? "btree", unique: Boolean(index[1]), primary: false }, table.name);
      continue;
    }
    const alter = /^ALTER\s+TABLE\s+"((?:""|[^"])+)"\s+([\s\S]+)$/i.exec(statement);
    if (!alter || !tables.has(alter[1].replace(/""/g, '"'))) throw new Error(`未支持的公共DDL或目标表：${statement.slice(0, 100)}`);
    const table = tables.get(alter[1].replace(/""/g, '"'))!;
    for (const action of splitSql(alter[2], ",")) {
      const addColumn = /^ADD\s+COLUMN\s+([\s\S]+)$/i.exec(action.trim());
      const addConstraint = /^ADD\s+(CONSTRAINT\s+[\s\S]+)$/i.exec(action.trim());
      const dropConstraint = /^DROP\s+CONSTRAINT\s+"((?:""|[^"])+)"$/i.exec(action.trim());
      const alterDropDefault = /^ALTER\s+COLUMN\s+"((?:""|[^"])+)"\s+DROP\s+DEFAULT$/i.exec(action.trim());
      const alterType = /^ALTER\s+COLUMN\s+"((?:""|[^"])+)"\s+(?:SET\s+DATA\s+)?TYPE\s+("(?:""|[^"])+"|(?:character\s+varying|character|timestamp(?:\(\d+\))?\s+(?:with|without)\s+time\s+zone|double\s+precision|[a-z]+)(?:\([^)]*\))?)$/i.exec(action.trim());
      const alterNotNull = /^ALTER\s+COLUMN\s+"((?:""|[^"])+)"\s+(SET|DROP)\s+NOT\s+NULL$/i.exec(action.trim());
      const alterSetDefault = /^ALTER\s+COLUMN\s+"((?:""|[^"])+)"\s+SET\s+DEFAULT\s+([\s\S]+)$/i.exec(action.trim());
      if (addColumn) append(table.columns, column(addColumn[1], table), table.name);
      else if (addConstraint) addDefinition(table, addConstraint[1]);
      else if (dropConstraint) {
        const target = dropConstraint[1].replace(/""/g, '"');
        const cAt = table.checks.findIndex(item => item.name === target);
        const fAt = table.foreignKeys.findIndex(item => item.name === target);
        if (cAt >= 0) table.checks.splice(cAt, 1);
        else if (fAt >= 0) table.foreignKeys.splice(fAt, 1);
        else throw new Error(`删除的约束不存在：${table.name}.${target}`);
      } else if (alterDropDefault) {
        const target = alterDropDefault[1].replace(/""/g, '"');
        const col = table.columns.find(item => item.name === target);
        if (!col) throw new Error(`默认值目标列不存在：${table.name}.${target}`);
        col.defaultValue = null;
      } else if (alterType) {
        const target = alterType[1].replace(/""/g, '"');
        const col = table.columns.find(item => item.name === target);
        if (!col) throw new Error(`修改类型目标列不存在：${table.name}.${target}`);
        col.type = postgresColumnType(alterType[2]);
      } else if (alterNotNull) {
        const target = alterNotNull[1].replace(/""/g, '"');
        const col = table.columns.find(item => item.name === target);
        if (!col) throw new Error(`修改空值目标列不存在：${table.name}.${target}`);
        col.nullable = alterNotNull[2].toUpperCase() === "DROP";
      } else if (alterSetDefault) {
        const target = alterSetDefault[1].replace(/""/g, '"');
        const col = table.columns.find(item => item.name === target);
        if (!col) throw new Error(`默认值目标列不存在：${table.name}.${target}`);
        col.defaultValue = postgresColumnDefault(col.type, alterSetDefault[2]);
      } else throw new Error(`未支持的公共ALTER：${action}`);
    }
  }
  const built = [...tables.values()];
  for (const table of built) for (const field of table.columns) {
    const values = enums.get(field.type);
    if (values) field.enumValues = values;
  }
  if (structureCache.size >= MAX_STRUCTURE_CACHE_ENTRIES) {
    const oldest = structureCache.keys().next().value;
    if (oldest !== undefined) structureCache.delete(oldest);
  }
  structureCache.set(cacheKey, built);
  return cloneTableShapes(built);
}

/** 归一迁移 SQL 与 pg_get_constraintdef() 返回的 PostgreSQL CHECK 表达式。
 * 将 `BETWEEN a AND b` 与 `(x >= a AND x <= b)`、`x IN ('a','b')` 与 `x = ANY (ARRAY['a','b'])`、
 * 多层括号包裹的 `AND`/`OR`/`||`、函数调用、正则匹配与 JSONB 访问统一至同一结构表示。 */
export function postgresCheckShape(clause: string): string | undefined {
  if (clause.length > 32_768) return;
  let text = clause.trim();
  if (/^CHECK\s*\(/i.test(text) && text.endsWith(")")) text = text.slice(text.indexOf("(") + 1, -1).trim();
  // 先识别完整字符串和带引号的列名。只在词元边界处理 PG 输出的类型转换和数组比较，
  // 避免把业务值中的 ::text、= ANY (...) 或右方括号改成 SQL 语法。
  const castType = /\s*((?:character\s+varying|double\s+precision|timestamp(?:\(\d+\))?\s+(?:with|without)\s+time\s+zone|[a-z_][a-z0-9_]*|"(?:""|[^"])+")(?:\(\d+(?:,\s*\d+)?\))?(?:\[\])?)/iy;
  type Tok = { kind: "id" | "str" | "num" | "op" | "kw" | "sym" | "cast" | "as"; val: string };
  const rawTokens: Tok[] = [];
  const pat = /\s+|"((?:""|[^"])+)"|'((?:''|[^'])*)'|[0-9]+(?:\.[0-9]+)?|::|>=|<=|<>|!=|!~\*|!~|~\*|->>|->|#>>|#>|\|\||[()\[\],=<>+\-*/%~]|[A-Za-z_][A-Za-z0-9_]*/gy;
  let pos = 0;
  const KWS = new Set(["AND", "OR", "NOT", "IS", "NULL", "IN", "BETWEEN", "TRUE", "FALSE", "CAST", "DISTINCT", "FROM", "ANY", "ALL", "ARRAY"]);
  while (pos < text.length) {
    pat.lastIndex = pos;
    const m = pat.exec(text);
    if (!m) return undefined;
    pos = pat.lastIndex;
    const tok = m[0];
    if (/^\s+$/.test(tok)) continue;
    if (m[1] !== undefined) rawTokens.push({ kind: "id", val: m[1].replace(/""/g, '"') });
    else if (m[2] !== undefined) rawTokens.push({ kind: "str", val: m[2].replace(/''/g, "'") });
    else if (tok === "::" || /^AS$/i.test(tok)) {
      castType.lastIndex = pos;
      const target = castType.exec(text);
      if (!target) return;
      pos = castType.lastIndex;
      // PG 会在 ANY 的 ARRAY 外添加 ::text[]。其余类型转换须先确定作用的表达式。
      const type = postgresColumnType(target[1]);
      if (tok === "::" && type === "text[]") continue;
      rawTokens.push({ kind: tok === "::" ? "cast" : "as", val: type });
    } else if (/^[0-9]/.test(tok)) rawTokens.push({ kind: "num", val: tok });
    else if (/^(?:>=|<=|<>|!=|!~\*|!~|~\*|->>|->|#>>|#>|\|\||[=<>+\-*/%~])$/.test(tok)) {
      rawTokens.push({ kind: "op", val: tok === "!=" ? "<>" : tok });
    } else if ("(),[]".includes(tok)) rawTokens.push({ kind: "sym", val: tok });
    else {
      const up = tok.toUpperCase();
      rawTokens.push(KWS.has(up) ? { kind: "kw", val: up } : { kind: "id", val: tok.toLowerCase() });
    }
  }
  let idx = 0;
  type Node = string | Node[];
  const peek = () => rawTokens[idx];
  const take = () => rawTokens[idx++];
  const consume = (kind: Tok["kind"], val: string) => {
    if (peek()?.kind !== kind || peek().val !== val) return false;
    idx++;
    return true;
  };
  const flatten = (op: string, list: Node[]): Node => {
    const flat: Node[] = [];
    for (const item of list) {
      if (Array.isArray(item) && item[0] === op) flat.push(...item.slice(1));
      else flat.push(item);
    }
    return flat.length === 1 ? flat[0] : [op, ...flat];
  };
  const parseExpr = (): Node => parseOr();
  const parseOr = (): Node => {
    const items: Node[] = [parseAnd()];
    while (peek()?.kind === "kw" && peek().val === "OR") { take(); items.push(parseAnd()); }
    return flatten("OR", items);
  };
  const parseAnd = (): Node => {
    const items: Node[] = [parseNot()];
    while (peek()?.kind === "kw" && peek().val === "AND") { take(); items.push(parseNot()); }
    return flatten("AND", items);
  };
  const parseNot = (): Node => {
    if (peek()?.kind === "kw" && peek().val === "NOT") { take(); return ["NOT", parseNot()]; }
    return parseCmp();
  };
  const CMP_OPS = new Set(["=", "<>", "<", "<=", ">", ">=", "~", "!~", "~*", "!~*"]);
  const parseCmp = (): Node => {
    const left = parseConcat();
    const next = peek();
    if (!next) return left;
    if (next.kind === "kw" && next.val === "IS") {
      take();
      const negated = peek()?.kind === "kw" && peek().val === "NOT";
      if (negated) take();
      const kw = take()?.val;
      if (kw === "NULL") return [negated ? "IS_NOT_NULL" : "IS_NULL", left];
      if (kw === "TRUE" || kw === "FALSE") return [negated ? `IS_NOT_${kw}` : `IS_${kw}`, left];
      if (kw === "DISTINCT") {
        if (take()?.val !== "FROM") throw new Error("check");
        return [negated ? "IS_NOT_DISTINCT_FROM" : "IS_DISTINCT_FROM", left, parseConcat()];
      }
      throw new Error("check");
    }
    if (next.kind === "kw" && next.val === "BETWEEN") {
      take();
      const lo = parseConcat();
      if (take()?.val !== "AND") throw new Error("check");
      const hi = parseConcat();
      return flatten("AND", [[">=", left, lo], ["<=", left, hi]]);
    }
    const quantifier = rawTokens[idx + 1];
    const arrayComparison = next.kind === "op" && quantifier?.kind === "kw"
      && ((next.val === "=" && quantifier.val === "ANY") || (next.val === "<>" && quantifier.val === "ALL"));
    if (arrayComparison || (next.kind === "kw" && (next.val === "IN" || next.val === "NOT"))) {
      const negated = next.val === "NOT" || next.val === "<>";
      if (arrayComparison) idx += 2;
      else {
        if (negated) take();
        if (!consume("kw", "IN")) throw new Error("check");
      }
      if (!consume("sym", "(")) throw new Error("check");
      const wrapped = arrayComparison && consume("sym", "(");
      if (arrayComparison && !(consume("kw", "ARRAY") && consume("sym", "["))) throw new Error("check");
      const vals: Node[] = [];
      do { vals.push(parseConcat()); } while (consume("sym", ","));
      if (arrayComparison && !consume("sym", "]")) throw new Error("check");
      if (wrapped && !consume("sym", ")")) throw new Error("check");
      if (!consume("sym", ")")) throw new Error("check");
      const node: Node = ["IN", left, ...vals];
      return negated ? ["NOT", node] : node;
    }
    if (next.kind === "op" && CMP_OPS.has(next.val)) {
      const op = take().val;
      const right = parseConcat();
      return [op, left, right];
    }
    return left;
  };
  const parseConcat = (): Node => {
    const items: Node[] = [parseAdd()];
    while (peek()?.kind === "op" && peek().val === "||") { take(); items.push(parseAdd()); }
    return flatten("||", items);
  };
  const parseAdd = (): Node => {
    let left = parseMul();
    while (peek()?.kind === "op" && (peek().val === "+" || peek().val === "-")) {
      const op = take().val;
      left = [op, left, parseMul()];
    }
    return left;
  };
  const parseMul = (): Node => {
    let left = parseJson();
    while (peek()?.kind === "op" && (peek().val === "*" || peek().val === "/" || peek().val === "%")) {
      const op = take().val;
      left = [op, left, parseJson()];
    }
    return left;
  };
  const parseJson = (): Node => {
    let left = parseUnary();
    while (peek()?.kind === "op" && (peek().val === "->" || peek().val === "->>" || peek().val === "#>" || peek().val === "#>>")) {
      const op = take().val;
      left = [op, left, parseUnary()];
    }
    return left;
  };
  const converted = (value: Node, type: string): Node => {
    // pg_get_constraintdef 会补充文本、枚举及数值常量的类型。限定长度或精度则会截断、舍入。
    if (typeof value === "string" && value.startsWith("str:")) {
      const literal = value.slice(4);
      if (/^[+-]?\d+$/.test(literal) && /^(bigint|integer|smallint|numeric)$/.test(type)) {
        const number = "num:" + literal.replace(/^[+-]/, "");
        return literal.startsWith("-") ? ["NEG", number] : number;
      }
      if (type.startsWith('"') || /^[a-z_][a-z0-9_]*$/.test(type)) return value;
    }
    if (type === "text" || type === "character varying" || type === "numeric") return value;
    return ["CAST", type, value];
  };
  const parseUnary = (): Node => {
    const negative = consume("op", "-");
    if (!negative) consume("op", "+");
    let value = parseAtom();
    while (peek()?.kind === "cast") value = converted(value, take().val);
    return negative ? ["NEG", value] : value;
  };
  const parseAtom = (): Node => {
    const t = peek();
    if (!t) throw new Error("check");
    if (t.kind === "sym" && t.val === "(") {
      take();
      const inner = parseExpr();
      if (take()?.val !== ")") throw new Error("check");
      return inner;
    }
    if (t.kind === "kw" && t.val === "CAST") {
      take();
      if (take()?.val !== "(") throw new Error("check");
      const inner = parseExpr();
      const target = take();
      if (target?.kind !== "as" || !consume("sym", ")")) throw new Error("check");
      return converted(inner, target.val);
    }
    take();
    if (t.kind === "id") {
      if (consume("sym", "(")) {
        const args: Node[] = [];
        if (!consume("sym", ")")) {
          do { args.push(parseExpr()); } while (consume("sym", ","));
          if (!consume("sym", ")")) throw new Error("check");
        }
        return ["CALL", t.val, ...args];
      }
      return `id:${t.val}`;
    }
    if (t.kind === "str") return `str:${t.val}`;
    if (t.kind === "num") return `num:${t.val}`;
    if (t.kind === "kw" && (t.val === "TRUE" || t.val === "FALSE" || t.val === "NULL")) return `kw:${t.val}`;
    throw new Error("check");
  };
  try {
    const ast = parseExpr();
    if (idx !== rawTokens.length) return undefined;
    return JSON.stringify(ast);
  } catch {
    return undefined;
  }
}
