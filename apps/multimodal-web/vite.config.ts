/** 沿原客户Web模板构建；不读.env、不创建会话或启动API，租户与代理仅由受信宿主配置。 */
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const workspaceRoot = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const sourceLoader = createRequire(import.meta.url);

export default defineConfig(({ command, mode }) => {
  const tenant = process.env.MULTIMODAL_WEB_TENANT_CODE;
  if (!tenant || !/^[a-zA-Z0-9_-]{1,100}$/u.test(tenant)) throw new Error("须显式配置货主站租户MULTIMODAL_WEB_TENANT_CODE");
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
  return { envDir: false as const, envPrefix: [], define: { MULTIMODAL_WEBSITE_TENANT: JSON.stringify(tenant.toLowerCase()) },
    ...(source ? { resolve: { alias: source.aliases, dedupe: ["react", "react-dom"] } } : {}),
    optimizeDeps: { include: ["@rental-os/platform-client-contracts", "@rental-os/platform-contracts/client-session",
      "@rental-os/multimodal-core/client-communications", "@rental-os/multimodal-core/client-publishing", "@rental-os/multimodal-core/client-portal", "@rental-os/multimodal-core/portal-contracts", "@rental-os/multimodal-core/client-profile", "@rental-os/multimodal-core/client-tracking", "@rental-os/multimodal-core/client-orders", "@rental-os/multimodal-core/client-bookings", "@rental-os/multimodal-core/client-customer",
      "@rental-os/multimodal-core/client-settlements", "@rental-os/multimodal-core/client-benefits", "@rental-os/multimodal-core/client-invoices"].filter(name => !source?.names.includes(name)) },
    server: { host: "127.0.0.1", port: 5189, strictPort: true,
      ...(source ? { fs: { allow: [workspaceRoot] } } : {}),
      ...(apiTarget ? { proxy: { "/api": { target: apiTarget, changeOrigin: true } } } : {}) } };
});
