/** Public AI persistence for a fresh installation without a business Core.
 * The mixed 0.1.0 history retains its original receipts and entry points.
 * Reading these assets neither upgrades that history nor grants runtime access. */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { CoreDataContractSchema, type CoreDataContract } from "@rental-os/core-contracts";
import { composeCorePrismaSchema } from "@rental-os/core-contracts/prisma";

export const PUBLIC_AI_DATA_VERSION = "0.2.1";
export const PUBLIC_AI_DATA_OWNER = { kind: "platform-capability", id: "ai-native" } as const;
const legacyFiles = [
  { file: "prisma-public/schema.prisma", sha256: "c83f610971f4a99247af9c2c4d16c28605b72af2794ab70bd8752ea85a3ec874" },
  { file: "prisma-public/20261126000000-initial.sql", sha256: "2309b03cab4c9bfd8c70d59c221990a8c0ff93e547e75b09f6d087b0aac3b111" },
  { file: "prisma-public/provenance.json", sha256: "a53f24d378ab06cc83fe803de4acec03e0b5872ffabe8792afe3dff160b974cc" }
] as const;
export const PUBLIC_AI_DATA_FILES = [...legacyFiles,
  { file: "prisma-public/20261205000000-client-accounts.sql", sha256: "c351dca9d57224329e30d69b4b0d2cccb146962981c7c8fcd45ce1f43200679a" }
] as const;
/** Historical releases keep their exact material list and data version. */
export function publicAiDataFiles(version = PUBLIC_AI_DATA_VERSION) {
  if (version !== "0.2.0" && version !== PUBLIC_AI_DATA_VERSION) throw new Error("不支持的公共 AI 数据版本");
  return version === "0.2.0" ? legacyFiles : PUBLIC_AI_DATA_FILES;
}
export const PUBLIC_AI_DATA_PREREQUISITES = {
  platform: { minInclusive: "0.1.8", maxExclusive: "0.1.15" }, cores: []
} as const;
const hash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const initialMigration = {
  id: "ai-native.20261126000000-public-initial", ...PUBLIC_AI_DATA_FILES[1],
  name: "platform-capability.ai-native.20261126000000-public-initial"
} as const;
const clientMigration = {
  id: "ai-native.20261205000000-client-accounts", ...PUBLIC_AI_DATA_FILES[3],
  name: "platform-capability.ai-native.20261205000000-client-accounts"
} as const;
const migrations = (version: string) => version === "0.2.0" ? [initialMigration] : [initialMigration, clientMigration];
const contract = (version: string) => CoreDataContractSchema.parse({
  version, readable: { minInclusive: "0.2.0", maxExclusive: "0.3.0" },
  migrations: migrations(version).map(({ id, file, sha256 }) => ({ id, file, sha256 }))
});

export interface PublicAiDataContribution {
  readonly owner: typeof PUBLIC_AI_DATA_OWNER;
  readonly installation: "fresh-public";
  readonly sha256: string;
  readonly data: CoreDataContract;
  readonly schema: string;
  readonly migrations: readonly { id: string; file: string; sha256: string; name: string; sql: string }[];
}

export function createPublicAiDataContribution(files: ReadonlyMap<string, Uint8Array>, version = PUBLIC_AI_DATA_VERSION): PublicAiDataContribution {
  const assets = publicAiDataFiles(version);
  const content = new Map<string, string>();
  for (const asset of assets) {
    const bytes = files.get(asset.file);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > 32 * 1024 * 1024 || hash(bytes) !== asset.sha256)
      throw new Error(`公共 AI 固定材料缺失或变化：${asset.file}`);
    content.set(asset.file, new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  }
  for (const file of files.keys()) if (file.startsWith("prisma-public/") && !content.has(file))
    throw new Error(`公共 AI 目录包含未登记材料：${file}`);
  return Object.freeze({ owner: PUBLIC_AI_DATA_OWNER, installation: "fresh-public", sha256: hash(JSON.stringify(assets)),
    data: contract(version), schema: content.get(assets[0].file)!,
    migrations: Object.freeze(migrations(version).map(migration => Object.freeze({ ...migration, sql: content.get(migration.file)! }))) });
}

export function assertPublicAiDataContribution(value: PublicAiDataContribution): void {
  const version = value.data.version, assets = publicAiDataFiles(version), expected = migrations(version);
  if (value.installation !== "fresh-public" || value.sha256 !== hash(JSON.stringify(assets))
    || !isDeepStrictEqual(value.owner, PUBLIC_AI_DATA_OWNER)
    || !isDeepStrictEqual(CoreDataContractSchema.parse(value.data), contract(version))
    || hash(value.schema) !== assets[0].sha256 || value.migrations.length !== expected.length)
    throw new Error("公共 AI 数据贡献不是本版固定材料");
  value.migrations.forEach(({ sql, ...metadata }, index) => {
    if (!isDeepStrictEqual(metadata, expected[index]) || hash(sql) !== expected[index].sha256)
      throw new Error("公共 AI 迁移身份或正文变化");
  });
}

/** Call before selecting customer-account Tasks; a historical package remains
 * readable but cannot admit a User/client Task without the appended migration. */
export function assertPublicAiClientAccountData(value: PublicAiDataContribution): void {
  assertPublicAiDataContribution(value);
  if (value.data.version !== PUBLIC_AI_DATA_VERSION) throw new Error("公共客户 Agent 缺少客户账号数据迁移");
}

/** The host contributes its own generator, public models and existing Tenant key. */
export function composePublicAiPrismaSchema(base: string, contribution: PublicAiDataContribution): string {
  assertPublicAiDataContribution(contribution);
  return composeCorePrismaSchema(base, [{ id: "ai-native", schema: contribution.schema, publicRelations: {
    Tenant: ["aiModelConfiguration AiTenantModelConfiguration?", "aiCreditAllowance AiTenantAiAllowance[]",
      "aiCreditRequests AiTenantAiCreditRequest[]", "aiScopes AiScope[]"]
  } }]);
}

/** Returns pending material only. The host must validate the actual database,
 * full package, deployment lock and migration receipts before applying it. */
export function createPublicAiDataPreparation(baseSchema: string, contribution: PublicAiDataContribution) {
  const schema = composePublicAiPrismaSchema(baseSchema, contribution);
  const files = new Map<string, Uint8Array>([["schema.prisma", Buffer.from(schema)]]);
  for (const item of contribution.migrations) files.set(`migrations/${item.name}/migration.sql`, Buffer.from(item.sql));
  return { status: "prepared" as const, deployment: "pending" as const, installation: contribution.installation,
    data: structuredClone(contribution.data), materialSha256: contribution.sha256,
    prerequisites: structuredClone(PUBLIC_AI_DATA_PREREQUISITES), schema, files };
}
