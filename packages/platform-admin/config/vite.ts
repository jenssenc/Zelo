/** 公共后台构建接点。统一 UIArc、Context 与动效适配；环境、代理和业务插件由宿主决定。 */
import type { Plugin } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { motionPreferenceAdapter, motionPreferenceStyles } from "./motionPreferenceAdapter";
import { actionButtonIconAdapter } from "./actionButtonIconAdapter";
import { nativeSidebarStyles } from "./nativeSidebarStyles";
import { copilotArchiveStyles } from "./copilotArchiveStyles";
import { kanbanBoardAdapter } from "./kanbanBoardAdapter";
export { adaptKanbanRuntime, kanbanBoardAdapter } from "./kanbanBoardAdapter";

/** 路由按需加载后，只合并初始静态依赖，避免共用的小模块各发一次请求。
 * 不把仅异步页用到的第三方包拉回首屏，不覆盖宿主自定的构建策略。 */
const adminEntryChunks: Plugin = {
  name: "zelo-platform-admin-entry-chunks",
  apply: "build",
  config({ build }) {
    const options = build?.rolldownOptions ?? build?.rollupOptions;
    if (build?.lib || build?.ssr || options?.input || options?.output) return;
    return { build: { rolldownOptions: { output: { codeSplitting: { groups: [
      { name: "admin-vendor", test: /[\\/]node_modules[\\/]/, tags: ["$initial"], priority: 1 },
      { name: "admin-entry", tags: ["$initial"] },
    ] } } } } };
  },
};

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
    plugins: [{ name: "zelo-platform-version", config: () => ({ define: { __ZELO_PLATFORM_VERSION__: JSON.stringify(platformVersion) },
      // 公共管理页面新增的正式CJS出口沿同一预构建，不以TS别名复制另一份运行时合同。
      optimizeDeps: { include: ["@rental-os/core-contracts/ai", "@rental-os/core-contracts/ai/http",
        "@rental-os/core-contracts/external-webhooks", "@rental-os/core-contracts/federation", "@rental-os/core-contracts/service-identities",
        "@rental-os/platform-contracts/client-session", "@rental-os/platform-contracts/ai-task-plan",
        "@rental-os/platform-contracts/ai-gateway", "@rental-os/platform-contracts/ai-provider-discovery", "@rental-os/platform-contracts/ai-delegation-mandate",
        "@rental-os/platform-contracts/ai-goal-plan", "@rental-os/platform-contracts/ai-goal-verification"] } }) },
      adminEntryChunks, motionPreferenceAdapter(), actionButtonIconAdapter(), kanbanBoardAdapter()],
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
