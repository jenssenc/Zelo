/** 公共后台构建接点。统一 UIArc、Context 与动效适配；环境、代理和业务插件由宿主决定。 */
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { motionPreferenceAdapter, motionPreferenceStyles } from "./motionPreferenceAdapter";
import { actionButtonIconAdapter } from "./actionButtonIconAdapter";
import { nativeSidebarStyles } from "./nativeSidebarStyles";
import { copilotArchiveStyles } from "./copilotArchiveStyles";
import { kanbanBoardAdapter } from "./kanbanBoardAdapter";
export { adaptKanbanRuntime, kanbanBoardAdapter } from "./kanbanBoardAdapter";

export function platformAdminVite() {
  const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));
  const metadata = JSON.parse(readFileSync(source("../package.json"), "utf8"));
  // 导出的公共包携带底座来源版本，独立 Core 宿主可有自己的根工程版本。
  const root = metadata.zeloPlatformVersion === undefined
    ? JSON.parse(readFileSync(source("../../../package.json"), "utf8")) : undefined;
  const platformVersion = metadata.zeloPlatformVersion ?? (root?.name === "zelo" ? root.version : undefined);
  if (typeof platformVersion !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(platformVersion))
    throw new Error("公共后台缺少有效的底座来源版本，请重新准备固定底座源码");
  return {
    publicDir: source("../public"),
    // 原后台优先读取 TS 正文，避免源码旁保留的旧 JS 抢占同名合同。
    extensions: [".mjs", ".ts", ".tsx", ".js", ".jsx", ".json"],
    // linked workspace 的公共合同仍使用正式 CJS 产物及同一运行时实例；开发模式须显式预构建。
    optimizeDeps: { include: [
      "@rental-os/core-contracts", "@rental-os/core-contracts/automation", "@rental-os/core-contracts/automation/http",
      "@rental-os/core-contracts/business-components", "@rental-os/core-contracts/business-components-http",
      "@rental-os/core-contracts/collaboration", "@rental-os/core-contracts/collaboration/http",
      "@rental-os/core-contracts/external-webhooks", "@rental-os/core-contracts/federation",
      "@rental-os/core-contracts/github-discovery", "@rental-os/core-contracts/service-identities",
      "@rental-os/platform-contracts", "@rental-os/platform-contracts/automation", "@rental-os/platform-contracts/client-session",
      "@rental-os/platform-contracts/commerce", "@rental-os/platform-contracts/connectors", "@rental-os/platform-contracts/external-client",
      "@rental-os/platform-contracts/external-webhooks", "@rental-os/platform-contracts/federation",
      "@rental-os/platform-contracts/rich-text", "@rental-os/platform-contracts/service-identities", "@rental-os/platform-contracts/subscription",
      "@rental-os/platform-core-host/core-package-ports", "@rental-os/platform-core-host/core-package-preparation/protocol",
      "@rental-os/platform-core-host/core-package-selection/protocol", "@rental-os/platform-core-host/core-package-source-protocol"
    ] },
    plugins: [{ name: "zelo-platform-version", config: () => ({ define: { __ZELO_PLATFORM_VERSION__: JSON.stringify(platformVersion) } }) },
      motionPreferenceAdapter(), actionButtonIconAdapter(), kanbanBoardAdapter()],
    postcss: [motionPreferenceStyles(), nativeSidebarStyles(), copilotArchiveStyles()],
    alias: {
      "@/registry": source("../../ui-arc/vendor/registry"),
      "@/lib/motion-tokens": source("../../ui-arc/vendor/lib/motion-tokens.ts"),
      "@/lib/media": source("../../ui-arc/vendor/lib/media.ts"),
      "@/lib/use-copy-feedback": source("../../ui-arc/vendor/lib/use-copy-feedback.ts"),
      "@/lib/use-today": source("../../ui-arc/vendor/lib/use-today.ts"),
      "@/lib/usePrefersReducedMotion": source("../src/lib/usePrefersReducedMotion.ts")
    }
  };
}
