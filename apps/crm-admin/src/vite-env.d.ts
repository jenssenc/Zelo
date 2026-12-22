/// <reference types="vite/client" />
declare module "virtual:crm-core-manifest" {
  import type { CoreManifest } from "@rental-os/core-contracts";
  const manifest: CoreManifest | null;
  export const collaboration: boolean;
  export const aiRuntime: boolean;
  export const coreOrder: readonly string[];
  export const crm: { manifest: CoreManifest;
    contribution: import("@rental-os/platform-admin/application").PlatformCoreAdminContribution<import("react").ComponentType>;
    workSources: readonly import("@rental-os/platform-admin/core").CoreWorkSource[] } | null;
  export const multimodal: { manifest: CoreManifest;
    contribution: import("@rental-os/platform-admin/application").PlatformCoreAdminContribution<import("react").ComponentType> } | null;
  export const rental: CoreManifest | null;
  export default manifest;
}
