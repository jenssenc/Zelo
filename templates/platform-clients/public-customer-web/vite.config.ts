/** 同源官网构建复用公共UI适配；不读.env。开发代理保留原Host，不占用现有Agent端口。 */
import { defineConfig } from "vite";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { platformAdminVite } from "../../../packages/platform-admin/config/vite";
export default defineConfig(({ command }) => {
  const platform = platformAdminVite(), api = new URL(process.env.ZELO_EXTERNAL_CLIENT_API_ORIGIN ?? "http://127.0.0.1:3092");
  const port = Number(process.env.ZELO_EXTERNAL_CLIENT_WEB_PORT ?? 5179);
  const localConnection = fileURLToPath(new URL("./connection.local.ts", import.meta.url)).replace(/\\/gu, "/");
  const entry = fileURLToPath(new URL("./main.tsx", import.meta.url)).replace(/\\/gu, "/");
  if (api.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(api.hostname) || api.pathname !== "/" || api.search || api.hash || api.username || api.password
    || !Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error("须指定有效回环API和独立官网端口");
  return { envDir: false as const, envPrefix: [], publicDir: platform.publicDir, plugins: [
    // 只替换本模板的开发入口；正式构建仍读取connection.ts，不能把验收租户带入发行。
    ...(command === "serve" && existsSync(localConnection) ? [{ name: "public-customer-local-connection", enforce: "pre" as const,
      resolveId(id: string, importer?: string) { if (id === "./connection" && importer?.replace(/\\/gu, "/").split("?")[0] === entry) return localConnection; }
    }] : []), ...platform.plugins, tailwindcss(), react()],
    css: { postcss: { plugins: platform.postcss } }, resolve: { alias: platform.alias, extensions: platform.extensions, dedupe: ["react", "react-dom"] },
    optimizeDeps: { entries: ["main.tsx"], include: [...platform.optimizeDeps.include,
      "@rental-os/platform-client-contracts", "@rental-os/core-contracts/public-portal"] },
    server: { host: "127.0.0.1", port, strictPort: true, proxy: { "/api": { target: api.origin, changeOrigin: false } } }, build: { outDir: "dist" } };
});
