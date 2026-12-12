/** 为宿主组合公共与所选Core的Prisma源码；不读取环境、不生成客户端或执行迁移。
 * Core只提供自有模型/枚举和显式公共关系，公共标量、索引及生成器由底座维护。 */
import { CoreIdSchema } from "./manifest";

export type CorePrismaPublicRelations = Readonly<Record<string, readonly string[]>>;
export interface CorePrismaContribution {
  readonly id: string;
  readonly schema: string;
  readonly publicRelations?: CorePrismaPublicRelations;
}

interface SchemaBlock { kind: string; name: string; text: string }
function schemaBlocks(source: string): SchemaBlock[] {
  const pattern = /^(model|enum|generator|datasource)\s+(\w+)\s*\{[\s\S]*?^\}/gm;
  const blocks = [...source.matchAll(pattern)]
    .map(match => ({ kind: match[1], name: match[2], text: match[0] }));
  if (source.replace(pattern, "").replace(/^\s*\/\/.*$/gm, "").trim())
    throw new Error("Prisma贡献包含未识别的顶层声明");
  return blocks;
}

/** 返回新的组合源码；Core卸载和历史数据处理另走生命周期，不在这里删除事实。 */
export function composeCorePrismaSchema(platform: string, cores: readonly CorePrismaContribution[]): string {
  const publicBlocks = schemaBlocks(platform);
  if (publicBlocks.filter(block => block.kind === "datasource").length !== 1
    || publicBlocks.filter(block => block.kind === "generator").length !== 1)
    throw new Error("公共Prisma源码须提供唯一数据源和客户端生成器");
  const names = new Set<string>(), ids = new Set<string>();
  const register = (block: SchemaBlock) => {
    if (names.has(block.name)) throw new Error(`Prisma声明重复：${block.name}`);
    names.add(block.name);
  };
  publicBlocks.forEach(register);
  const selected = cores.map(core => {
    CoreIdSchema.parse(core.id);
    if (ids.has(core.id)) throw new Error(`Prisma贡献的Core重复：${core.id}`);
    ids.add(core.id);
    const blocks = schemaBlocks(core.schema);
    for (const block of blocks) {
      if (block.kind !== "model" && block.kind !== "enum")
        throw new Error(`Core不能提供Prisma生成器或数据源：${core.id}.${block.name}`);
      register(block);
    }
    return { core, blocks, models: new Set(blocks.filter(block => block.kind === "model").map(block => block.name)) };
  });
  const publicModels = new Map(publicBlocks.filter(block => block.kind === "model").map(block => [block.name, block]));
  for (const { core, models } of selected) for (const [name, fields] of Object.entries(core.publicRelations ?? {})) {
    const block = publicModels.get(name);
    if (!block) throw new Error(`未知公共关系目标：${core.id}.${name}`);
    const existing = new Set(block.text.split(/\r?\n/).flatMap(line => {
      const field = /^\s*(\w+)\s+\w/.exec(line);
      return field ? [field[1]] : [];
    }));
    for (const field of fields) {
      const parsed = /^(\w+)\s+(\w+)(?:\?|\[\])?(?:\s+@relation\([\s\S]+\))?$/.exec(field);
      if (!parsed || /[\r\n{};]/.test(field) || !models.has(parsed[2]) || existing.has(parsed[1]))
        throw new Error(`公共关系扩展冲突或无效：${core.id}.${name}.${field}`);
      // 仅沿用公共表已有标量。Core迁移负责追加约束，不能借关系声明新增公共列。
      const scalarFields = /fields:\s*\[([^\]]+)\]/.exec(field)?.[1].split(",").map(value => value.trim()) ?? [];
      if (scalarFields.some(value => !existing.has(value)))
        throw new Error(`公共外键缺少原字段：${core.id}.${name}.${parsed[1]}`);
      existing.add(parsed[1]);
    }
    block.text = block.text.replace(/\}\s*$/, fields.map(field => `  ${field}`).join("\n") + "\n}");
  }
  return [...publicBlocks, ...selected.flatMap(core => core.blocks)].map(block => block.text).join("\n\n") + "\n";
}

/** Prisma 会整理空白、模型级属性的位置及声明顺序。
 * 所选 Client 校验只归一格式，保留字段、类型和属性的原 token；发行源码和 SQL 仍比较原字节。 */
function prismaSchemaTokens(schema: string) {
  if (typeof schema !== 'string' || !schema.trim()) throw Error('Prisma schema 缺失或为空');
  const token = /\s+|\/\/[^\r\n]*|"(?:[^"\\\r\n]|\\[^\r\n])*"|[A-Za-z_][A-Za-z0-9_]*|[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|@@|[\[\]{}():,?.=@+\-]/uy;
  const tokens = [];
  while (token.lastIndex < schema.length) {
    const offset = token.lastIndex, match = token.exec(schema);
    if (!match) throw Error('Prisma schema 包含未支持或未闭合的 token：' + offset);
    if (!/^\s|^\/\//u.test(match[0])) tokens.push(match[0]);
  }
  if (!tokens.length) throw Error('Prisma schema 缺少实际声明');
  const normalized = [], modelAttributes = new Set(['id', 'unique', 'index', 'map', 'ignore', 'fulltext', 'schema']);
  let braceDepth = 0;
  for (let index = 0; index < tokens.length; index++) {
    const value = tokens[index];
    if (braceDepth === 0 && value === 'model' && tokens[index + 2] === '{') {
      normalized.push(value, tokens[index + 1], '{');
      const fields = [], attributes = [];
      let cursor = index + 3;
      while (cursor < tokens.length && tokens[cursor] !== '}') {
        if (tokens[cursor] !== '@@') {
          if (tokens[cursor] === '{') throw Error('Prisma 模型包含未支持的嵌套声明');
          fields.push(tokens[cursor++]);
          continue;
        }
        const name = tokens[cursor + 1];
        if (!modelAttributes.has(name)) throw Error('Prisma 模型属性未支持：' + name);
        const attribute = [tokens[cursor++], tokens[cursor++]];
        if (tokens[cursor] === '(') {
          let parentheses = 0;
          do {
            const argument = tokens[cursor++];
            if (argument === undefined || argument === '{' || argument === '}')
              throw Error('Prisma 模型属性未闭合');
            attribute.push(argument);
            if (argument === '(') parentheses++;
            else if (argument === ')') parentheses--;
          } while (parentheses > 0);
        } else if (name !== 'ignore') throw Error('Prisma 模型属性缺少参数：' + name);
        attributes.push(attribute);
      }
      if (tokens[cursor] !== '}') throw Error('Prisma 模型声明未闭合');
      // 模型属性是声明集合；每个复合键字段、枚举值及数组的顺序仍参与身份比较。
      attributes.sort((a, b) => {
        const left = JSON.stringify(a), right = JSON.stringify(b);
        return left < right ? -1 : left > right ? 1 : 0;
      });
      normalized.push(...fields, ...attributes.flat(), '}');
      index = cursor;
      continue;
    }
    normalized.push(value);
    if (value === '{') braceDepth++;
    else if (value === '}') braceDepth--;
  }
  return JSON.stringify(normalized);
}

export function samePrismaSchema(actual: string, expected: string) {
  return prismaSchemaTokens(actual) === prismaSchemaTokens(expected);
}
