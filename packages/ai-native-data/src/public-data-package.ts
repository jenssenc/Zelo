/** Independent fresh-install archive. Older public releases retain their exact
 * package identity and compatibility range when read by the current SDK. */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { CorePlatformDataCapabilityReleaseSchema, type CorePlatformDataCapabilityRelease } from "@rental-os/core-contracts";
import { createCoreArchive } from "@rental-os/core-contracts/archive";
import { readPlatformDataCapabilityPackage, requirePlatformDataCapabilityFiles } from "@rental-os/core-contracts/platform-data-package";
import { createPublicAiDataContribution, publicAiDataFiles, PUBLIC_AI_DATA_VERSION, PUBLIC_AI_DATA_OWNER,
  PUBLIC_AI_DATA_PREREQUISITES, type PublicAiDataContribution } from "./public-data";

export const PUBLIC_AI_DATA_PACKAGE_VERSION = "0.2.24";
const entries = ["public-data", "public-data-package", "public-mysql-data"] as const;
const entry = (name: typeof entries[number]) => ({ types: `./dist/${name}.d.ts`, default: `./dist/${name}.js` });
const manifest = {
  name: "@rental-os/ai-native-data", version: PUBLIC_AI_DATA_PACKAGE_VERSION, private: true, license: "MIT",
  main: "dist/public-data.js", types: "dist/public-data.d.ts",
  exports: { ".": entry("public-data"), ...Object.fromEntries(entries.map(name => [`./${name}`, entry(name)])) },
  typesVersions: { "*": Object.fromEntries(entries.map(name => [name, [`dist/${name}.d.ts`]])) },
  dependencies: { "@rental-os/core-contracts": "0.1.0", "@rental-os/platform-core-host": "0.1.0", "@rental-os/core-host": "0.1.0" }
};
const packageJson = (version: string) => Buffer.from(JSON.stringify({ ...manifest, version }, null, 2) + "\n");
const dataVersion = (release: string) => release === PUBLIC_AI_DATA_PACKAGE_VERSION ? PUBLIC_AI_DATA_VERSION
  : release === "0.2.22" ? "0.2.2" : ["0.2.16", "0.2.18", "0.2.20"].includes(release) ? "0.2.1" : "0.2.0";
const packageFiles = (release = PUBLIC_AI_DATA_PACKAGE_VERSION) => ["package.json", "README.md", "LICENSE", ...publicAiDataFiles(dataVersion(release)).map(asset => asset.file),
  ...entries.flatMap(name => [`dist/${name}.js`, `dist/${name}.d.ts`])];

function releaseMetadata(contribution: PublicAiDataContribution, version = PUBLIC_AI_DATA_PACKAGE_VERSION) {
  // 已发行的范围属于原包身份；新增兼容范围仅用于新发行，不能扩大旧包的运行许可。
  const platformMaximum = { "0.2.0": "0.2.0", "0.2.2": "0.3.0", "0.2.4": "0.4.0", "0.2.6": "0.4.0", "0.2.8": "0.4.0", "0.2.10": "0.4.0", "0.2.12": "0.4.0", "0.2.14": "0.4.0", "0.2.16": "0.4.0", "0.2.18": "0.4.0", "0.2.20": "0.4.0", "0.2.22": "0.4.0", "0.2.24": "0.4.0" } as const;
  if (!Object.hasOwn(platformMaximum, version))
    throw new Error("公共 AI 数据发行版本不受本读取器支持");
  return { id: PUBLIC_AI_DATA_OWNER.id, version,
    compatibility: { platform: { minInclusive: "0.1.0", maxExclusive: platformMaximum[version as keyof typeof platformMaximum] },
      contract: { minInclusive: "0.1.1", maxExclusive: "0.2.0" } },
    runtime: { node: { minInclusive: "22.0.0", maxExclusive: "25.0.0" } },
    schema: publicAiDataFiles(dataVersion(version))[0], data: contribution.data,
    // 原发行仍指向原公共数据范围，不因SDK识别新底座而改变历史包身份。
    prerequisites: version === PUBLIC_AI_DATA_PACKAGE_VERSION ? PUBLIC_AI_DATA_PREREQUISITES
      : { platform: { minInclusive: "0.1.8", maxExclusive: version === "0.2.20" || version === "0.2.22" ? "0.1.17" : version === "0.2.18" ? "0.1.16"
        : version === "0.2.14" || version === "0.2.16" ? "0.1.15" : version === "0.2.12" ? "0.1.14" : version === "0.2.10" ? "0.1.13" : version === "0.2.8" ? "0.1.12" : version === "0.2.6" ? "0.1.11" : "0.1.10" }, cores: [] } };
}

/** Input is the byte snapshot of one fixed source build and its public assets. */
export function createPublicAiDataRelease(input: {
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly source: CorePlatformDataCapabilityRelease["source"];
}) {
  const files = new Map<string, Uint8Array>();
  for (const file of packageFiles()) {
    const bytes = file === "package.json" ? packageJson(PUBLIC_AI_DATA_PACKAGE_VERSION) : input.files.get(file === "README.md" ? "README.public.md" : file);
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength) throw new Error(`公共 AI 发行缺少构建材料：${file}`);
    files.set(file, Uint8Array.from(bytes));
  }
  const contribution = createPublicAiDataContribution(files);
  const archive = createCoreArchive(files);
  const release = CorePlatformDataCapabilityReleaseSchema.parse({ ...releaseMetadata(contribution),
    source: input.source, sha256: archive.sha256, files: [...files].sort(([a], [b]) => a.localeCompare(b))
      .map(([file, bytes]) => ({ file, sha256: createHash("sha256").update(bytes).digest("hex") })) });
  return { files, archive, release };
}

function readVerified(files: ReadonlyMap<string, Uint8Array>, release: CorePlatformDataCapabilityRelease) {
  const required = packageFiles(release.version);
  if (files.size !== required.length || required.some(file => !files.get(file)?.byteLength)
    || !packageJson(release.version).equals(files.get("package.json")!)) throw new Error("公共 AI 发行含非本版包文件或缺少正式构建入口");
  const contribution = createPublicAiDataContribution(files, dataVersion(release.version));
  const { source: _source, sha256: _sha256, files: _files, ...metadata } = release;
  // Zod returns mutable arrays while fixed metadata is readonly in TypeScript.
  if (!isDeepStrictEqual(metadata, releaseMetadata(contribution, release.version))) throw new Error("公共 AI 发行版本、数据或前置与本版不一致");
  return { release, contribution };
}

export function readPublicAiDataPackage(files: ReadonlyMap<string, Uint8Array>, input: CorePlatformDataCapabilityRelease) {
  return readVerified(files, requirePlatformDataCapabilityFiles(files, input));
}

export function requirePublicAiDataPackage(directory: string, input: CorePlatformDataCapabilityRelease) {
  const installed = readPlatformDataCapabilityPackage(directory, input);
  return { root: installed.root, ...readVerified(installed.files, installed.release) };
}
