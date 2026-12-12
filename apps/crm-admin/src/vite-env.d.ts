/// <reference types="vite/client" />
declare module "virtual:crm-core-manifest" {
  import type { CoreManifest } from "@rental-os/core-contracts";
  const manifest: CoreManifest;
  export const collaboration: boolean;
  export const multimodal: { manifest: CoreManifest;
    contribution: import("@rental-os/core-contracts").CoreAdminContribution<import("react").ComponentType> } | null;
  export const rental: CoreManifest | null;
  export default manifest;
}
