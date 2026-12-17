/** 直接过驳静态贡献复用已经建立的交接服务；无第二服务实例或权限条目。 */
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../subdomains/http-runtime";
import { MULTIMODAL_DIRECT_TRANSFER_HTTP } from "./direct-transfer-http-contracts";
import { DIRECT_TRANSFER_SERVICE, DirectTransferController } from "./direct-transfer-nest";
import { createDirectTransferServices, type DirectTransferModuleContext, type DirectTransferModuleServices } from "./direct-transfer-services";
export { createDirectTransferServices, type DirectTransferModuleContext, type DirectTransferModuleServices } from "./direct-transfer-services";

const assets = ["direct-transfer", "direct-transfer-contracts", "direct-transfer-http-contracts", "direct-transfer-http", "direct-transfer-nest", "direct-transfer-module", "direct-transfer-services", "direct-box-transfer"];
export const directTransferModule: SubdomainModuleContribution<DirectTransferModuleContext, DirectTransferModuleServices, typeof MULTIMODAL_DIRECT_TRANSFER_HTTP> = {
  id: "direct-transfer", createServices: createDirectTransferServices, http: MULTIMODAL_DIRECT_TRANSFER_HTTP, serviceHttp: {}, permissions: [], openApiSchema: () => undefined,
  controllers: [DirectTransferController], providers: [{ provide: DIRECT_TRANSFER_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: DirectTransferModuleContext) { return createDirectTransferServices(service).directTransfers; } }], adminEntry: "admin/handovers/index.tsx",
  assets: ["src/handovers/direct-transfer-schema.sql", "src/handovers/direct-box-transfer-schema.sql", "admin/handovers/direct-transfer.tsx",
    ...assets.flatMap(name => [`src/handovers/${name}.ts`, `dist/handovers/${name}.js`, `dist/handovers/${name}.d.ts`])]
};
