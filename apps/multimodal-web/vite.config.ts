/** 沿原客户Web模板构建；不读.env、不创建会话或启动API，租户与代理仅由受信宿主配置。 */
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const resolveRel = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const workspaceRoot = resolve(resolveRel("../../"));
const sourceLoader = createRequire(import.meta.url);

export default defineConfig(({ command, mode }) => {
  const tenant = process.env.MULTIMODAL_WEB_TENANT_CODE;
  if (!tenant || !/^[a-zA-Z0-9_-]{1,100}$/u.test(tenant)) throw new Error("须显式配置货主站租户MULTIMODAL_WEB_TENANT_CODE");
  const transportTasks = process.env.MULTIMODAL_WEB_TRANSPORT_TASKS;
  if (transportTasks !== undefined && transportTasks !== "0" && transportTasks !== "1")
    throw new Error("MULTIMODAL_WEB_TRANSPORT_TASKS 须为 0 或 1");
  const apiTarget = process.env.API_PROXY_TARGET;
  const source = mode === "monorepo"
    ? sourceLoader("../../config/workspace-source.cjs").workspaceSource(workspaceRoot, { command, mode, environment: process.env })
    : undefined;
  if (source) {
    const lock = process.env.CORE_DEPLOYMENT_LOCK?.trim();
    if (!lock || resolve(lock) !== resolve(source.receipt.lock)
        || !source.receipt.cores.some((core: { id: string }) => core.id === "multimodal"))
      throw new Error("货主站须使用同一工作区已选多式联运的开发部署锁");
    const port = process.env.API_PORT ?? "";
    if (!/^[1-9]\d{0,4}$/u.test(port) || Number(port) > 65535 || apiTarget !== `http://127.0.0.1:${port}`)
      throw new Error("货主站须由原开发入口显式提供本机共用 API_PROXY_TARGET 与 API_PORT");
  }
  const aliases = {
    "@/registry": resolveRel("../../packages/ui-arc/vendor/registry"),
    "@/lib/motion-tokens": resolveRel("../../packages/ui-arc/vendor/lib/motion-tokens.ts"),
    "@/lib/media": resolveRel("../../packages/ui-arc/vendor/lib/media.ts"),
    "@/lib/use-copy-feedback": resolveRel("../../packages/ui-arc/vendor/lib/use-copy-feedback.ts"),
    "@/lib/use-today": resolveRel("../../packages/ui-arc/vendor/lib/use-today.ts"),
    "@/lib/usePrefersReducedMotion": resolveRel("../../packages/platform-admin/src/lib/usePrefersReducedMotion.ts"),
    "next/image": resolveRel("./src/portal/next-image-shim.tsx"),
  };
  return { envDir: false as const, envPrefix: [], define: { MULTIMODAL_WEBSITE_TENANT: JSON.stringify(tenant.toLowerCase()),
    MULTIMODAL_WEBSITE_TRANSPORT_TASKS: transportTasks === "1" ? "true" : "false" },
    resolve: {
      alias: [...source?.aliases ?? [], ...Object.entries(aliases).map(([find, replacement]) => ({ find, replacement }))],
      dedupe: ["react", "react-dom"],
    },
    optimizeDeps: { include: ["@rental-os/platform-client-contracts", "@rental-os/platform-contracts/client-session",
      "@rental-os/multimodal-core/client-communications", "@rental-os/multimodal-core/client-publishing", "@rental-os/multimodal-core/client-portal", "@rental-os/multimodal-core/portal-contracts", "@rental-os/multimodal-core/client-profile", "@rental-os/multimodal-core/client-tracking", "@rental-os/multimodal-core/client-orders", "@rental-os/multimodal-core/client-bookings", "@rental-os/multimodal-core/client-exceptions", "@rental-os/multimodal-core/client-customer",
      "@rental-os/multimodal-core/client-settlements", "@rental-os/multimodal-core/client-benefits", "@rental-os/multimodal-core/client-invoices",
      "@rental-os/multimodal-core/client-attachments", "@rental-os/multimodal-core/client-quote-negotiation",
      "@rental-os/multimodal-core/client-service-evaluations", "@rental-os/multimodal-core/client-statement-disputes", "@rental-os/multimodal-core/client-invoice-splits",
      "@rental-os/multimodal-core/client-benefit-returns", "@rental-os/multimodal-core/client-prepaid-balances",
      "@rental-os/multimodal-core/client-refund-applications", "@rental-os/multimodal-core/client-transport-progress",
      "@rental-os/multimodal-core/event-work-items",
      ...(transportTasks === "1" ? ["@rental-os/multimodal-core/client-transport-task"] : [])].filter(name => !source?.names.includes(name)) },
    server: { host: "127.0.0.1", port: 5189, strictPort: true,
      ...(source ? { fs: { allow: [workspaceRoot] } } : {}),
      ...(apiTarget ? { proxy: { "/api": { target: apiTarget, changeOrigin: true } } } : {}) } };
});
