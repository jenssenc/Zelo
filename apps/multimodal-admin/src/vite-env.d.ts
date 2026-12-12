/// <reference types="vite/client" />
declare module "virtual:core-manifest" {
  const manifest: import("@rental-os/core-contracts").CoreManifest;
  export default manifest;
}
