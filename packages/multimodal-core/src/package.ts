/** 多式联运标准包入口；沿本仓工单示范(MIT)收集显式编译资产，不安装或执行业务代码。 */
import { lstatSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createCoreArchive, CORE_ARCHIVE_LIMITS } from "@rental-os/core-contracts/archive";
import { corePackageFiles, inspectCorePackageFiles } from "@rental-os/core-contracts/package";
import { CorePackagePathSchema, pinCoreDocumentationLinks, registerCoreHttpRoutes, renderCoreGuide, type CoreHostVersions, type CoreManifest } from "@rental-os/core-contracts";
import { createMultimodalManifest } from "./manifest";
import { createMultimodalOpenApi } from "./openapi";
import { createMultimodalHttpContribution } from "./http";

export function packMultimodalPackage(input: {
  directory: string;
  source: CoreManifest["source"];
  sourceDirectory: string;
  platformSource: CoreManifest["source"];
  /** 固定版本的公开接入README原文；参数名保留原程序调用兼容。 */
  platformTask: string;
  host?: CoreHostVersions;
}) {
  const manifest = createMultimodalManifest(input.source), root = resolve(input.directory);
  const sourceDirectory = CorePackagePathSchema.parse(input.sourceDirectory);
  // 打包时沿宿主的原登记器挡住路径重叠，避免到运行时才发现政策无法注册。
  const http = registerCoreHttpRoutes([{ manifest, contribution: createMultimodalHttpContribution() }]);
  if (!http.ok) throw new Error(http.issues.map(issue => `${issue.field} ${issue.message}`).join("\n"));
  for (let directory = root; ; directory = dirname(directory)) {
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("多式联运打包根须为不经过链接的普通目录");
    if (dirname(directory) === directory) break;
  }
  const openapi = createMultimodalOpenApi();
  const generated = new Map<string, Uint8Array>([
    ["core.manifest.json", Buffer.from(JSON.stringify(manifest, null, 2) + "\n")],
    ["openapi.json", Buffer.from(JSON.stringify(openapi) + "\n")],
    ["CORE_GUIDE.md", Buffer.from(renderCoreGuide(manifest, input.platformTask, input.platformSource))]
  ]);
  let total = 0;
  const files = new Map<string, Uint8Array>();
  for (const file of corePackageFiles(manifest)) {
    let bytes = generated.get(file);
    if (!bytes) {
      const path = resolve(root, file);
      let current = path;
      while (true) {
        if (lstatSync(current).isSymbolicLink()) throw new Error("多式联运打包路径不能经过链接");
        if (current === root) break;
        const parent = dirname(current);
        if (parent === current) throw new Error("多式联运文件不属于指定打包根目录");
        current = parent;
      }
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.size > CORE_ARCHIVE_LIMITS.fileBytes) throw new Error("多式联运声明文件不可读或超过包上限");
      bytes = readFileSync(path);
      if (file === "package.json") {
        const metadata = JSON.parse(Buffer.from(bytes).toString("utf8")) as { name?: unknown; version?: unknown } | null;
        if (metadata?.name !== "@rental-os/multimodal-core" || metadata.version !== manifest.version)
          throw new Error("多式联运 npm 包名或版本与本次 Core 发行身份不一致，请从同一版本重新构建");
      }
      if (file === "README.md") bytes = Buffer.from(pinCoreDocumentationLinks(Buffer.from(bytes).toString("utf8"),
        `${sourceDirectory}/README.md`, input.source, true));
    }
    total += bytes.length;
    if (bytes.length > CORE_ARCHIVE_LIMITS.fileBytes || total > CORE_ARCHIVE_LIMITS.totalBytes) throw new Error("多式联运包超过声明大小上限");
    files.set(file, bytes);
  }
  const inspection = inspectCorePackageFiles(files, input.host);
  if (!inspection.ok) throw new Error(inspection.issues.map(issue => `${issue.file}:${issue.field ?? ""} ${issue.message}`).join("\n"));
  return { ...createCoreArchive(files), manifest, fileCount: files.size };
}
